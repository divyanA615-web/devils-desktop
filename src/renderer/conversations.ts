// Conversations: local + Cloud CRUD, active conversation loading, History search.

import Fuse from "fuse.js";
import type { ChatMessage, Conversation, ConversationSearchResult } from "../shared/types";
import {
  byId,
  ddApi,
  emit,
  errorMessage,
  formatRelative,
  on,
  storageGet,
  storageGetJson,
  storageRemove,
  storageSetJson,
  toast,
  uid,
} from "./core";
import { confirmDialog, promptDialog } from "./dialogs";
import { icon } from "./icons";
import { navigate, syncExportButton } from "./router";
import { isCloudMode, state, type UiMessage, type UiSource, type UiToolCall } from "./state";

const CONV_LIST_KEY = "devils-desktop.conversations";
const CONV_KEY_PREFIX = "devils-desktop.conv.";
const ACTIVE_CONV_KEY = "devils-desktop.activeConv";
const LEGACY_CHAT_KEY = "devils-desktop.chat";

let openSeq = 0;
let convInit = false;

// ───────────── Local storage helpers ─────────────

function loadLocalConversations(): Conversation[] {
  const parsed = storageGetJson<unknown>(CONV_LIST_KEY, []);
  if (!Array.isArray(parsed)) return [];
  const out: Conversation[] = [];
  for (const raw of parsed) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Partial<Conversation>;
    if (typeof row.id !== "string" || !row.id) continue;
    out.push({
      id: row.id,
      title: typeof row.title === "string" && row.title ? row.title : "Untitled",
      model: typeof row.model === "string" ? row.model : undefined,
      created_at: typeof row.created_at === "string" ? row.created_at : undefined,
      updated_at: typeof row.updated_at === "string" ? row.updated_at : new Date().toISOString(),
    });
  }
  return out;
}

function saveLocalConversations(): void {
  const ok = storageSetJson(CONV_LIST_KEY, state.conversations);
  if (!ok) toast("Could not save conversations to local storage.", "error");
}

function normalizeCloudConv(row: { id?: unknown; title?: unknown; created_at?: unknown; updated_at?: unknown }): Conversation {
  const id = typeof row.id === "string" ? row.id : "";
  const created = typeof row.created_at === "string" ? row.created_at : undefined;
  const updated = typeof row.updated_at === "string" ? row.updated_at : created || new Date().toISOString();
  return {
    id,
    title: typeof row.title === "string" && row.title ? row.title : "Untitled",
    created_at: created,
    updated_at: updated,
  };
}

export function loadLocalMessages(convId: string): UiMessage[] {
  const raw = storageGetJson<unknown>(CONV_KEY_PREFIX + convId, []);
  if (!Array.isArray(raw)) return [];
  return normalizeMessages(raw);
}

function saveLocalMessages(convId: string, messages: UiMessage[]): void {
  const ok = storageSetJson(CONV_KEY_PREFIX + convId, messages);
  if (!ok) toast("Could not save messages to local storage.", "error");
}

// ───────────── Message normalization (new UiMessage + legacy ChatMessage) ─────────────

function normalizeSources(raw: unknown): UiSource[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: UiSource[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const src = item as { name?: unknown; content?: unknown };
    if (typeof src.name !== "string") continue;
    out.push({ name: src.name, content: typeof src.content === "string" ? src.content : "" });
  }
  return out.length ? out : undefined;
}

function normalizeTools(raw: unknown): UiToolCall[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: UiToolCall[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const t = item as Partial<UiToolCall> & { args?: unknown; content?: unknown; error?: unknown };
    if (typeof t.name !== "string" || !t.name) continue;
    const status: UiToolCall["status"] =
      t.status === "running" || t.status === "error" || t.status === "done" ? t.status : "done";
    out.push({
      id: typeof t.id === "string" && t.id ? t.id : uid("tool"),
      name: t.name,
      args: typeof t.args === "string" ? t.args : t.args !== undefined ? safeStringify(t.args) : "",
      content: typeof t.content === "string" ? t.content : t.content !== undefined ? safeStringify(t.content) : "",
      status,
      error: typeof t.error === "string" ? t.error : undefined,
    });
  }
  return out.length ? out : undefined;
}

