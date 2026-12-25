// Chat workspace: sending messages, streaming assistant turns, tool cards, RAG sources, retry.

import type { DDApiEvent, SearchResult } from "../shared/types";
import {
  byId,
  copyText,
  ddApi,
  emit,
  errorMessage,
  maybeById,
  on,
  sanitizeJsObject,
  setStatus,
  setStep,
  toast,
  uid,
} from "./core";
import { maybeAutoTitle, newConversation, persistConversationMessages, syncMessageToCloud } from "./conversations";
import { icon } from "./icons";
import { renderMarkdown } from "./markdown";
import { pickAndUploadDocument } from "./panels";
import { isCloudMode, setBusy, state, type UiMessage, type UiSource, type UiToolCall } from "./state";

interface ActiveRun {
  convId: string | null;
  messages: UiMessage[];
  streamMsg: UiMessage | null;
  streamBodyEl: HTMLElement | null;
  pendingSources?: UiSource[];
  pendingCloudIds: Set<string>;
}

let run: ActiveRun | null = null;
let chatInit = false;
let sendLock = false;

// ───────────── DOM helpers ─────────────

function scrollChat(): void {
  const scroller = maybeById("chat-scroll");
  if (scroller) scroller.scrollTop = scroller.scrollHeight;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function typingIndicator(): HTMLElement {
  const wrap = createEl("span", "typing-indicator");
  wrap.setAttribute("aria-label", "Assistant is typing");
  for (let i = 0; i < 3; i += 1) wrap.appendChild(createEl("span", "typing-dot"));
  return wrap;
}

// ───────────── Message rendering ─────────────

function buildUserMessage(msg: UiMessage): HTMLElement {
  const row = createEl("div", "msg-user-row");
  row.dataset.msgId = msg.id;
  const bubble = createEl("div", "msg-user-bubble");
  const text = createEl("div", "msg-user-text", msg.text || "");
  bubble.appendChild(text);
  row.appendChild(bubble);
  return row;
}

function compactArgs(args: string): string {
  if (!args) return "";
  try {
    const parsed: unknown = JSON.parse(args);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (entries.length > 0) {
        const [key, value] = entries[0];
        const val = typeof value === "string" ? value : JSON.stringify(value);
        const more = entries.length > 1 ? ` +${entries.length - 1}` : "";
        const summary = `${key}: ${val}${more}`;
        return summary.length > 56 ? `${summary.slice(0, 55)}…` : summary;
      }
    }
  } catch {
    // fall through to raw text
  }
  const flat = args.replace(/\s+/g, " ");
  return flat.length > 56 ? `${flat.slice(0, 55)}…` : flat;
}

function toolBadge(tool: UiToolCall): HTMLElement {
  const badge = createEl("span", "badge");
  if (tool.status === "done") badge.classList.add("badge-ok");
  else if (tool.status === "error") badge.classList.add("badge-danger");
  else badge.classList.add("badge-warn");
  badge.setAttribute("role", "status");
  const dot = createEl("span", "badge-dot");
  dot.setAttribute("aria-hidden", "true");
  const label = createEl("span", "", tool.status === "done" ? "done" : tool.status);
  badge.append(dot, label);
  return badge;
}

function buildToolCard(tool: UiToolCall): HTMLElement {
  const details = createEl("details", "tool-card");
  details.open = true;

  const summary = createEl("summary", "tool-card-summary");
  const main = createEl("span", "tool-card-main");
  const iconEl = createEl("span", "tool-card-icon");
  iconEl.setAttribute("aria-hidden", "true");
  iconEl.innerHTML = icon("wrench", 14);
  const name = createEl("span", "tool-card-name", tool.name);
  name.title = tool.name;
  main.append(iconEl, name);
  const argSummary = compactArgs(tool.args);
  if (argSummary) {
    const argEl = createEl("span", "tool-card-arg-summary", argSummary);
    argEl.title = tool.args;
    main.appendChild(argEl);
  }
  summary.append(main, toolBadge(tool));
  details.appendChild(summary);

  if (tool.args || tool.content || tool.error || tool.status === "error") {
    const body = createEl("div", "tool-card-body");
    if (tool.args) {
      body.appendChild(createEl("span", "tool-card-section-label", "Arguments"));
      body.appendChild(createEl("pre", "tool-card-pre", tool.args));
    }
    if (tool.status === "error") {
      body.appendChild(createEl("span", "tool-card-section-label", "Error"));
      body.appendChild(createEl("pre", "tool-card-pre", tool.error || tool.content || "Tool failed"));
    } else if (tool.content) {
      body.appendChild(createEl("span", "tool-card-section-label", "Result"));
      body.appendChild(createEl("pre", "tool-card-pre", tool.content));
    }
    details.appendChild(body);
  }
  return details;
}