function safeStringify(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function normalizeUiMessage(raw: unknown): UiMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const role = row.role;
  if (role === "user") {
    return {
      id: typeof row.id === "string" && row.id ? row.id : uid("msg"),
      role: "user",
      text: typeof row.text === "string" ? row.text : "",
      createdAt: typeof row.createdAt === "string" ? row.createdAt : undefined,
    };
  }
  if (role === "assistant") {
    const msg: UiMessage = {
      id: typeof row.id === "string" && row.id ? row.id : uid("msg"),
      role: "assistant",
      text: typeof row.text === "string" ? row.text : "",
      kind: row.kind === "error" ? "error" : "normal",
      createdAt: typeof row.createdAt === "string" ? row.createdAt : undefined,
      status: row.status === "streaming" || row.status === "error" ? row.status : "done",
    };
    const tools = normalizeTools(row.tools);
    if (tools) msg.tools = tools;
    const sources = normalizeSources(row.sources);
    if (sources) msg.sources = sources;
    // Legacy assistant toolCalls (no results stored) → show as tool cards.
    if (!msg.tools && Array.isArray(row.toolCalls) && row.toolCalls.length > 0) {
      const legacyTools: UiToolCall[] = [];
      for (const tc of row.toolCalls) {
        if (!tc || typeof tc !== "object") continue;
        const call = tc as { id?: unknown; name?: unknown; args?: unknown };
        if (typeof call.name !== "string") continue;
        legacyTools.push({
          id: typeof call.id === "string" ? call.id : uid("tool"),
          name: call.name,
          args: call.args !== undefined ? safeStringify(call.args) : "",
          content: "",
          status: "done",
        });
      }
      if (legacyTools.length) msg.tools = legacyTools;
    }
    return msg;
  }
  if (role === "tool") {
    const name = typeof row.name === "string" && row.name ? row.name : "tool";
    return {
      id: typeof row.id === "string" && row.id ? row.id : uid("msg"),
      role: "assistant",
      text: "",
      kind: "normal",
      status: "done",
      tools: [
        {
          id: typeof row.toolId === "string" && row.toolId ? row.toolId : uid("tool"),
          name,
          args: "",
          content: typeof row.content === "string" ? row.content : "",
          status: "done",
        },
      ],
    };
  }
  return null;
}

export function normalizeMessages(raw: unknown[]): UiMessage[] {
  const out: UiMessage[] = [];
  for (const item of raw) {
    const msg = normalizeUiMessage(item);
    if (msg) out.push(msg);
  }
  return out;
}

// ───────────── Persistence helpers used by chat.ts ─────────────

export function persistConversationMessages(convId: string | null, messages: UiMessage[]): void {
  if (!convId) return;
  saveLocalMessages(convId, messages);
  const conv = state.conversations.find((c) => c.id === convId);
  if (conv) {
    conv.updated_at = new Date().toISOString();
    if (!isCloudMode()) saveLocalConversations();
  }
}

export async function syncMessageToCloud(convId: string | null, msg: UiMessage): Promise<void> {
  if (!isCloudMode() || !convId || convId.startsWith("local-")) return;
  // Never send transient streaming state to Cloud.
  const payload: UiMessage = { ...msg };
  if (payload.status === "streaming") payload.status = "done";
  try {
    const resp = await ddApi.msgAppend({ conversationId: convId, kind: payload.role, payload });
    if (!resp || !resp.ok) {
      toast(`Could not sync message to Cloud: ${resp?.error || "unknown error"}`, "error");
    }
  } catch (err) {
    toast(`Could not sync message to Cloud: ${errorMessage(err)}`, "error");
  }
}

export function maybeAutoTitle(convId: string | null, text: string): void {
  if (!convId) return;
  const conv = state.conversations.find((c) => c.id === convId);
  if (!conv) return;
  const current = (conv.title || "").trim();
  const isDefault =
    !current || /^new conversation$/i.test(current) || current === "Untitled" || current === "Imported conversation";
  if (!isDefault) return;
  const title = text.replace(/\s+/g, " ").trim().slice(0, 60) || "New conversation";
  conv.title = title;
  conv.updated_at = new Date().toISOString();
  if (!isCloudMode()) saveLocalConversations();
  emit("conversations:changed");
  if (isCloudMode() && !convId.startsWith("local-")) {
    ddApi
      .convRename({ id: convId, title })
      .then((resp) => {
        if (!resp || !resp.ok) {
          toast(`Could not sync title to Cloud: ${resp?.error || "unknown error"}`, "error");
        }
      })
      .catch((err) => toast(`Could not sync title to Cloud: ${errorMessage(err)}`, "error"));
  }
}