function buildSourcesRow(sources: UiSource[]): HTMLElement {
  const row = createEl("div", "sources-row");
  row.appendChild(createEl("span", "sources-label", "Sources:"));
  const preview = createEl("pre", "source-preview");
  preview.hidden = true;
  const chips: HTMLButtonElement[] = [];
  let activeIdx = -1;

  sources.forEach((src, idx) => {
    const chip = createEl("button", "source-chip");
    chip.type = "button";
    chip.textContent = src.name;
    chip.title = src.name;
    chip.setAttribute("aria-expanded", "false");
    chip.addEventListener("click", () => {
      if (activeIdx === idx) {
        activeIdx = -1;
        preview.hidden = true;
        chip.setAttribute("aria-expanded", "false");
        return;
      }
      if (activeIdx >= 0) chips[activeIdx]?.setAttribute("aria-expanded", "false");
      activeIdx = idx;
      chip.setAttribute("aria-expanded", "true");
      preview.textContent = src.content || "(No preview available.)";
      preview.hidden = false;
    });
    chips.push(chip);
    row.appendChild(chip);
  });
  row.appendChild(preview);
  return row;
}

function fillStreamingBody(body: HTMLElement, text: string): void {
  if (text) {
    body.className = "msg-assistant-body is-plain is-streaming";
    body.textContent = text;
    return;
  }
  body.className = "msg-assistant-body";
  body.textContent = "";
  body.appendChild(typingIndicator());
}

function buildAssistantMessage(msg: UiMessage): HTMLElement {
  const article = createEl("article", "msg-assistant");
  article.dataset.msgId = msg.id;
  const isError = msg.kind === "error";
  if (isError) article.classList.add("is-error");

  if (msg.tools && msg.tools.length > 0) {
    const toolsWrap = createEl("div", "msg-tools");
    for (const tool of msg.tools) toolsWrap.appendChild(buildToolCard(tool));
    article.appendChild(toolsWrap);
  }

  const body = createEl("div", "msg-assistant-body");
  if (isError) {
    body.classList.add("is-plain");
    body.textContent = msg.text || "";
  } else if (msg.status === "streaming") {
    fillStreamingBody(body, msg.text || "");
  } else if (msg.text) {
    body.classList.add("md");
    body.innerHTML = renderMarkdown(msg.text);
  } else {
    body.classList.add("is-plain");
    body.textContent = "";
  }
  const hasTools = Boolean(msg.tools && msg.tools.length > 0);
  const shouldAppendBody = Boolean(msg.text) || isError || msg.status === "streaming" || !hasTools;
  if (shouldAppendBody) article.appendChild(body);

  if (msg.sources && msg.sources.length > 0) {
    article.appendChild(buildSourcesRow(msg.sources));
  }

  if (isError) {
    const actions = createEl("div", "msg-error-actions");
    const retry = createEl("button", "msg-action-btn");
    retry.type = "button";
    retry.innerHTML = `${icon("refresh", 13)}<span>Retry</span>`;
    retry.addEventListener("click", () => {
      void retryFromError(msg.id);
    });
    actions.appendChild(retry);
    article.appendChild(actions);
  } else if (msg.status !== "streaming" && msg.text) {
    const actions = createEl("div", "msg-actions");
    const copy = createEl("button", "msg-action-btn");
    copy.type = "button";
    copy.innerHTML = `${icon("copy", 13)}<span>Copy</span>`;
    copy.addEventListener("click", () => {
      void copyText(msg.text).then((ok) => {
        if (!ok) {
          toast("Could not copy message to clipboard.", "error");
          return;
        }
        const label = copy.querySelector("span");
        if (label) {
          label.textContent = "Copied";
          window.setTimeout(() => {
            label.textContent = "Copy";
          }, 1500);
        }
      });
    });
    actions.appendChild(copy);
    article.appendChild(actions);
  }

  return article;
}