// ───────────── Migration ─────────────

export function migrateLegacyChat(): void {
  const locals = loadLocalConversations();
  if (locals.length > 0) return;
  const raw = storageGetJson<unknown>(LEGACY_CHAT_KEY, []);
  if (!Array.isArray(raw) || raw.length === 0) return;
  const messages = normalizeMessages(raw);
  if (messages.length === 0) return;
  const now = new Date().toISOString();
  const conv: Conversation = {
    id: `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    title: "Imported conversation",
    updated_at: now,
    created_at: now,
  };
  storageSetJson(CONV_KEY_PREFIX + conv.id, messages);
  storageSetJson(CONV_LIST_KEY, [conv]);
}

// ───────────── Loading / opening / CRUD ─────────────

export function readStoredActiveId(): string | null {
  const id = storageGet(ACTIVE_CONV_KEY);
  return id && id.trim() ? id : null;
}

export function reconcileActiveConversation(): void {
  if (!state.activeConvId) {
    syncExportButton();
    return;
  }
  if (state.conversations.some((c) => c.id === state.activeConvId)) return;
  state.activeConvId = null;
  state.messages = [];
  storageRemove(ACTIVE_CONV_KEY);
  emit("active:changed");
  emit("messages:changed");
  if (state.view === "chat") navigate("home");
  else syncExportButton();
}

export async function loadConversations(): Promise<void> {
  if (isCloudMode()) {
    try {
      const resp = await ddApi.convList();
      if (resp && resp.ok && Array.isArray(resp.data)) {
        state.conversations = resp.data
          .map((row) => normalizeCloudConv(row))
          .filter((conv) => Boolean(conv.id));
      } else {
        state.conversations = [];
        const reason = (resp as unknown as { error?: string } | null)?.error || "unknown error";
        toast(`Could not load Cloud conversations: ${reason}`, "error");
      }
    } catch (err) {
      state.conversations = [];
      toast(`Could not load Cloud conversations: ${errorMessage(err)}`, "error");
    }
  } else {
    state.conversations = loadLocalConversations();
  }
  emit("conversations:changed");
  reconcileActiveConversation();
}

export async function newConversation(): Promise<void> {
  if (state.busy) {
    toast("Wait for the current task to finish before starting a new conversation.", "warn");
    return;
  }
  if (isCloudMode()) {
    try {
      const resp = await ddApi.convCreate("New conversation");
      if (!resp || !resp.ok || !resp.data) {
        toast(`Could not create Cloud conversation: ${resp?.error || "unknown error"}`, "error");
        return;
      }
      const conv = normalizeCloudConv(resp.data);
      if (!conv.id) {
        toast("Could not create Cloud conversation: missing conversation id.", "error");
        return;
      }
      state.conversations.unshift(conv);
      emit("conversations:changed");
      await openConversation(conv.id, { force: true });
      return;
    } catch (err) {
      toast(`Could not create Cloud conversation: ${errorMessage(err)}`, "error");
      return;
    }
  }

  const now = new Date().toISOString();
  const conv: Conversation = {
    id: `local-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    title: "New conversation",
    model: state.settings.providers?.[state.settings.provider]?.model || "",
    updated_at: now,
    created_at: now,
  };
  state.conversations.unshift(conv);
  saveLocalConversations();
  emit("conversations:changed");
  await openConversation(conv.id, { force: true });
}