export function renderMessages(): void {
  const log = maybeById("chat-log");
  if (!log) return;
  log.textContent = "";
  if (state.messages.length === 0) {
    const empty = createEl("div", "chat-empty");
    empty.appendChild(createEl("div", "chat-empty-title", "Start the conversation"));
    empty.appendChild(
      createEl(
        "p",
        "chat-empty-desc",
        "Send a message below. When you are signed in to Cloud, indexed documents are searched automatically for relevant context."
      )
    );
    log.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const msg of state.messages) {
    frag.appendChild(msg.role === "user" ? buildUserMessage(msg) : buildAssistantMessage(msg));
  }
  log.appendChild(frag);
  scrollChat();
}

// ───────────── Streaming state helpers ─────────────

function ensureStreamingAssistant(): { msg: UiMessage; body: HTMLElement | null } | null {
  if (!run) return null;
  const r = run;
  if (r.streamMsg) return { msg: r.streamMsg, body: r.streamBodyEl };

  const msg: UiMessage = {
    id: uid("msg"),
    role: "assistant",
    text: "",
    kind: "normal",
    status: "streaming",
    createdAt: new Date().toISOString(),
  };
  if (r.pendingSources && r.pendingSources.length > 0) {
    msg.sources = r.pendingSources;
    r.pendingSources = undefined;
  }
  r.messages.push(msg);
  r.streamMsg = msg;
  r.pendingCloudIds.add(msg.id);

  if (state.activeConvId === r.convId) {
    const log = maybeById("chat-log");
    if (log) {
      const empty = log.querySelector(".chat-empty");
      if (empty) empty.remove();
      const el = buildAssistantMessage(msg);
      log.appendChild(el);
      r.streamBodyEl = el.querySelector<HTMLElement>(".msg-assistant-body");
      scrollChat();
    }
  } else {
    r.streamBodyEl = null;
  }
  emit("messages:changed");
  return { msg, body: r.streamBodyEl };
}

function refindStreamBody(r: ActiveRun): void {
  r.streamBodyEl = null;
  if (!r.streamMsg) return;
  if (state.activeConvId !== r.convId) return;
  const log = maybeById("chat-log");
  if (!log) return;
  for (const child of Array.from(log.children)) {
    if (child instanceof HTMLElement && child.dataset.msgId === r.streamMsg.id) {
      r.streamBodyEl = child.querySelector<HTMLElement>(".msg-assistant-body");
      break;
    }
  }
}

function rerenderRun(r: ActiveRun): void {
  emit("messages:changed");
  if (state.activeConvId !== r.convId) return;
  renderMessages();
  refindStreamBody(r);
}

function findRunningTool(r: ActiveRun, name: string): UiToolCall | null {
  let fallback: UiToolCall | null = null;
  for (let i = r.messages.length - 1; i >= 0; i -= 1) {
    const tools = r.messages[i].tools;
    if (!tools) continue;
    for (let j = tools.length - 1; j >= 0; j -= 1) {
      const tool = tools[j];
      if (tool.status !== "running") continue;
      if (tool.name === name) return tool;
      if (!fallback) fallback = tool;
    }
  }
  return fallback;
}

async function flushCloud(r: ActiveRun): Promise<void> {
  if (!isCloudMode() || !r.convId || r.convId.startsWith("local-")) {
    r.pendingCloudIds.clear();
    return;
  }
  const ids = Array.from(r.pendingCloudIds);
  r.pendingCloudIds.clear();
  for (const id of ids) {
    const msg = r.messages.find((m) => m.id === id);
    if (!msg || msg.status === "streaming") continue;
    await syncMessageToCloud(r.convId, msg);
  }
}