export async function openConversation(convId: string, opts: { force?: boolean } = {}): Promise<void> {
  if (!convId) return;
  if (!opts.force && state.activeConvId === convId) return;
  if (state.busy) {
    toast("Wait for the current task to finish before switching conversations.", "warn");
    return;
  }
  if (!isCloudMode() && !state.conversations.some((c) => c.id === convId)) {
    toast("Conversation not found.", "error");
    return;
  }
  const seq = ++openSeq;
  state.activeConvId = convId;
  storageSetJson(ACTIVE_CONV_KEY, convId);
  state.messages = [];
  emit("active:changed");
  emit("messages:changed");

  let loaded: UiMessage[] = [];
  if (isCloudMode() && !convId.startsWith("local-")) {
    try {
      const resp = await ddApi.msgList(convId);
      if (seq !== openSeq) return;
      if (resp && resp.ok && Array.isArray(resp.data) && resp.data.length > 0) {
        loaded = normalizeMessages(resp.data);
      } else {
        if (resp && !resp.ok && resp.error) toast(`Could not load Cloud messages: ${resp.error}`, "error");
        loaded = loadLocalMessages(convId);
      }
    } catch (err) {
      if (seq !== openSeq) return;
      toast(`Could not load Cloud messages: ${errorMessage(err)}`, "error");
      loaded = loadLocalMessages(convId);
    }
  } else {
    loaded = loadLocalMessages(convId);
  }
  if (seq !== openSeq) return;

  state.messages = loaded;
  emit("messages:changed");
  navigate("chat");
  ddApi.taskReset().catch(() => {
    // Resetting an idle task is best-effort.
  });
}

export async function renameConversation(convId: string, currentTitle: string): Promise<void> {
  const next = await promptDialog({
    title: "Rename conversation",
    message: "Enter a new title for this conversation.",
    label: "Title",
    initialValue: currentTitle || "",
    confirmLabel: "Rename",
    placeholder: "Conversation title",
  });
  if (next === null) return;
  const title = next.trim().slice(0, 120) || "Untitled";
  const conv = state.conversations.find((c) => c.id === convId);
  if (!conv) return;
  if (isCloudMode() && !convId.startsWith("local-")) {
    try {
      const resp = await ddApi.convRename({ id: convId, title });
      if (!resp || !resp.ok) {
        toast(`Could not rename conversation: ${resp?.error || "unknown error"}`, "error");
        return;
      }
    } catch (err) {
      toast(`Could not rename conversation: ${errorMessage(err)}`, "error");
      return;
    }
  }
  conv.title = title;
  conv.updated_at = new Date().toISOString();
  if (!isCloudMode()) saveLocalConversations();
  emit("conversations:changed");
}

export async function deleteConversation(convId: string): Promise<void> {
  if (state.busy) {
    toast("Wait for the current task to finish before deleting conversations.", "warn");
    return;
  }
  const conv = state.conversations.find((c) => c.id === convId);
  const title = conv?.title || "this conversation";
  const ok = await confirmDialog({
    title: "Delete conversation",
    message: `Delete “${title}”? Messages will be removed.`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  if (isCloudMode() && !convId.startsWith("local-")) {
    try {
      const resp = await ddApi.convDelete(convId);
      if (!resp || !resp.ok) {
        toast(`Could not delete conversation: ${resp?.error || "unknown error"}`, "error");
        return;
      }
    } catch (err) {
      toast(`Could not delete conversation: ${errorMessage(err)}`, "error");
      return;
    }
  }
  state.conversations = state.conversations.filter((c) => c.id !== convId);
  if (storageGet(CONV_KEY_PREFIX + convId) !== null) {
    storageRemove(CONV_KEY_PREFIX + convId);
  }
  if (!isCloudMode()) saveLocalConversations();
  emit("conversations:changed");

  if (state.activeConvId === convId) {
    state.activeConvId = null;
    state.messages = [];
    storageRemove(ACTIVE_CONV_KEY);
    emit("active:changed");
    emit("messages:changed");
    if (state.conversations.length > 0) {
      await openConversation(state.conversations[0].id, { force: true });
    } else {
      navigate("home");
    }
  } else {
    syncExportButton();
  }
}

// ───────────── History rendering ─────────────

interface SearchResultView {
  conversation: Conversation;
  matches: Array<{ messageIndex: number; snippet: string; score: number }>;
  score: number;
}

let historyInit = false;
let searchSeq = 0;
let searchTimer: number | null = null;
let lastQuery = "";
let searchResults: SearchResultView[] | null = null;
let searchPending = false;
let searchNote = "";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightInto(el: HTMLElement, text: string, query: string): void {
  el.textContent = "";
  const tokens = Array.from(new Set(query.toLowerCase().split(/\s+/).filter(Boolean)));
  if (tokens.length === 0) {
    el.textContent = text;
    return;
  }
  const pattern = new RegExp(`(${tokens.map(escapeRegExp).join("|")})`, "gi");
  const tokenSet = new Set(tokens);
  for (const part of text.split(pattern)) {
    if (!part) continue;
    if (tokenSet.has(part.toLowerCase())) {
      const mark = document.createElement("mark");
      mark.textContent = part;
      el.appendChild(mark);
    } else {
      el.appendChild(document.createTextNode(part));
    }
  }
}

function makeSnippet(text: string, query: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const lower = flat.toLowerCase();
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  let idx = -1;
  for (const token of tokens) {
    const pos = lower.indexOf(token);
    if (pos >= 0 && (idx === -1 || pos < idx)) idx = pos;
  }
  if (idx < 0) return flat.slice(0, 140) + (flat.length > 140 ? "…" : "");
  const start = Math.max(0, idx - 40);
  const end = Math.min(flat.length, idx + 110);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

function localSearch(query: string): SearchResultView[] {
  interface LocalDoc {
    conversation: Conversation;
    title: string;
    messagesText: string;
    messages: UiMessage[];
  }
  const docs: LocalDoc[] = state.conversations.map((conversation) => {
    const messages = loadLocalMessages(conversation.id);
    return {
      conversation,
      title: conversation.title || "",
      messagesText: messages
        .map((m) => m.text)
        .filter(Boolean)
        .join("\n"),
      messages,
    };
  });
  const fuse = new Fuse(docs, {
    keys: [
      { name: "title", weight: 0.4 },
      { name: "messagesText", weight: 0.6 },
    ],
    includeScore: true,
    threshold: 0.4,
    ignoreLocation: true,
    minMatchCharLength: 2,
  });
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = fuse.search(query);
  return hits.map((hit) => {
    const doc = hit.item;
    const matches: SearchResultView["matches"] = [];
    doc.messages.forEach((message, index) => {
      if (!message.text) return;
      const lower = message.text.toLowerCase();
      if (!tokens.some((token) => lower.includes(token))) return;
      matches.push({ messageIndex: index, snippet: makeSnippet(message.text, query), score: hit.score ?? 0 });
    });
    return {
      conversation: doc.conversation,
      matches: matches.slice(0, 5),
      score: hit.score ?? 0,
    };
  });
}

function normalizeSearchResults(raw: unknown[]): SearchResultView[] {
  const out: SearchResultView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Partial<ConversationSearchResult>;
    const convRaw = row.conversation as { id?: unknown; title?: unknown; created_at?: unknown; updated_at?: unknown } | undefined;
    if (!convRaw) continue;
    const conversation = normalizeCloudConv(convRaw);
    if (!conversation.id) continue;
    const matches: SearchResultView["matches"] = [];
    if (Array.isArray(row.matches)) {
      for (const m of row.matches) {
        if (!m || typeof m !== "object") continue;
        const match = m as { messageIndex?: unknown; snippet?: unknown; score?: unknown };
        if (typeof match.snippet !== "string") continue;
        matches.push({
          messageIndex: typeof match.messageIndex === "number" ? match.messageIndex : 0,
          snippet: match.snippet,
          score: typeof match.score === "number" ? match.score : 0,
        });
      }
    }
    out.push({ conversation, matches, score: typeof row.score === "number" ? row.score : 0 });
  }
  return out;
}

async function runSearch(rawQuery: string): Promise<void> {
  const query = rawQuery.trim();
  const seq = ++searchSeq;
  lastQuery = query;
  searchNote = "";
  if (!query) {
    searchResults = null;
    searchPending = false;
    renderHistory();
    return;
  }
  searchPending = true;
  searchResults = null;
  renderHistory();

  if (isCloudMode()) {
    try {
      const resp = await ddApi.convSearch({ query, limit: 20 });
      if (seq !== searchSeq) return;
      if (resp && resp.ok && Array.isArray(resp.data)) {
        searchResults = normalizeSearchResults(resp.data);
        searchPending = false;
        renderHistory();
        return;
      }
      searchNote = `Cloud search failed (${resp?.error || "unknown error"}); showing local results.`;
    } catch (err) {
      if (seq !== searchSeq) return;
      searchNote = `Cloud search failed (${errorMessage(err)}); showing local results.`;
    }
  }
  if (seq !== searchSeq) return;
  searchResults = localSearch(query);
  searchPending = false;
  renderHistory();
}

function buildEmptyState(title: string, description: string): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "empty-state";
  const iconEl = document.createElement("span");
  iconEl.className = "empty-state-icon";
  iconEl.innerHTML = icon("chat", 22);
  const titleEl = document.createElement("div");
  titleEl.className = "empty-state-title";
  titleEl.textContent = title;
  const desc = document.createElement("p");
  desc.className = "t-body";
  desc.textContent = description;
  wrap.append(iconEl, titleEl, desc);
  return wrap;
}

interface HistoryItemOptions {
  conversation: Conversation;
  metaText: string;
  active: boolean;
  snippets?: Array<{ text: string; query: string }>;
}

function createHistoryItem(opts: HistoryItemOptions): HTMLElement {
  const { conversation } = opts;
  const title = conversation.title || "Untitled";
  const item = document.createElement("div");
  item.className = "history-item";
  if (opts.active) item.classList.add("is-active");

  const iconEl = document.createElement("span");
  iconEl.className = "history-item-icon";
  iconEl.innerHTML = icon("chat", 15);

  const main = document.createElement("button");
  main.type = "button";
  main.className = "history-item-main";
  main.setAttribute("aria-label", `Open conversation ${title}`);
  main.addEventListener("click", () => {
    void openConversation(conversation.id);
  });

  const titleEl = document.createElement("span");
  titleEl.className = "history-item-title";
  titleEl.textContent = title;
  const metaEl = document.createElement("span");
  metaEl.className = "history-item-meta";
  metaEl.textContent = opts.metaText;
  main.append(titleEl, metaEl);

  if (opts.snippets) {
    for (const snippet of opts.snippets) {
      const snipEl = document.createElement("span");
      snipEl.className = "history-item-snippet";
      highlightInto(snipEl, snippet.text, snippet.query);
      main.appendChild(snipEl);
    }
  }

  const actions = document.createElement("div");
  actions.className = "history-item-actions";
  const renameBtn = document.createElement("button");
  renameBtn.type = "button";
  renameBtn.className = "icon-btn-xs";
  renameBtn.title = "Rename conversation";
  renameBtn.setAttribute("aria-label", `Rename ${title}`);
  renameBtn.innerHTML = icon("edit", 13);
  renameBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void renameConversation(conversation.id, title);
  });
  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "icon-btn-xs";
  deleteBtn.title = "Delete conversation";
  deleteBtn.setAttribute("aria-label", `Delete ${title}`);
  deleteBtn.innerHTML = icon("trash", 13);
  deleteBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void deleteConversation(conversation.id);
  });
  actions.append(renameBtn, deleteBtn);

  item.append(iconEl, main, actions);
  return item;
}