function finishRunSuccess(r: ActiveRun, steps: number): void {
  if (run !== r) return;
  run = null;
  if (r.streamMsg) {
    const stream = r.streamMsg;
    if (!stream.text.trim() && !(stream.tools && stream.tools.length > 0)) {
      stream.text = "Done.";
    }
    stream.status = "done";
    if (stream.tools) {
      for (const tool of stream.tools) {
        if (tool.status === "running") tool.status = "done";
      }
    }
  }
  r.streamMsg = null;
  r.streamBodyEl = null;
  if (r.convId) persistConversationMessages(r.convId, r.messages);
  emit("messages:changed");
  emit("conversations:changed");
  setBusy(false);
  const stepCount = Number.isFinite(steps) && steps > 0 ? Math.floor(steps) : state.currentStep;
  setStatus(`Done (${stepCount} steps)`, "ok");
  void flushCloud(r);
  scrollChat();
}

function finishRunError(r: ActiveRun, message: string): void {
  if (run !== r) return;
  run = null;
  const msg = message || "Unknown error";
  const stream = r.streamMsg;
  if (stream && !stream.text.trim() && !(stream.tools && stream.tools.length > 0)) {
    stream.kind = "error";
    stream.status = "error";
    stream.text = msg;
  } else {
    if (stream) {
      stream.status = "done";
      if (stream.tools) {
        for (const tool of stream.tools) {
          if (tool.status === "running") {
            tool.status = "error";
            tool.error = msg;
          }
        }
      }
    }
    const errMsg: UiMessage = {
      id: uid("msg"),
      role: "assistant",
      text: msg,
      kind: "error",
      status: "error",
      createdAt: new Date().toISOString(),
    };
    r.messages.push(errMsg);
    r.pendingCloudIds.add(errMsg.id);
  }
  r.streamMsg = null;
  r.streamBodyEl = null;
  if (r.convId) persistConversationMessages(r.convId, r.messages);
  emit("messages:changed");
  emit("conversations:changed");
  setBusy(false);
  setStatus(msg, "danger");
  void flushCloud(r);
  scrollChat();
}

// ───────────── Event handling ─────────────

export function handleDdEvent(event: DDApiEvent): void {
  if (!event || typeof event !== "object") return;
  const type = String(event.type || "");

  if (type === "step") {
    const step = typeof event.step === "number" ? event.step : state.currentStep;
    const limit = typeof event.limit === "number" && event.limit > 0 ? event.limit : state.stepLimit;
    state.currentStep = step;
    state.stepLimit = limit;
    setStep(step, limit);
    return;
  }

  if (type === "status") {
    const message = typeof event.message === "string" && event.message ? event.message : "Working…";
    if (run) setStatus(message, "info");
    return;
  }

  if (!run) {
    // Events from background work (scheduled tasks) must never mutate an open conversation.
    if (type === "done") {
      setStatus("Background task finished", "ok");
    } else if (type === "error") {
      const message = typeof event.message === "string" && event.message ? event.message : "Task failed";
      setStatus(message, "danger");
      toast(`Scheduled task failed: ${message}`, "error");
    }
    return;
  }

  const r = run;

  switch (type) {
    case "assistant_text": {
      const role = typeof event.role === "string" ? event.role : "";
      if (role === "user") return;
      const text = typeof event.text === "string" ? event.text : sanitizeJsObject(event.text);
      if (!text) return;
      const created = ensureStreamingAssistant();
      if (!created) return;
      const { msg, body } = created;
      if (event.delta === true) {
        msg.text += text;
      } else {
        // Final non-delta payload carries the full assistant text.
        msg.text = text;
      }
      if (body) {
        fillStreamingBody(body, msg.text);
        scrollChat();
      }
      return;
    }

    case "tool_call": {
      const created = ensureStreamingAssistant();
      if (!created) return;
      const { msg } = created;
      if (!msg.tools) msg.tools = [];
      msg.tools.push({
        id: uid("tool"),
        name: typeof event.name === "string" && event.name ? event.name : "tool",
        args: sanitizeJsObject(event.args),
        content: "",
        status: "running",
      });
      rerenderRun(r);
      return;
    }

    case "tool_result": {
      const name = typeof event.name === "string" ? event.name : "";
      const tool = findRunningTool(r, name);
      if (!tool) return;
      tool.status = "done";
      tool.content = typeof event.content === "string" ? event.content : sanitizeJsObject(event.content);
      rerenderRun(r);
      return;
    }

    case "tool_error": {
      const name = typeof event.name === "string" ? event.name : "";
      const tool = findRunningTool(r, name);
      if (!tool) return;
      tool.status = "error";
      tool.error = errorMessage(event.error ?? event.message ?? "Tool execution failed");
      rerenderRun(r);
      return;
    }

    case "done": {
      const steps = typeof event.steps === "number" ? event.steps : state.currentStep;
      finishRunSuccess(r, steps);
      return;
    }

    case "error": {
      const message = typeof event.message === "string" && event.message ? event.message : "Unknown error";
      finishRunError(r, message);
      return;
    }

    default:
      return;
  }
}

// ───────────── Sending / retrying ─────────────

async function retrieveSources(query: string): Promise<{ sources?: UiSource[]; context: string }> {
  if (!isCloudMode()) return { context: "" };
  try {
    const resp = await ddApi.docSearch({ query, limit: 3, threshold: 0.6 });
    if (!resp || !resp.ok || !Array.isArray(resp.data) || resp.data.length === 0) return { context: "" };
    const results = resp.data as SearchResult[];
    const seen = new Set<string>();
    const sources: UiSource[] = [];
    for (const result of results) {
      const chunk = result?.chunk;
      if (!chunk || typeof chunk.content !== "string" || !chunk.content.trim()) continue;
      const doc = state.documents.find((d) => d.id === chunk.document_id);
      const docName = doc?.name || "Document";
      const chunkIndex = typeof chunk.chunk_index === "number" ? chunk.chunk_index : 0;
      const name = `${docName} · #${chunkIndex + 1}`;
      if (seen.has(name)) continue;
      seen.add(name);
      sources.push({ name, content: chunk.content });
      if (sources.length >= 3) break;
    }
    if (sources.length === 0) return { context: "" };
    const context = sources.map((src, i) => `[${i + 1}] ${src.name}\n${src.content}`).join("\n\n");
    return { sources, context };
  } catch (err) {
    console.warn("Knowledge search failed", err);
    return { context: "" };
  }
}

async function startRun(text: string, opts: { addUserMessage: boolean }): Promise<boolean> {
  if (state.busy) {
    toast("A task is already running. Wait for it to finish.", "warn");
    return false;
  }
  const convId = state.activeConvId;
  const messages = state.messages;
  const r: ActiveRun = {
    convId,
    messages,
    streamMsg: null,
    streamBodyEl: null,
    pendingCloudIds: new Set(),
  };
  run = r;
  setBusy(true);
  setStatus("Working…", "info");
  state.currentStep = 0;
  setStep(0, state.stepLimit);

  if (opts.addUserMessage) {
    const userMsg: UiMessage = {
      id: uid("msg"),
      role: "user",
      text,
      createdAt: new Date().toISOString(),
    };
    messages.push(userMsg);
    if (convId) {
      persistConversationMessages(convId, messages);
      maybeAutoTitle(convId, text);
    }
    r.pendingCloudIds.add(userMsg.id);
    if (state.activeConvId === convId) renderMessages();
    emit("messages:changed");
  }

  let taskText = text;
  const rag = await retrieveSources(text);
  if (run !== r) return true;
  if (rag.sources && rag.sources.length > 0) {
    r.pendingSources = rag.sources;
    taskText = `${text}\n\nRetrieved context from the user's indexed documents (use when relevant):\n${rag.context}`;
  }

  try {
    const resp = await ddApi.taskRun(taskText);
    if (run === r && (!resp || resp.started === false)) {
      finishRunError(r, "The task could not be started.");
    }
  } catch (err) {
    if (run === r) finishRunError(r, errorMessage(err));
  }
  return true;
}