function renderSearchResults(container: HTMLElement, meta: HTMLElement, query: string, results: SearchResultView[]): void {
  const suffix = searchNote ? ` · ${searchNote}` : "";
  meta.textContent = `${results.length} result${results.length === 1 ? "" : "s"} for “${query}”${suffix}`;
  if (results.length === 0) {
    container.appendChild(buildEmptyState("No matching conversations", "Try a different search term."));
    return;
  }
  const list = document.createElement("div");
  list.className = "history-list";
  for (const result of results) {
    const conv = result.conversation;
    const matches = result.matches.slice(0, 2);
    const metaParts = [formatRelative(conv.updated_at), `${result.matches.length} match${result.matches.length === 1 ? "" : "es"}`];
    if (!conv.updated_at) metaParts.shift();
    list.appendChild(
      createHistoryItem({
        conversation: conv,
        metaText: metaParts.filter(Boolean).join(" · "),
        active: conv.id === state.activeConvId,
        snippets:
          matches.length > 0
            ? matches.map((m) => ({ text: m.snippet, query }))
            : [{ text: conv.title || "", query }],
      })
    );
  }
  container.appendChild(list);
}

function renderDefaultHistory(container: HTMLElement, meta: HTMLElement): void {
  const conversations = [...state.conversations].sort((a, b) => {
    const ta = new Date(a.updated_at || 0).getTime() || 0;
    const tb = new Date(b.updated_at || 0).getTime() || 0;
    return tb - ta;
  });
  meta.textContent = `${conversations.length} conversation${conversations.length === 1 ? "" : "s"} · ${
    isCloudMode() ? "Cloud synced" : "Stored on this device"
  }`;
  if (conversations.length === 0) {
    container.appendChild(buildEmptyState("No conversations yet", "Start a chat from Home to see it here."));
    return;
  }
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 24 * 60 * 60 * 1000;
  const start7 = startToday - 7 * 24 * 60 * 60 * 1000;
  const buckets: Array<{ label: string; items: Conversation[] }> = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "Previous 7 days", items: [] },
    { label: "Older", items: [] },
  ];
  for (const conv of conversations) {
    const t = new Date(conv.updated_at || 0).getTime();
    if (!Number.isNaN(t) && t >= startToday) buckets[0].items.push(conv);
    else if (!Number.isNaN(t) && t >= startYesterday) buckets[1].items.push(conv);
    else if (!Number.isNaN(t) && t >= start7) buckets[2].items.push(conv);
    else buckets[3].items.push(conv);
  }
  for (const bucket of buckets) {
    if (bucket.items.length === 0) continue;
    const group = document.createElement("div");
    group.className = "history-group";
    const heading = document.createElement("div");
    heading.className = "history-group-title";
    heading.textContent = bucket.label;
    const list = document.createElement("div");
    list.className = "history-list";
    for (const conv of bucket.items) {
      const rel = formatRelative(conv.updated_at);
      list.appendChild(
        createHistoryItem({
          conversation: conv,
          metaText: [rel, `updated ${rel || "recently"}`].filter(Boolean).join(" · "),
          active: conv.id === state.activeConvId,
        })
      );
    }
    group.append(heading, list);
    container.appendChild(group);
  }
}