export async function sendMessage(raw: string, opts: { fromHome?: boolean } = {}): Promise<boolean> {
  const text = raw.trim();
  if (!text) return false;
  if (state.busy || sendLock) {
    toast("A task is already running. Wait for it to finish.", "warn");
    return false;
  }
  if (opts.fromHome || !state.activeConvId) {
    const prevActive = state.activeConvId;
    sendLock = true;
    try {
      await newConversation();
    } catch (err) {
      toast(`Could not create conversation: ${errorMessage(err)}`, "error");
    } finally {
      sendLock = false;
    }
    if (!state.activeConvId || state.activeConvId === prevActive) return false;
  }
  return startRun(text, { addUserMessage: true });
}

async function retryFromError(errorMsgId: string): Promise<void> {
  if (state.busy || sendLock) {
    toast("A task is already running. Wait for it to finish.", "warn");
    return;
  }
  const messages = state.messages;
  const idx = messages.findIndex((m) => m.id === errorMsgId);
  if (idx < 0) return;
  let userIdx = -1;
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (messages[i].role === "user") {
      userIdx = i;
      break;
    }
  }
  if (userIdx < 0) return;
  const text = messages[userIdx].text.trim();
  if (!text) return;
  // Drop the failed turn (partial reply + error + anything after it); keep the original user turn.
  messages.splice(userIdx + 1);
  if (state.activeConvId) persistConversationMessages(state.activeConvId, messages);
  emit("messages:changed");
  await startRun(text, { addUserMessage: false });
}

// ───────────── Composer state ─────────────

export function syncComposerState(): void {
  const disabled = state.busy || state.uploading;
  for (const id of ["home-send", "chat-send", "home-attach", "chat-attach"]) {
    const btn = maybeById<HTMLButtonElement>(id);
    if (btn) btn.disabled = disabled;
  }
}

// ───────────── Initialization ─────────────

export function initChat(): void {
  if (chatInit) return;
  chatInit = true;

  const homeForm = maybeById<HTMLFormElement>("home-form");
  const homeComposer = maybeById<HTMLTextAreaElement>("home-composer");
  const chatForm = maybeById<HTMLFormElement>("chat-form");
  const chatComposer = maybeById<HTMLTextAreaElement>("chat-composer");

  homeForm?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!homeComposer) return;
    const text = homeComposer.value;
    if (!text.trim()) return;
    void sendMessage(text, { fromHome: true }).then((sent) => {
      if (sent && homeComposer.value === text) homeComposer.value = "";
    });
  });

  chatForm?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!chatComposer) return;
    const text = chatComposer.value;
    if (!text.trim()) return;
    void sendMessage(text).then((sent) => {
      if (sent && chatComposer.value === text) chatComposer.value = "";
    });
  });

  const wireEnter = (textarea: HTMLTextAreaElement | null, form: HTMLFormElement | null): void => {
    if (!textarea || !form) return;
    textarea.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
      ev.preventDefault();
      if (typeof form.requestSubmit === "function") form.requestSubmit();
      else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    });
  };
  wireEnter(homeComposer, homeForm);
  wireEnter(chatComposer, chatForm);

  for (const card of Array.from(document.querySelectorAll<HTMLButtonElement>(".suggestion-card[data-suggestion]"))) {
    card.addEventListener("click", () => {
      const text = card.dataset.suggestion || "";
      const composer = maybeById<HTMLTextAreaElement>("home-composer");
      if (!composer) return;
      composer.value = text;
      composer.focus();
      composer.setSelectionRange(text.length, text.length);
    });
  }

  byId("home-attach").addEventListener("click", () => {
    void pickAndUploadDocument();
  });
  byId("chat-attach").addEventListener("click", () => {
    void pickAndUploadDocument();
  });

  on("messages:changed", () => {
    if (run) return;
    renderMessages();
  });
  on("active:changed", () => {
    if (run) return;
    renderMessages();
  });
  on("busy:changed", () => syncComposerState());
  on("uploading:changed", () => syncComposerState());

  syncComposerState();
  renderMessages();
}