export function renderHistory(): void {
  const container = byId("history-groups");
  const meta = byId("history-meta");
  const input = byId<HTMLInputElement>("history-search");
  const query = input.value.trim();
  container.textContent = "";
  if (!query) {
    renderDefaultHistory(container, meta);
    return;
  }
  if (searchPending) {
    meta.textContent = `Searching for “${query}”…`;
    return;
  }
  if (lastQuery !== query || searchResults === null) {
    meta.textContent = `Searching for “${query}”…`;
    return;
  }
  renderSearchResults(container, meta, query, searchResults);
}

export function initConversations(): void {
  if (convInit) return;
  convInit = true;

  const searchInput = byId<HTMLInputElement>("history-search");
  searchInput.addEventListener("input", () => {
    if (searchTimer !== null) window.clearTimeout(searchTimer);
    searchPending = true;
    renderHistory();
    searchTimer = window.setTimeout(() => {
      searchTimer = null;
      void runSearch(searchInput.value);
    }, 250);
  });

  byId("history-new-chat").addEventListener("click", () => {
    void newConversation();
  });

  byId("history-refresh").addEventListener("click", () => {
    const query = searchInput.value.trim();
    if (query) {
      if (searchTimer !== null) {
        window.clearTimeout(searchTimer);
        searchTimer = null;
      }
      void runSearch(query);
    } else if (isCloudMode()) {
      void loadConversations();
    } else {
      state.conversations = loadLocalConversations();
      emit("conversations:changed");
      renderHistory();
    }
  });

  on("conversations:changed", () => renderHistory());
  on("active:changed", () => renderHistory());
  on("history:refresh", () => renderHistory());
  on("view:changed", (view) => {
    if (view === "history") renderHistory();
  });
  on("cloud:changed", () => {
    searchSeq++;
    searchPending = false;
    searchResults = null;
    lastQuery = "";
    searchNote = "";
    const query = searchInput.value.trim();
    if (query) void runSearch(query);
    else renderHistory();
  });

  renderHistory();
}

// Keep ChatMessage imported for legacy compatibility checks.
export type { ChatMessage };
