// Devil's Desktop Renderer - TypeScript version
// This is a migration from the original app.js

import type { DDApi, DDApiEvent, ChatMessage, Conversation, ScheduledTask, MCPTool, ProviderInfo, SupabaseStatus, AppConfig, ConversationSearchResult } from "@shared/types";
import Fuse from "fuse.js";

// Access ddApi from window (exposed by preload script)
const ddApi = window.ddApi as DDApi;

// DOM Elements
const statusLine = document.getElementById("status-line") as HTMLElement;
const stepCounter = document.getElementById("step-counter") as HTMLElement;
const chatLog = document.getElementById("chat-log") as HTMLElement;
const taskForm = document.getElementById("task-form") as HTMLFormElement;
const taskInput = document.getElementById("task-input") as HTMLTextAreaElement;
const btnRun = document.getElementById("btn-run") as HTMLButtonElement;
const btnNewChat = document.getElementById("btn-new-chat") as HTMLButtonElement;
const serverList = document.getElementById("server-list") as HTMLElement;
const toolList = document.getElementById("tool-list") as HTMLElement;
const mcpStartAll = document.getElementById("mcp-start-all") as HTMLButtonElement;
const mcpRefresh = document.getElementById("mcp-refresh") as HTMLButtonElement;
const btnSettings = document.getElementById("btn-settings") as HTMLButtonElement;
const btnAudit = document.getElementById("btn-audit") as HTMLButtonElement;
const godmodBanner = document.getElementById("godmod-banner") as HTMLElement;

const modeCheckboxes = {
  "10x": document.getElementById("mode-10x") as HTMLInputElement,
  accountable: document.getElementById("mode-accountable") as HTMLInputElement,
  godmod: document.getElementById("mode-godmod") as HTMLInputElement,
};

const settingsModal = document.getElementById("settings-modal") as HTMLElement;
const providerSelect = document.getElementById("provider-select") as HTMLSelectElement;
const kAnthroApiKey = document.getElementById("k-anthro-key") as HTMLInputElement;
const kAnthroModel = document.getElementById("k-anthro-model") as HTMLInputElement;
const kAnthroBase = document.getElementById("k-anthro-base") as HTMLInputElement;
const systemPrompt = document.getElementById("system-prompt") as HTMLTextAreaElement;
const providerHint = document.getElementById("provider-hint") as HTMLElement;
const mcpJson = document.getElementById("mcp-json") as HTMLTextAreaElement;
const mcpJsonError = document.getElementById("mcp-json-error") as HTMLElement;
const settingsCancel = document.getElementById("settings-cancel") as HTMLButtonElement;
const settingsSave = document.getElementById("settings-save") as HTMLButtonElement;

const auditModal = document.getElementById("audit-modal") as HTMLElement;
const auditLog = document.getElementById("audit-log") as HTMLElement;
const auditClose = document.getElementById("audit-close") as HTMLButtonElement;

const typingIndicator = document.getElementById("typing-indicator") as HTMLElement;

const conversationList = document.getElementById("conversation-list") as HTMLElement;
const btnNewConversation = document.getElementById("btn-new-conversation") as HTMLButtonElement;

const taskGoalInput = document.getElementById("task-goal-input") as HTMLInputElement;
const taskIntervalSelect = document.getElementById("task-interval-select") as HTMLSelectElement;
const taskAddBtn = document.getElementById("task-add-btn") as HTMLButtonElement;
const taskListPanel = document.getElementById("task-list-panel") as HTMLElement;

const sbUrl = document.getElementById("sb-url") as HTMLInputElement;
const sbAnonKey = document.getElementById("sb-anon-key") as HTMLInputElement;
const sbEmail = document.getElementById("sb-email") as HTMLInputElement;
const sbCode = document.getElementById("sb-code") as HTMLInputElement;
const btnSendCode = document.getElementById("btn-send-code") as HTMLButtonElement;
const btnVerifyCode = document.getElementById("btn-verify-code") as HTMLButtonElement;
const cloudStatus = document.getElementById("cloud-status") as HTMLElement;
const btnCloudSignOut = document.getElementById("btn-cloud-signout") as HTMLButtonElement;

const sidebarToggle = document.getElementById("btn-sidebar-toggle") as HTMLButtonElement;
const chatInput = document.getElementById("chat-input") as HTMLInputElement;
const chatSend = document.getElementById("chat-send") as HTMLButtonElement;
const chatAttach = document.getElementById("chat-attach") as HTMLButtonElement;

const toastEl = document.getElementById("toast") as HTMLElement;
const modelChip = document.getElementById("model-chip") as HTMLElement;
const histList = document.getElementById("hist-list") as HTMLElement;
const histSearchInput = document.getElementById("hist-search-input") as HTMLInputElement;
const btnHistory = document.getElementById("btn-history") as HTMLButtonElement;
const btnHistoryNew = document.getElementById("btn-history-new") as HTMLButtonElement;
const btnNewChatSidebar = document.getElementById("btn-new-chat-sidebar") as HTMLButtonElement;

const btnTheme = document.getElementById("theme-toggle") as HTMLDivElement;
const connectorsList = document.getElementById("connectors-list") as HTMLElement;
const connectorName = document.getElementById("connector-name") as HTMLInputElement;
const connectorCommand = document.getElementById("connector-command") as HTMLInputElement;
const connectorArgs = document.getElementById("connector-args") as HTMLInputElement;
const btnConnectorAdd = document.getElementById("btn-connector-add") as HTMLButtonElement;

const homeInput = document.getElementById("home-input") as HTMLInputElement;
const homeSend = document.getElementById("home-send") as HTMLButtonElement;
const homeAttach = document.getElementById("home-attach") as HTMLButtonElement;
const agentGrid = document.getElementById("agent-grid") as HTMLElement;
const catTabs = document.getElementById("cat-tabs") as HTMLElement;

const CHAT_STORAGE_KEY = "devils-desktop.chat";
const CONV_LIST_KEY = "devils-desktop.conversations";
const CONV_KEY_PREFIX = "devils-desktop.conv.";
const ACTIVE_CONV_KEY = "devils-desktop.activeConv";

let settings: AppConfig | null = null;
let mcpState = new Map<string, { status: string; raw: unknown }>();
let busy = false;
let streamingAssistantNode: HTMLElement | null = null;
let PROVIDER_CATALOG: ProviderInfo[] = [];
let conversations: Conversation[] = [];
let activeConvId: string | null = null;
let cloudMode = false;
let pendingFile: { name: string; content: string } | null = null;
let pendingDocument: { name: string; mimeType: string; filePath: string } | null = null;
let currentConv: Conversation | null = null;

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function setStatus(text: string): void {
  statusLine.textContent = text;
}

function setBusy(value: boolean): void {
  busy = value;
  btnRun.disabled = value;
  taskInput.disabled = value;
}

let toastTimer: ReturnType<typeof setTimeout>;
function toast(msg: string): void {
  const t = toastEl;
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

function go(name: string): void {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  const target = document.getElementById("screen-" + name);
  if (target) target.classList.add("active");
  if (statusLine) statusLine.textContent = name === "history" ? "History" : name === "home" ? "Home" : "Idle";
  if (name === "home") renderHome();
}

function renderHome(): void {
  const input = document.getElementById("home-input");
  if (input) input.value = "";
  input?.focus();
}

function stepText(payload: { step?: number; limit?: number }): string {
  const step = typeof payload.step === "number" ? payload.step : null;
  const limit = typeof payload.limit === "number" ? payload.limit : null;
  if (step !== null && limit !== null) return `${step}/${limit}`;
  if (step !== null) return String(step);
  return "";
}

function loadChat(convId: string): ChatMessage[] {
  try {
    const raw = localStorage.getItem(CONV_KEY_PREFIX + String(convId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveChat(): void {
  if (!activeConvId) return;
  try {
    localStorage.setItem(CONV_KEY_PREFIX + String(activeConvId), JSON.stringify(chatItems));
  } catch {
    // ignore
  }
}

let chatItems: ChatMessage[] = [];

function pushChatItem(item: ChatMessage): void {
  if (pendingFile) {
    item.sources = item.sources || [];
    item.sources.push({ name: pendingFile.name, content: pendingFile.content });
    pendingFile = null;
  }
  chatItems.push(item);
  saveChat();
  renderChatItem(item);
  chatLog.scrollTop = chatLog.scrollHeight;
  if (cloudMode && activeConvId) {
    ddApi.msgAppend({ conversationId: activeConvId, kind: item.role, payload: item }).catch(() => {});
  }
}

// Conversations (local + cloud)
function loadLocalConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONV_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalConversations(): void {
  try {
    localStorage.setItem(CONV_LIST_KEY, JSON.stringify(conversations));
  } catch {
    // ignore
  }
}

function migrateLegacyChat(): void {
  const locals = loadLocalConversations();
  if (locals.length > 0) return;
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    const items = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(items) || items.length === 0) return;
    const conv = {
      id: "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      title: "Imported conversation",
      updated_at: new Date().toISOString(),
    };
    localStorage.setItem(CONV_KEY_PREFIX + conv.id, JSON.stringify(items));
    localStorage.setItem(CONV_LIST_KEY, JSON.stringify([conv]));
  } catch {
    // ignore
  }
}

function normalizeCloudConv(row: { id: string; title?: string; updated_at?: string; created_at?: string }): Conversation {
  return {
    id: row.id,
    title: row.title || "Untitled",
    updated_at: row.updated_at || row.created_at || "",
  };
}

async function loadConversations(): Promise<void> {
  if (cloudMode) {
    const resp = await ddApi.convList();
    if (resp && resp.ok && Array.isArray(resp.data)) {
      conversations = resp.data.map(normalizeCloudConv);
      return;
    }
    conversations = loadLocalConversations();
    return;
  }
  conversations = loadLocalConversations();
}

function renderConversations(): void {
  conversationList.textContent = "";
  if (conversations.length === 0) {
    const li = el("li", "conversation-empty", "No conversations yet");
    conversationList.appendChild(li);
    return;
  }
  for (const conv of conversations) {
    const li = el("li", "conversation-row" + (conv.id === activeConvId ? " active" : ""));
    const title = el("span", "conversation-title", conv.title || "Untitled");
    const rename = el("button", "conversation-rename", "✎");
    rename.type = "button";
    rename.title = "Rename";
    const del = el("button", "conversation-delete", "✕");
    del.type = "button";
    del.title = "Delete";
    li.appendChild(title);
    li.appendChild(rename);
    li.appendChild(del);
    title.addEventListener("click", () => openConversation(conv.id));
    rename.addEventListener("click", () => renameConversation(conv.id, conv.title));
    del.addEventListener("click", () => deleteConversation(conv.id));
    conversationList.appendChild(li);
  }
  renderHistoryList();
}

function formatRelative(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    const now = new Date();
    const diffMs = now - d;
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return "just now";
    if (diffMins < 60) return diffMins + "m ago";
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return diffHours + "h ago";
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return diffDays + "d ago";
    return d.toLocaleDateString();
  } catch {
    return "";
  }
}

function renderHistoryList(): void {
  histList.textContent = "";
  if (conversations.length === 0) {
    histList.appendChild(el("div", "hist-empty", "No conversations yet"));
    return;
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const groups = { today: [] as Conversation[], yesterday: [] as Conversation[], previous: [] as Conversation[] };

  for (const c of conversations) {
    const d = new Date(c.updated_at || "");
    if (isNaN(d.getTime())) continue;
    if (d >= today) groups.today.push(c);
    else if (d >= yesterday) groups.yesterday.push(c);
    else if (d >= sevenDaysAgo) groups.previous.push(c);
  }

  const groupLabels = { today: "TODAY", yesterday: "YESTERDAY", previous: "PREVIOUS 7 DAYS" };

  for (const groupKey of ["today", "yesterday", "previous"] as const) {
    const group = groups[groupKey];
    if (group.length === 0) continue;

    const groupHeader = document.createElement("div");
    groupHeader.className = "hist-group";
    groupHeader.textContent = groupLabels[groupKey];
    histList.appendChild(groupHeader);

    for (const c of group) {
      const li = el("li", "hist-item");
      const ic = el("div", "hist-ic", "D");
      const info = el("div", "hist-info");
      const title = el("div", "hist-title", c.title || "Untitled");
      const meta = el("div", "hist-meta", formatRelative(c.updated_at || ""));
      const more = el("span", "hist-more", "⋯");
      info.appendChild(title);
      info.appendChild(meta);
      li.appendChild(ic);
      li.appendChild(info);
      li.appendChild(more);
      title.addEventListener("click", () => openConversation(c.id));
      li.addEventListener("click", () => openConversation(c.id));
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = window.prompt("Rename conversation", c.title || "");
        if (next !== null) {
          const t = next.trim().slice(0, 120) || "Untitled";
          const targetConv = conversations.find((c2) => c2.id === c.id);
          if (targetConv) {
            targetConv.title = t;
            if (!cloudMode) saveLocalConversations();
          }
          renderHistoryList();
          if (cloudMode) {
            ddApi.convRename({ id: c.id, title: t }).catch(() => {});
          }
        }
      });
      histList.appendChild(li);
    }
  }
}

const AGENTS: [string, string, string, string, string][] = [
  ["Σ", "Doc Summarizer", "TL;DR any PDF, doc or meeting transcript", "124k uses", "Research"],
  ["</>", "Code Reviewer", "Flags bugs, smells & security issues", "98k uses", "Coding"],
  ["◎", "Web Hunter", "Live web search with cited answers", "201k uses", "Research"],
  ["▦", "Data Analyst", "CSV/Excel analysis with auto charts", "87k uses", "Productivity"],
  ["✎", "Ghost Writer", "Emails, posts & docs in your voice", "156k uses", "Writing"],
  ["≣", "Meeting Notes", "Turns recordings into structured notes", "73k uses", "Productivity"],
  ["◎", "Interview Coach", "Mock interviews with rubric scoring", "41k uses", "Productivity"],
  ["⚖", "Debate Partner", "Steel-mans any side of an argument", "29k uses", "Writing"],
  ["文", "Translator Pro", "Context-aware translation, 60+ languages", "64k uses", "Writing"],
];

function renderAgents(cat: string): void {
  if (!agentGrid) return;
  agentGrid.innerHTML = "";
  const filtered = cat === "All" ? AGENTS : AGENTS.filter((a) => a[4] === cat);
  if (filtered.length === 0) {
    agentGrid.innerHTML = '<div class="placeholder-pane">No agents in this category yet.</div>';
    return;
  }
  for (const [icon, name, desc, uses, category] of filtered) {
    const card = document.createElement("div");
    card.className = "agent-card";
    card.innerHTML = `
      <div class="agent-head"><div class="sugg-ic">${icon}</div><h3>${name}</h3></div>
      <p>${desc}</p>
      <div class="agent-uses">${uses}</div>
      <button class="add-btn" type="button">＋ Add</button>
    `;
    card.querySelector(".add-btn")?.addEventListener("click", () => {
      toast(`${name} added to your chat`);
    });
    agentGrid.appendChild(card);
  }
}

function renderExplore(): void {
  if (!catTabs) return;
  catTabs.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).classList.contains("cat-tab")) return;
    document.querySelectorAll(".cat-tab").forEach((t) => t.classList.remove("active"));
    (e.target as HTMLElement).classList.add("active");
    renderAgents((e.target as HTMLElement).getAttribute("data-cat") || "All");
  });
  renderAgents("All");
}

function persistActiveConv(): void {
  try {
    if (activeConvId) localStorage.setItem(ACTIVE_CONV_KEY, String(activeConvId));
    else localStorage.removeItem(ACTIVE_CONV_KEY);
  } catch {
    // ignore
  }
}

async function openConversation(convId: string): Promise<void> {
  if (convId === activeConvId) return;
  activeConvId = convId;
  go("chat");
  persistActiveConv();
  const conv = conversations.find((c) => c.id === convId);
  currentConv = conv;
  if (modelChip) {
    modelChip.textContent = conv && conv.model ? conv.model : (settings && settings.providers && settings.providers[settings.provider] ? settings.providers[settings.provider].model || "Nvidia" : "Nvidia");
    modelChip.classList.remove("model-updating");
  }
  stepCounter.textContent = "";
  chatItems = [];
  if (cloudMode) {
    try {
      const resp = await ddApi.msgList(convId);
      if (resp && resp.ok && Array.isArray(resp.data) && resp.data.length > 0) {
        chatItems = resp.data;
      }
    } catch {
      chatItems = loadChat(convId);
    }
  } else {
    chatItems = loadChat(convId);
  }
  if (!cloudMode) {
    const conv = conversations.find((c) => c.id === convId);
    if (conv) {
      conv.updated_at = new Date().toISOString();
      saveLocalConversations();
    }
  }
  renderAllChat();
  renderConversations();
  ddApi.taskReset().catch((err) => setStatus(`task reset failed: ${err && err.message ? err.message : String(err)}`));
}

function makeLocalConversation(title: string): Conversation {
  const conv: Conversation = {
    id: "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    title: title || "New conversation",
    model: settings && settings.providers && settings.providers[settings.provider]
      ? settings.providers[settings.provider].model || ""
      : "",
    updated_at: new Date().toISOString(),
  };
  conversations.unshift(conv);
  saveLocalConversations();
  return conv;
}

async function newConversation(): Promise<void> {
  let conv: Conversation;
  if (cloudMode) {
    const resp = await ddApi.convCreate("New conversation");
    if (resp && resp.ok && resp.data) {
      conv = normalizeCloudConv(resp.data);
      conversations.unshift(conv);
    } else {
      conv = makeLocalConversation();
    }
  } else {
    conv = makeLocalConversation();
  }
  await openConversation(conv.id);
}

async function startChat(text: string): Promise<void> {
  text = (text || "").trim();
  if (!text) return;
  if (!activeConvId) {
    await newConversation();
    if (!activeConvId) return;
  }
  
  // If cloud mode and we have documents, search for relevant context
  let enhancedText = text;
  if (cloudMode) {
    try {
      const searchResult = await ddApi.docSearch({ query: text, limit: 3, threshold: 0.6 });
      if (searchResult.ok && searchResult.data && searchResult.data.length > 0) {
        const context = searchResult.data
          .map((r, i) => `[Source ${i + 1}: ${r.chunk.content.slice(0, 200)}...]`)
          .join("\n");
        enhancedText = `${text}\n\nRelevant document context:\n${context}`;
        toast(`Found ${searchResult.data.length} relevant document sections`);
      }
    } catch (err) {
      // Silently ignore search errors
      console.warn("Document search failed:", err);
    }
  }
  
  pushChatItem({ role: "user", text });
  setBusy(true);
  setStatus("running…");
  try {
    await ddApi.taskRun(enhancedText);
  } catch (err) {
    setStatus(`task start failed: ${err && err.message ? err.message : String(err)}`);
    setBusy(false);
  }
}

async function renameConversation(convId: string, currentTitle: string): Promise<void> {
  const next = window.prompt("Rename conversation", currentTitle || "");
  if (next === null) return;
  const title = next.trim().slice(0, 120) || "Untitled";
  const conv = conversations.find((c) => c.id === convId);
  if (conv) {
    conv.title = title;
    if (!cloudMode) saveLocalConversations();
  }
  renderConversations();
  if (cloudMode && !String(convId).startsWith("local-")) {
    ddApi.convRename({ id: convId, title }).catch(() => toast("Failed to sync rename to cloud"));
  }
}

async function deleteConversation(convId: string): Promise<void> {
  const conv = conversations.find((c) => c.id === convId);
  const label = conv && conv.title ? conv.title : "this conversation";
  if (!window.confirm(`Delete ${label}? Messages will be removed.`)) return;
  conversations = conversations.filter((c) => c.id !== convId);
  if (!cloudMode) saveLocalConversations();
  try {
    localStorage.removeItem(CONV_KEY_PREFIX + String(convId));
  } catch {
    toast("Failed to remove local conversation data");
  }
  if (cloudMode && !String(convId).startsWith("local-")) {
    ddApi.convDelete(convId).catch(() => toast("Failed to delete conversation from cloud"));
  }
  if (convId === activeConvId) {
    if (conversations.length > 0) {
      await openConversation(conversations[0].id);
    } else {
      await newConversation();
    }
  } else {
    renderConversations();
  }
}

// Cloud auth
function setCloudStatusUi(status: SupabaseStatus): void {
  if (!cloudStatus) return;
  let text;
  if (!status.configured) {
    text = "Not configured";
  } else if (status.signedIn) {
    text = "Signed in: " + (status.email || "unknown email");
  } else {
    text = "Not signed in" + (status.error ? " (" + status.error + ")" : "");
  }
  cloudStatus.textContent = text;
  cloudStatus.className = "cloud-status " + (status.configured ? (status.signedIn ? "ok" : "") : "");
  if (btnCloudSignOut) btnCloudSignOut.classList.toggle("hidden", !(status.configured && status.signedIn));
}

async function refreshCloudState(): Promise<SupabaseStatus> {
  let status: SupabaseStatus = { configured: false, signedIn: false };
  try {
    const resp = await ddApi.dbStatus();
    if (resp && resp.ok && resp.data) status = resp.data;
  } catch {
    // ignore
  }
  const prevMode = cloudMode;
  cloudMode = !!(status.configured && status.signedIn);
  setCloudStatusUi(status);
  if (cloudMode !== prevMode || cloudMode) {
    await loadConversations();
    renderConversations();
    await loadTasks();
  }
  return status;
}

// Scheduled tasks
let tasks: ScheduledTask[] = [];

async function loadTasks(): Promise<void> {
  if (!cloudMode) {
    tasks = [];
    renderTasks();
    return;
  }
  try {
    const resp = await ddApi.tasksList();
    tasks = resp && resp.ok && Array.isArray(resp.data) ? resp.data : [];
  } catch {
    tasks = [];
  }
  renderTasks();
}

function renderTasks(): void {
  if (!taskListPanel) return;
  taskListPanel.textContent = "";
  if (!cloudMode) {
    taskListPanel.appendChild(el("li", "task-empty", "Sign in to schedule agent goals"));
    return;
  }
  if (tasks.length === 0) {
    taskListPanel.appendChild(el("li", "task-empty", "No scheduled tasks"));
    return;
  }
  for (const t of tasks) {
    const li = el("li", "task-row" + (t.enabled ? "" : " disabled"));
    const main = el("div", "task-main");
    const goal = el("span", "task-goal", t.goal || "");
    const meta = el("span", "task-meta", `every ${t.interval_minutes}m` + (t.last_run_at ? ` · last ${new Date(t.last_run_at).toLocaleString()}` : ""));
    const toggle = el("button", "task-toggle", t.enabled ? "⏸" : "▶");
    toggle.type = "button";
    toggle.title = t.enabled ? "Pause" : "Resume";
    const del = el("button", "task-delete", "✕");
    del.type = "button";
    del.title = "Delete";
    main.appendChild(goal);
    main.appendChild(meta);
    li.appendChild(main);
    li.appendChild(toggle);
    li.appendChild(del);
    toggle.addEventListener("click", async () => {
      const resp = await ddApi.tasksUpdate({ id: t.id, enabled: !t.enabled });
      if (resp && resp.ok) {
        t.enabled = !t.enabled;
        renderTasks();
      }
    });
    del.addEventListener("click", async () => {
      if (!window.confirm("Delete this scheduled task?")) return;
      const resp = await ddApi.tasksDelete(t.id);
      if (resp && resp.ok) {
        tasks = tasks.filter((x) => x.id !== t.id);
        renderTasks();
      }
    });
    taskListPanel.appendChild(li);
  }
}

function sanitizeJsObject(value: unknown): string {
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function appendChatBlock(className: string, text: string): HTMLElement {
  const node = el("div", className, text);
  chatLog.appendChild(node);
  chatLog.scrollTop = chatLog.scrollHeight;
  return node;
}

let streamingAssistantText = "";

function renderMarkdownInto(node: HTMLElement, text: string): void {
  if (!text) {
    node.textContent = "";
    return;
  }
  if (typeof (window as unknown as { marked?: unknown }).marked !== "undefined" && typeof (window as unknown as { DOMPurify?: unknown }).DOMPurify !== "undefined") {
    let html = "";
    try {
      html = (window as unknown as { marked: { parse: (text: string, options: { gfm: boolean; breaks: boolean }) => string } }).marked.parse(text, { gfm: true, breaks: true });
    } catch {
      node.textContent = text;
      return;
    }
    node.innerHTML = (window as unknown as { DOMPurify: { sanitize: (html: string, options: { FORBID_TAGS: string[]; FORBID_ATTR: string[] }) => string } }).DOMPurify.sanitize(html, {
      FORBID_TAGS: ["style", "form", "input", "iframe"],
      FORBID_ATTR: ["onerror", "onclick", "onload"],
    });
    addCopyButtons(node);
  } else {
    node.textContent = text;
  }
}

function addCopyButtons(scope: HTMLElement): void {
  const pres = scope.querySelectorAll("pre");
  for (const pre of pres) {
    if (pre.querySelector(".code-copy-btn")) continue;
    pre.classList.add("code-block");
    const btn = el("button", "code-copy-btn", "Copy");
    btn.type = "button";
    pre.appendChild(btn);
  }
}

chatLog.addEventListener("click", (event) => {
  const btn = (event.target as HTMLElement).closest(".code-copy-btn");
  if (!btn) return;
  const pre = btn.closest("pre");
  const code = pre?.querySelector("code");
  const text = code ? code.textContent : pre ? pre.textContent : "";
  navigator.clipboard
    .writeText(text?.replace(/Copy$/, "") || "")
    .then(() => {
      btn.textContent = "Copied!";
      setTimeout(() => {
        btn.textContent = "Copy";
      }, 1500);
    })
    .catch(() => {
      btn.textContent = "Failed";
      setTimeout(() => {
        btn.textContent = "Copy";
      }, 1500);
    });
});

function ensureStreamingAssistant(): HTMLElement {
  if (streamingAssistantNode) return streamingAssistantNode;
  typingIndicator.classList.add("hidden");
  streamingAssistantNode = appendChatBlock("chat-assistant", "");
  streamingAssistantText = "";
  return streamingAssistantNode;
}

function sealStreamingAssistant(): void {
  if (streamingAssistantNode && streamingAssistantText) {
    renderMarkdownInto(streamingAssistantNode, streamingAssistantText);
    renderMsgActions(streamingAssistantNode);
  }
  streamingAssistantNode = null;
  streamingAssistantText = "";
}

function finishStreamingAssistant(): void {
  sealStreamingAssistant();
  typingIndicator.classList.add("hidden");
}

function renderMsgActions(scope: HTMLElement): void {
  const actions = document.createElement("div");
  actions.className = "msg-actions";
  actions.innerHTML = '<span data-action="copy">⧉ Copy</span><span data-action="regenerate">↻ Regenerate</span><span data-action="like">👍</span><span data-action="dislike">👎</span>';
  scope.appendChild(actions);

  actions.addEventListener("click", (e) => {
    const span = (e.target as HTMLElement).closest("[data-action]");
    if (!span) return;
    const action = span.getAttribute("data-action");
    const text = scope.textContent?.replace(/⧉ Copy↻ Regenerate👍👎/g, "").trim() || "";

    if (action === "copy") {
      navigator.clipboard.writeText(text).then(() => {
        span.textContent = "Copied!";
        setTimeout(() => { span.textContent = "⧉ Copy"; }, 1500);
      });
    } else if (action === "regenerate") {
      const userMsg = [...chatItems].reverse().find((i) => i.role === "user");
      if (userMsg) {
        ddApi.taskRun(userMsg.text).catch((err) => setStatus("regenerate failed: " + (err && err.message ? err.message : String(err))));
      }
    } else if (action === "like" || action === "dislike") {
      toast("Thanks for the feedback");
    }
  });
}

function renderChatItem(item: ChatMessage): void {
  if (item.role === "user") {
    appendChatBlock("chat-user", item.text || "");
    return;
  }
  if (item.role === "assistant") {
    const node = appendChatBlock("chat-assistant", "");
    renderMarkdownInto(node, item.text || "");
    const model = item.model || (currentConv && currentConv.model) || (settings && settings.providers && settings.providers[settings.provider] && settings.providers[settings.provider].model);
    if (model) {
      const badge = document.createElement("span");
      badge.className = "model-badge";
      badge.textContent = model;
      node.appendChild(badge);
    }
    if (item.sources && item.sources.length) {
      const srcWrap = document.createElement("div");
      srcWrap.className = "sources";
      srcWrap.textContent = "Sources";
      for (const s of item.sources) {
        const chip = document.createElement("span");
        chip.className = "src-chip";
        chip.textContent = s.name;
        srcWrap.appendChild(chip);
      }
      node.appendChild(srcWrap);
    }
    renderMsgActions(node);
    return;
  }
  if (item.role === "assistant" && "image" in item) {
    const node = appendChatBlock("chat-assistant", "");
    const img = document.createElement("img");
    img.src = (item as ChatMessage & { image: string }).image;
    img.alt = (item as ChatMessage & { content?: string }).content || "Generated image";
    img.style.maxWidth = "100%";
    img.style.maxHeight = "400px";
    img.style.borderRadius = "8px";
    img.style.border = "1px solid var(--border)";
    node.appendChild(img);
    renderMsgActions(node);
    return;
  }
  if (item.role === "tool") {
    appendChatBlock("chat-tool-call", `→ ${item.name} ${sanitizeJsObject(item.args)}`);
    return;
  }
  if (item.role === "tool") {
    appendChatBlock("chat-tool-result", `← ${item.name}\n${item.content}`);
    return;
  }
}

function renderAllChat(): void {
  chatLog.textContent = "";
  for (const item of chatItems) {
    renderChatItem(item);
  }
  chatLog.scrollTop = chatLog.scrollHeight;
}

function serverStatusPayloadShape(): Map<string, { status: string; raw: unknown }> {
  return mcpState;
}

function extractMcpServerPayload(payload: unknown): unknown[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray((payload as { servers?: unknown[] }).servers)) return (payload as { servers: unknown[] }).servers;
  return [];
}

function extractToolsPayload(payload: unknown): unknown[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray((payload as { tools?: unknown[] }).tools)) return (payload as { tools: unknown[] }).tools;
  if (Array.isArray((payload as { list?: unknown[] }).list)) return (payload as { list: unknown[] }).list;
  return [];
}

function extractNamesPayload(payload: unknown): unknown[] {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray((payload as { names?: unknown[] }).names)) return (payload as { names: unknown[] }).names;
  return [];
}

function renderServers(): void {
  serverList.textContent = "";
  const entries = [...mcpState.entries()];
  if (entries.length === 0) {
    const li = el("li", "server-empty", "No MCP servers configured");
    serverList.appendChild(li);
    return;
  }
  for (const [name, info] of entries) {
    const li = el("li", "server-row");
    const label = el("span", "server-name", name);
    const badge = el("span", `server-status status-${(info.status || "unknown").replace(/[^a-z0-9-]/gi, "")}`, info.status || "unknown");
    const actions = el("span", "server-actions");
    const startBtn = el("button", "server-button", "Start");
    startBtn.addEventListener("click", async () => {
      startBtn.disabled = true;
      try {
        await ddApi.mcpStart(name);
      } catch (err) {
        setStatus(`mcp start failed: ${err && err.message ? err.message : String(err)}`);
      }
      startBtn.disabled = false;
    });
    const stopBtn = el("button", "server-button", "Stop");
    stopBtn.addEventListener("click", async () => {
      stopBtn.disabled = true;
      try {
        await ddApi.mcpStop(name);
      } catch (err) {
        setStatus(`mcp stop failed: ${err && err.message ? err.message : String(err)}`);
      }
      stopBtn.disabled = false;
    });
    actions.appendChild(startBtn);
    actions.appendChild(stopBtn);
    li.appendChild(label);
    li.appendChild(badge);
    li.appendChild(actions);
    serverList.appendChild(li);
  }
}

function renderTools(toolNames: string[]): void {
  toolList.textContent = "";
  if (!toolNames || toolNames.length === 0) {
    toolList.appendChild(el("li", "tool-empty", "No tools available"));
    return;
  }
  for (const name of toolNames) {
    toolList.appendChild(el("li", "tool-row", String(name)));
  }
}

function applyModeUi(): void {
  const godmod = !!(settings && settings.modes && settings.modes.godmod);
  godmodBanner.classList.toggle("hidden", !godmod);
  modeCheckboxes["10x"].checked = !!(settings && settings.modes && settings.modes["10x"]);
  modeCheckboxes.accountable.checked = !!(settings && settings.modes && settings.modes.accountable);
  modeCheckboxes.godmod.checked = godmod;
  if (modelChip) {
    const p = settings && settings.providers && settings.providers[settings.provider];
    modelChip.textContent = (p && p.model) || "Nvidia";
  }
}

function pickEndpoint(el: HTMLElement | null, url: string, model: string): void {
  const epUrl = document.getElementById("ep-url") as HTMLInputElement;
  const epModel = document.getElementById("ep-model") as HTMLSelectElement;
  if (epUrl) epUrl.value = url;
  if (epModel) {
    let found = false;
    for (const o of epModel.options) {
      if (o.value === model || o.text === model) {
        epModel.value = o.value;
        found = true;
        break;
      }
    }
    if (!found) {
      const o = document.createElement("option");
      o.value = model;
      o.text = model;
      epModel.add(o);
      epModel.value = model;
    }
  }
  document.querySelectorAll(".chip").forEach((c) => (c.style.borderColor = ""));
  if (el) el.style.borderColor = "var(--accent)";
  toast("Endpoint filled — hit Connect");
}

async function connectEndpoint(): Promise<void> {
  const epUrl = document.getElementById("ep-url") as HTMLInputElement;
  if (!epUrl || !epUrl.value.trim()) {
    toast("Enter an endpoint URL first");
    return;
  }
  toast("Connecting to " + epUrl.value + " …");
  setTimeout(() => {
    const statusBox = document.getElementById("status-box");
    const tokLeft = document.getElementById("tok-left");
    const chipModel = document.getElementById("chip-model");
    if (statusBox) statusBox.classList.add("show");
    if (tokLeft) tokLeft.textContent = (14000 + Math.floor(Math.random() * 2000)).toLocaleString();
    if (chipModel) chipModel.textContent = "Free · " + (document.getElementById("ep-model") as HTMLSelectElement)?.value || "model";
    toast("Connected — free endpoint live");
  }, 1000);
}

function setModel(name: string): void {
  const chipModel = document.getElementById("chip-model");
  if (chipModel) chipModel.textContent = name;
  toast("Model set to " + name);
}

function providerFields(provider: string): { apiKey: string; model: string; baseUrl: string } {
  const src = settings && settings.providers && settings.providers[provider];
  const out = src || {};
  return {
    apiKey: typeof out.apiKey === "string" ? out.apiKey : "",
    model: typeof out.model === "string" ? out.model : "",
    baseUrl: typeof out.baseUrl === "string" ? out.baseUrl : "",
  };
}

function renderModelOptions(models: string[], selected: string): void {
  const datalist = document.getElementById("model-options");
  if (!datalist) return;
  datalist.innerHTML = "";
  for (const m of models) {
    const opt = document.createElement("option");
    opt.value = m;
    datalist.appendChild(opt);
  }
  if (selected) kAnthroModel.value = selected;
}

async function loadProviderCatalog(): Promise<void> {
  let catalog: ProviderInfo[] = [];
  try {
    catalog = await ddApi.providersCatalog();
  } catch {
    catalog = [];
  }
  PROVIDER_CATALOG = catalog;
  providerSelect.innerHTML = "";
  const defaultProvider = settings && settings.provider ? settings.provider : "nvidia";
  for (const entry of catalog) {
    const opt = document.createElement("option");
    opt.value = entry.id;
    opt.textContent = entry.label;
    if (entry.id === defaultProvider) opt.selected = true;
    providerSelect.appendChild(opt);
  }
  updateProviderHint(defaultProvider);
  const entry = catalog.find((e) => e.id === defaultProvider) || { models: [], defaultModel: "" };
  renderModelOptions(
    entry.models || [],
    providerFields(defaultProvider).model || entry.defaultModel || ""
  );
}

function updateProviderHint(providerId: string): void {
  const hints: Record<string, string> = {
    nvidia: "NVIDIA integrate API — free models (Llama-3.1, Nemotron, GLM, Gemma). Get a key at build.nvidia.com.",
    anthropic: "Anthropic API — Claude models. Get a key at console.anthropic.com.",
    openai: "OpenAI API — GPT models. Get a key at platform.openai.com.",
    openrouter: "OpenRouter — many free models. Get a key at openrouter.ai.",
    groq: "Groq — fast free-tier inference. Get a key at console.groq.com.",
    together: "Together — free-tier models. Get a key at together.ai.",
    ollama: "Ollama — local, free. Runs at http://localhost:11434. No key needed.",
  };
  providerHint.textContent = hints[providerId] || "";
}

function fillSettingsModal(): void {
  const provider = settings && settings.provider ? settings.provider : "nvidia";
  providerSelect.value = provider;
  const cur = providerFields(provider);
  kAnthroApiKey.value = cur.apiKey;
  kAnthroModel.value = cur.model;
  kAnthroBase.value = cur.baseUrl;
  systemPrompt.value = typeof settings.systemPrompt === "string" ? settings.systemPrompt : "";
  let serverJson = "{}";
  try {
    serverJson = JSON.stringify(settings && settings.mcpServers ? settings.mcpServers : {}, null, 2);
  } catch {
    serverJson = "{}";
  }
  mcpJson.value = serverJson;
  mcpJsonError.classList.add("hidden");
  mcpJsonError.textContent = "";
  updateProviderHint(provider);
  const entry = PROVIDER_CATALOG.find((e) => e.id === provider) || { models: [], defaultModel: "" };
  renderModelOptions(
    entry.models || [],
    providerFields(provider).model || entry.defaultModel || ""
  );
  settings.supabase = settings.supabase || { url: "", anonKey: "", sessionStore: {} };
  sbUrl.value = settings.supabase.url || "";
  sbAnonKey.value = settings.supabase.anonKey || "";
  refreshCloudState();
}

function openSettings(): void {
  fillSettingsModal();
  settingsModal.classList.remove("hidden");
}

function closeSettings(): void {
  settingsModal.classList.add("hidden");
}

function saveSettingsFromModal(): void {
  let parsedServers: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(mcpJson.value || "{}");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("mcpServers must be a JSON object");
    }
    for (const [key, value] of Object.entries(parsed)) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        throw new Error(`Server "${key}" must be a JSON object`);
      }
      parsedServers[key] = value;
    }
  } catch (err) {
    mcpJsonError.textContent = err && err.message ? err.message : "Invalid JSON";
    mcpJsonError.classList.remove("hidden");
    return;
  }
  mcpJsonError.classList.add("hidden");

  // Validate before saving
  const validation = validateSettings({
    provider: providerSelect.value,
    providers: settings.providers || {},
    supabase: settings.supabase || { url: "", anonKey: "", sessionStore: {} },
    mcpServers: parsedServers,
  });

  if (!validation.valid) {
    // Show first error
    const firstError = Object.entries(validation.errors)[0];
    if (firstError) {
      setStatus(`Validation error: ${firstError[1]}`);
      toast(`Validation error: ${firstError[1]}`);
    }
    return;
  }

  // Show warnings if any
  for (const [, msg] of Object.entries(validation.warnings)) {
    toast(`Warning: ${msg}`);
  }

  const provider = providerSelect.value;
  settings.provider = provider;
  settings.providers = settings.providers || {};
  settings.providers[provider] = {
    apiKey: kAnthroApiKey.value,
    model: kAnthroModel.value,
    baseUrl: kAnthroBase.value || "",
  };
  settings.systemPrompt = systemPrompt.value;
  settings.supabase = settings.supabase || { url: "", anonKey: "", sessionStore: {} };
  settings.supabase.url = sbUrl.value.trim();
  settings.supabase.anonKey = sbAnonKey.value.trim();
  settings.mcpServers = parsedServers;
  ddApi.settingsSet(settings)
    .then(() => {
      refreshMcpData();
      refreshCloudState();
      if (modelChip) {
        const p = settings && settings.providers && settings.providers[settings.provider];
        modelChip.textContent = (p && p.model) || "Nvidia";
      }
    })
    .catch((err) => setStatus(`settings save failed: ${err && err.message ? err.message : String(err)}`));
  closeSettings();
}

function renderAuditRows(rows: string[]): void {
  auditLog.textContent = "";
  if (rows.length === 0) {
    auditLog.textContent = "(empty)";
    return;
  }
  for (const row of rows) {
    const div = el("div", "audit-row");
    div.textContent = row;
    auditLog.appendChild(div);
  }
}

function openAudit(): void {
  auditModal.classList.remove("hidden");
  auditLog.textContent = "Loading…";
  if (cloudMode) {
    ddApi.auditCloudRead(200)
      .then((resp) => {
        if (!(resp && resp.ok)) {
          auditLog.textContent = "cloud audit failed: " + ((resp && (resp as { error?: string }).error) || "unknown");
          return;
        }
        const rows = (resp.data || []).map((r) => {
          const ts = r.ts ? `[${r.ts}] ` : "";
          let detail = "";
          try {
            detail = r.details && Object.keys(r.details).length > 0 ? " " + sanitizeJsObject(r.details) : "";
          } catch {
            // ignore
          }
          return ts + r.event + detail;
        });
        renderAuditRows(rows);
      })
      .catch((err) => {
        auditLog.textContent = `failed: ${err && err.message ? err.message : String(err)}`;
      });
    return;
  }
  ddApi.auditRead(200)
    .then((payload) => {
      const names = extractNamesPayload(payload);
      const lines = names.length > 0 ? names : [];
      const rows: string[] = [];
      for (const line of lines) {
        let summary = "";
        try {
          const parsed = JSON.parse(String(line));
          const tsPart = parsed && parsed.ts !== undefined ? `[${parsed.ts}] ` : "";
          summary = tsPart + (parsed && parsed.summary !== undefined ? String(parsed.summary) : sanitizeJsObject(parsed));
        } catch {
          summary = String(line);
        }
        rows.push(summary);
      }
      renderAuditRows(rows);
    })
    .catch((err) => {
      auditLog.textContent = `failed: ${err && err.message ? err.message : String(err)}`;
    });
}

function closeAudit(): void {
  auditModal.classList.add("hidden");
}

async function refreshMcpData(): Promise<void> {
  try {
    const statusPayload = await ddApi.mcpStatus();
    const servers = extractMcpServerPayload(statusPayload);
    const next = new Map<string, { status: string; raw: unknown }>();
    for (const item of servers) {
      const rawName = item && typeof item === "object" && "name" in item ? (item as { name: unknown }).name : item;
      const name = String(rawName);
      const rawStatus = item && typeof item === "object" && "status" in item ? (item as { status: unknown }).status : "unknown";
      next.set(name, { status: String(rawStatus), raw: item });
    }
    mcpState = next;
    renderServers();
  } catch (err) {
    setStatus(`mcp status failed: ${err && err.message ? err.message : String(err)}`);
  }
  try {
    const toolsPayload = await ddApi.toolsList();
    const tools = extractToolsPayload(toolsPayload);
    const names = tools
      .map((t) => {
        if (t === null || typeof t !== "object") return String(t);
        return typeof (t as { name?: unknown }).name === "string" && (t as { name: string }).name ? (t as { name: string }).name : sanitizeJsObject(t);
      })
      .map((n) => (n.length > 80 ? `${n.slice(0, 77)}…` : n));
    renderTools(names);
  } catch {
    renderTools([]);
  }
}

// Event handlers
if (taskForm) {
  taskForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = taskInput.value.trim();
    if (!text || busy) return;
    pushChatItem({ role: "user", text });
    taskInput.value = "";
    setBusy(true);
    setStatus("running…");
    stepCounter.textContent = "";
    ddApi.taskRun(text).catch((err) => setStatus(`task start failed: ${err && err.message ? err.message : String(err)}`));
  });
}

if (btnNewChat) {
  btnNewChat.addEventListener("click", () => {
    newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
  });
}

if (btnNewConversation) {
  btnNewConversation.addEventListener("click", () => {
    newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
  });
}

if (btnHistory) {
  btnHistory.addEventListener("click", () => {
    renderHistoryList();
    go("history");
  });
}

// Conversation search handler
let searchDebounceTimer: ReturnType<typeof setTimeout>;
if (histSearchInput) {
  histSearchInput.addEventListener("input", () => {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      performConversationSearch(histSearchInput.value);
    }, 150);
  });
  
  histSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      histSearchInput.value = "";
      performConversationSearch("");
    }
  });
}

async function performConversationSearch(query: string): Promise<void> {
  const trimmedQuery = query.trim().toLowerCase();
  
  if (!trimmedQuery) {
    // Show all conversations
    renderHistoryList();
    return;
  }
  
  if (cloudMode) {
    // Cloud search via API
    try {
      const result = await ddApi.convSearch({ query: trimmedQuery, limit: 20 });
      if (result.ok && result.data) {
        renderSearchResults(result.data);
      }
    } catch (err) {
      console.warn("Cloud conversation search failed:", err);
      // Fall back to local search
      localConversationSearch(trimmedQuery);
    }
  } else {
    // Local search
    localConversationSearch(trimmedQuery);
  }
}

function localConversationSearch(query: string): void {
  // Use Fuse.js for fuzzy search
  const fuse = new Fuse(conversations, {
    keys: ["title"],
    threshold: 0.4,
    includeScore: true,
    includeMatches: true,
  });
  
  const fuseResults = fuse.search(query);
  const filtered = fuseResults.map(r => r.item);
  renderFilteredConversations(filtered, query);
}

function renderFilteredConversations(filtered: Conversation[], query: string): void {
  histList.textContent = "";
  if (filtered.length === 0) {
    histList.appendChild(el("div", "hist-empty", `No conversations matching "${query}"`));
    return;
  }
  
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  
  const groups = { today: [] as Conversation[], yesterday: [] as Conversation[], previous: [] as Conversation[] };
  
  for (const c of filtered) {
    const d = new Date(c.updated_at || "");
    if (isNaN(d.getTime())) continue;
    if (d >= today) groups.today.push(c);
    else if (d >= yesterday) groups.yesterday.push(c);
    else if (d >= sevenDaysAgo) groups.previous.push(c);
  }
  
  const groupLabels = { today: "TODAY", yesterday: "YESTERDAY", previous: "PREVIOUS 7 DAYS" };
  
  for (const groupKey of ["today", "yesterday", "previous"] as const) {
    const group = groups[groupKey];
    if (group.length === 0) continue;
    
    const groupHeader = document.createElement("div");
    groupHeader.className = "hist-group";
    groupHeader.textContent = groupLabels[groupKey];
    histList.appendChild(groupHeader);
    
    for (const c of group) {
      const li = el("li", "hist-item");
      const ic = el("div", "hist-ic", "D");
      const info = el("div", "hist-info");
      const title = el("div", "hist-title", highlightMatch(c.title || "Untitled", query));
      const meta = el("div", "hist-meta", formatRelative(c.updated_at || ""));
      const more = el("span", "hist-more", "⋯");
      info.appendChild(title);
      info.appendChild(meta);
      li.appendChild(ic);
      li.appendChild(info);
      li.appendChild(more);
      title.addEventListener("click", () => openConversation(c.id));
      li.addEventListener("click", () => openConversation(c.id));
      more.addEventListener("click", (e) => {
        e.stopPropagation();
        const next = window.prompt("Rename conversation", c.title || "");
        if (next !== null) {
          const t = next.trim().slice(0, 120) || "Untitled";
          const targetConv = conversations.find((c2) => c2.id === c.id);
          if (targetConv) {
            targetConv.title = t;
            if (!cloudMode) saveLocalConversations();
          }
          renderHistoryList();
          if (cloudMode) {
            ddApi.convRename({ id: c.id, title: t }).catch(() => {});
          }
        }
      });
      histList.appendChild(li);
    }
  }
}

function highlightMatch(text: string, query: string): HTMLElement {
  const span = document.createElement("span");
  const queryLower = query.toLowerCase();
  const textLower = text.toLowerCase();
  let lastIndex = 0;
  
  while (true) {
    const index = textLower.indexOf(queryLower, lastIndex);
    if (index === -1) break;
    
    // Add text before match
    if (index > lastIndex) {
      span.appendChild(document.createTextNode(text.slice(lastIndex, index)));
    }
    
    // Add highlighted match
    const match = document.createElement("mark");
    match.textContent = text.slice(index, index + query.length);
    span.appendChild(match);
    
    lastIndex = index + query.length;
  }
  
  // Add remaining text
  if (lastIndex < text.length) {
    span.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  
  return span;
}

function renderSearchResults(results: import("@shared/types").ConversationSearchResult[]): void {
  histList.textContent = "";
  if (results.length === 0) {
    histList.appendChild(el("div", "hist-empty", "No matching conversations found"));
    return;
  }
  
  for (const result of results) {
    const c = result.conversation;
    const li = el("li", "hist-item");
    const ic = el("div", "hist-ic", "D");
    const info = el("div", "hist-info");
    const title = el("div", "hist-title", c.title || "Untitled");
    const meta = el("div", "hist-meta", formatRelative(c.updated_at || ""));
    const scoreBadge = el("span", "hist-score", `${Math.round(result.score)}`);
    scoreBadge.style.marginLeft = "8px";
    scoreBadge.style.fontSize = "10px";
    scoreBadge.style.color = "var(--accent)";
    
    // Show match snippets
    const snippets = document.createElement("div");
    snippets.className = "hist-snippets";
    snippets.style.fontSize = "11px";
    snippets.style.color = "var(--text-dim)";
    snippets.style.marginTop = "4px";
    
    for (const match of result.matches.slice(0, 3)) {
      const snippetDiv = document.createElement("div");
      snippetDiv.textContent = match.snippet;
      snippetDiv.style.padding = "2px 0";
      snippetDiv.style.borderBottom = "1px solid var(--border)";
      snippets.appendChild(snippetDiv);
    }
    
    info.appendChild(title);
    info.appendChild(meta);
    li.appendChild(ic);
    li.appendChild(info);
    li.appendChild(scoreBadge);
    li.appendChild(snippets);
    
    title.addEventListener("click", () => openConversation(c.id));
    li.addEventListener("click", () => openConversation(c.id));
    
    histList.appendChild(li);
  }
}

if (btnHistoryNew) {
  btnHistoryNew.addEventListener("click", () => {
    newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
  });
}

const btnHome = document.getElementById("btn-home");
if (btnHome) {
  btnHome.addEventListener("click", () => go("home"));
}

const btnExplore = document.getElementById("btn-explore");
if (btnExplore) {
  btnExplore.addEventListener("click", () => {
    renderExplore();
    go("explore");
  });
}

if (btnHome) {
  btnHome.addEventListener("click", () => go("home"));
}

if (btnTheme) {
  btnTheme.addEventListener("click", () => {
    document.body.classList.toggle("theme-light");
    const isLight = document.body.classList.contains("theme-light");
    localStorage.setItem("devils-theme", isLight ? "light" : "dark");
    toast(isLight ? "Light theme" : "Dark theme");
  });
}

if (sidebarToggle) {
  sidebarToggle.addEventListener("click", () => {
    document.body.classList.toggle("sidebar-collapsed");
  });
}

if (btnNewChatSidebar) {
  btnNewChatSidebar.addEventListener("click", () => {
    newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
  });
}

if (chatInput) {
  chatInput.addEventListener("input", () => {
    const hasText = chatInput.value.trim().length > 0;
    (btnRun as HTMLElement).style.display = hasText ? "block" : "none";
  });
}

if (chatSend) {
  chatSend.addEventListener("click", () => {
    const text = chatInput.value.trim();
    if (!text) return;
    pushChatItem({ role: "user", text });
    chatInput.value = "";
    (btnRun as HTMLElement).style.display = "none";
    setBusy(true);
    setStatus("running…");
    stepCounter.textContent = "";
    ddApi.taskRun(text).catch((err) => setStatus(`task start failed: ${err && err.message ? err.message : String(err)}`));
  });
}

if (chatInput) {
  chatInput.addEventListener("keypress", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      chatSend.click();
    }
  });
}

if (chatAttach) {
  chatAttach.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.onchange = (ev) => {
      const file = (ev.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev2) => {
        const dataUrl = ev2.target?.result as string;
        const text = chatInput.value.trim();
        const prompt = text || "A beautiful image";
        pushChatItem({ role: "user", text, image: dataUrl });
        chatInput.value = "";
        setBusy(true);
        setStatus("generating image…");
        ddApi.imageGenerate({
          provider: settings?.providers?.[settings.provider]?.model ? settings.provider : "nvidia",
          model: settings?.providers?.[settings.provider]?.model || "stabilityai/sdxl-1",
          prompt
        }).then((result) => {
          setBusy(false);
          if (result.ok && result.data && result.data.length > 0) {
            pushChatItem({ role: "assistant", text: prompt, image: result.data[0].data } as ChatMessage & { image: string });
          } else {
            setStatus("Image generation failed: " + (result.error || "unknown error"));
          }
        }).catch((err) => {
          setStatus("Image generation failed: " + (err && err.message ? err.message : String(err)));
        });
      };
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

if (homeInput) {
  homeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") startChat(homeInput.value);
  });
}

if (homeSend) {
  homeSend.addEventListener("click", () => {
    startChat(homeInput.value);
  });
}

if (homeAttach) {
  homeAttach.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".txt,.md,.csv,.pdf,.json,.docx";
    input.onchange = (ev) => {
      const file = (ev.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev2) => {
        const content = ev2.target?.result || "";
        const name = file.name || "untitled";
        pendingFile = { name, content };
        if (homeAttach) homeAttach.textContent = "📎 " + name;
        toast(`Attached ${name}`);
      };
      reader.readAsText(file);
    };
    input.click();
  });
}

// Document upload for chat (supports PDF, DOCX, CSV, MD, TXT, JSON)
if (chatAttach) {
  chatAttach.addEventListener("click", () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".txt,.md,.csv,.pdf,.json,.docx";
    input.onchange = async (ev) => {
      const file = (ev.target as HTMLInputElement).files?.[0];
      if (!file) return;
      
      // Check if cloud mode is enabled
      if (!cloudMode) {
        toast("Cloud sync required for document upload. Please sign in.");
        return;
      }
      
      pendingDocument = { name: file.name, mimeType: file.type, filePath: "" };
      
      // Create a temporary file path for processing
      // In a real app, we'd save to a temp directory
      const tempPath = await saveTempFile(file);
      pendingDocument.filePath = tempPath;
      
      if (chatAttach) chatAttach.textContent = "📄 " + file.name;
      toast(`Uploading ${file.name}...`);
      
      try {
        const result = await ddApi.docUpload({ filePath: tempPath, mimeType: file.type });
        if (result.ok && result.data) {
          toast(`Document "${file.name}" uploaded and processed`);
          if (chatAttach) chatAttach.textContent = "＋";
          pendingDocument = null;
        } else {
          toast("Upload failed: " + (result.error || "unknown error"));
          if (chatAttach) chatAttach.textContent = "＋";
        }
      } catch (err) {
        toast("Upload failed: " + (err && err.message ? err.message : String(err)));
        if (chatAttach) chatAttach.textContent = "＋";
      }
    };
    input.click();
  });
}

async function saveTempFile(file: File): Promise<string> {
  // In a real Electron app, we'd use the file system API
  // For now, we'll use a blob URL and pass it to the main process
  // The main process would handle the actual file saving
  return URL.createObjectURL(file);
}

if (catTabs) {
  catTabs.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).classList.contains("cat-tab")) return;
    document.querySelectorAll(".cat-tab").forEach((t) => t.classList.remove("active"));
    (e.target as HTMLElement).classList.add("active");
    renderAgents((e.target as HTMLElement).getAttribute("data-cat") || "All");
  });
}

const btnUpgrade = document.getElementById("btn-upgrade");
if (btnUpgrade) {
  btnUpgrade.addEventListener("click", () => upgradeToPro());
}

const cmdInputEl = document.getElementById("cmd-input");
if (cmdInputEl) {
  cmdInputEl.addEventListener("input", () => filterCmdList());
}

document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    const cmdMenu = document.getElementById("cmd-menu");
    if (cmdMenu && !cmdMenu.classList.contains("hidden")) {
      closeCmdMenu();
    } else {
      openCmdMenu();
    }
  }
});

document.addEventListener("click", (e) => {
  const cmdMenu = document.getElementById("cmd-menu");
  if (cmdMenu && !cmdMenu.classList.contains("hidden") && !cmdMenu.contains(e.target as Node)) {
    closeCmdMenu();
  }
});

function escapeHtml(text: string): string {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// Settings model pane tab switching
document.querySelectorAll(".mtab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".mtab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    document.querySelectorAll("#pane-model > .tab-pane").forEach(p => p.classList.remove("active"));
    const paneId = tab.getAttribute("data-tab");
    const pane = document.getElementById(paneId || "");
    if (pane) pane.classList.add("active");
  });
});

if (taskAddBtn) {
  taskAddBtn.addEventListener("click", async () => {
    const goal = (taskGoalInput.value || "").trim();
    if (!goal) {
      setStatus("scheduled task needs a goal");
      return;
    }
    const intervalMinutes = parseInt(taskIntervalSelect.value, 10) || 60;
    const resp = await ddApi.tasksCreate({ goal, intervalMinutes });
    if (resp && resp.ok) {
      taskGoalInput.value = "";
      await loadTasks();
      setStatus("scheduled task added");
    } else {
      setStatus("task add failed: " + ((resp && (resp as { error?: string }).error) || "unknown error"));
    }
  });
}

if (btnSendCode) {
  btnSendCode.addEventListener("click", async () => {
    const email = (sbEmail.value || "").trim();
    if (!email || email.indexOf("@") < 1) {
      if (cloudStatus) {
        cloudStatus.textContent = "Enter a valid email first";
        cloudStatus.className = "cloud-status";
      }
      return;
    }
    btnSendCode.disabled = true;
    if (cloudStatus) cloudStatus.textContent = "Sending code…";
    const resp = await ddApi.authRequestOtp(email);
    btnSendCode.disabled = false;
    if (resp && resp.ok) {
      if (cloudStatus) {
        cloudStatus.textContent = "Code sent — check your email";
        cloudStatus.className = "cloud-status ok";
      }
    } else {
      if (cloudStatus) {
        cloudStatus.textContent = "Send failed: " + ((resp && (resp as { error?: string }).error) || "unknown error");
        cloudStatus.className = "cloud-status fail";
      }
    }
  });
}

if (btnVerifyCode) {
  btnVerifyCode.addEventListener("click", async () => {
    const email = (sbEmail.value || "").trim();
    const code = (sbCode.value || "").trim();
    if (!email || !code) {
      if (cloudStatus) {
        cloudStatus.textContent = "Email + 6-digit code required";
        cloudStatus.className = "cloud-status fail";
      }
      return;
    }
    btnVerifyCode.disabled = true;
    if (cloudStatus) cloudStatus.textContent = "Verifying…";
    const resp = await ddApi.authVerifyOtp({ email, code });
    btnVerifyCode.disabled = false;
    if (resp && resp.ok && resp.data && resp.data.signedIn) {
      sbCode.value = "";
      await refreshCloudState();
      setStatus("cloud sync enabled");
    } else {
      if (cloudStatus) {
        cloudStatus.textContent = "Verify failed: " + ((resp && (resp as { error?: string }).error) || ((resp && resp.data && !resp.data.signedIn && "invalid code") || "unknown error"));
        cloudStatus.className = "cloud-status fail";
      }
    }
  });
}

if (btnCloudSignOut) {
  btnCloudSignOut.addEventListener("click", async () => {
    await ddApi.authSignOut();
    await refreshCloudState();
    setStatus("cloud sync disabled");
  });
}

for (const key of Object.keys(modeCheckboxes)) {
  const checkbox = modeCheckboxes[key as keyof typeof modeCheckboxes];
  if (checkbox) {
    checkbox.addEventListener("change", () => {
      if (!settings) return;
      settings.modes = settings.modes || {};
      settings.modes[key as keyof typeof settings.modes] = checkbox.checked;
      applyModeUi();
      ddApi.settingsSet(settings).catch((err) => setStatus(`settings save failed: ${err && err.message ? err.message : String(err)}`));
    });
  }
}

if (providerSelect) {
  providerSelect.addEventListener("change", () => {
    const provider = providerSelect.value;
    updateProviderHint(provider);
    const entry = PROVIDER_CATALOG.find((e) => e.id === provider) || { models: [], defaultModel: "" };
    if (settings) {
      settings.provider = provider;
      settings.providers = settings.providers || {};
      if (!settings.providers[provider]) {
        settings.providers[provider] = { apiKey: "", model: "", baseUrl: "" };
      }
      kAnthroApiKey.value = (settings.providers[provider] && settings.providers[provider].apiKey) || "";
      kAnthroBase.value = (settings.providers[provider] && settings.providers[provider].baseUrl) || "";
      const savedModel = (settings.providers[provider] && settings.providers[provider].model) || "";
      renderModelOptions(entry.models || [], savedModel || entry.defaultModel || "");
    } else {
      renderModelOptions(entry.models || [], entry.defaultModel || "");
    }
    const testResult = document.getElementById("provider-test-result");
    if (testResult) { testResult.textContent = ""; testResult.className = "provider-test-result"; }
  });
}



// Helper functions for inline field errors
const btnTestProvider = document.getElementById("btn-test-provider");
if (btnTestProvider) {
  btnTestProvider.addEventListener("click", async () => {
    const testResult = document.getElementById("provider-test-result");
    btnTestProvider.disabled = true;
    if (testResult) { testResult.textContent = "Testing…"; testResult.className = "provider-test-result testing"; }
    try {
      const result = await ddApi.providersTest({
        provider: providerSelect.value,
        apiKey: kAnthroApiKey.value,
        baseUrl: kAnthroBase.value,
        model: kAnthroModel.value,
      });
      if (testResult) {
        testResult.textContent = result && result.ok ? "OK — " + (result.detail || "connected") : "FAILED — " + ((result && result.detail) || "unknown error");
        testResult.className = "provider-test-result " + (result && result.ok ? "ok" : "fail");
      }
    } catch (err) {
      if (testResult) {
        testResult.textContent = "FAILED — " + (err && err.message ? err.message : String(err));
        testResult.className = "provider-test-result fail";
      }
    }
    btnTestProvider.disabled = false;
  });
}

const defaultToggle = document.getElementById("default-toggle");
if (defaultToggle) {
  defaultToggle.addEventListener("click", () => {
    defaultToggle.classList.toggle("off");
    toast(defaultToggle.classList.contains("off") ? "Default endpoint disabled" : "Default endpoint enabled");
  });
}

const epModel = document.getElementById("ep-model");
if (epModel) {
  epModel.addEventListener("change", () => {
    setModel((epModel as HTMLSelectElement).value);
  });
}

if (mcpStartAll) {
  mcpStartAll.addEventListener("click", async () => {
    try {
      await ddApi.mcpStartAll();
    } catch (err) {
      setStatus(`mcp start-all failed: ${err && err.message ? err.message : String(err)}`);
    }
  });
}

if (mcpRefresh) {
  mcpRefresh.addEventListener("click", () => refreshMcpData());
}

if (btnSettings) btnSettings.addEventListener("click", openSettings);
if (settingsCancel) settingsCancel.addEventListener("click", closeSettings);
if (settingsSave) settingsSave.addEventListener("click", saveSettingsFromModal);

if (btnAudit) btnAudit.addEventListener("click", openAudit);
if (auditClose) auditClose.addEventListener("click", closeAudit);

ddApi.onEvent((event: DDApiEvent) => {
  if (!event || typeof event !== "object") return;
  const type = event.type as string;
  if (type === "step") {
    stepCounter.textContent = stepText(event as { step?: number; limit?: number });
  } else if (type === "status") {
    setStatus(typeof event.message === "string" && event.message ? event.message : "working…");
  } else if (type === "assistant_text") {
    const text = typeof event.text === "string" ? event.text : sanitizeJsObject(event.text);
    if (!text) return;
    const node = ensureStreamingAssistant();
    streamingAssistantText += text;
    node.textContent = streamingAssistantText;
    chatLog.scrollTop = chatLog.scrollHeight;
  } else if (type === "tool_call") {
    sealStreamingAssistant();
    pushChatItem({ role: "tool", name: String(event.name || "?"), args: sanitizeJsObject(event.args), toolId: "", content: "" });
  } else if (type === "tool_result") {
    pushChatItem({ role: "tool", name: String(event.name || "?"), content: typeof event.content === "string" ? event.content : sanitizeJsObject(event.content), toolId: "", args: {} });
  } else if (type === "error") {
    finishStreamingAssistant();
    pushChatItem({ role: "assistant", text: typeof event.message === "string" && event.message ? event.message : "unknown error" });
  } else if (type === "done") {
    finishStreamingAssistant();
    setBusy(false);
    setStatus(`done (${event.steps} steps)`);
  } else if (type === "mcp") {
    const name = String(event.name || "?");
    const entry = mcpState.get(name);
    if (entry) {
      entry.status = String(event.status || "unknown");
    } else {
      mcpState.set(name, { status: String(event.status || "unknown"), raw: null });
    }
    renderServers();
  } else if (type === "audit") {
    setStatus(`audit logged`);
  }
});

// Upgrade to Pro
function upgradeToPro(): void {
  const m = document.getElementById("upgrade-modal");
  if (m) m.classList.remove("hidden");
  settings.plan = settings.plan || "free";
  settings.plan = "pro";
  ddApi.settingsSet(settings)
    .then(() => toast("Pro plan activated (demo)"))
    .catch(() => toast("Failed to save Pro plan setting"));
}

// Command menu (⌘K)
const cmdMenu = document.getElementById("cmd-menu");
const cmdInput = document.getElementById("cmd-input");
const cmdList = document.getElementById("cmd-list");

const CMD_COMMANDS = [
  { id: "new-chat", title: "New conversation", sub: "Start a fresh conversation", icon: "✦", run: () => { newConversation(); go("chat"); closeCmdMenu(); } },
  { id: "home", title: "Home", sub: "Go to home screen", icon: "🏠", run: () => { go("home"); closeCmdMenu(); } },
  { id: "history", title: "History", sub: "View past conversations", icon: "🕒", run: () => { go("history"); closeCmdMenu(); } },
  { id: "explore", title: "Explore", sub: "Browse agents & tools", icon: "🔍", run: () => { go("explore"); closeCmdMenu(); } },
  { id: "settings", title: "Settings", sub: "Open settings panel", icon: "⚙", run: () => { openSettings(); closeCmdMenu(); } },
  { id: "audit", title: "Audit log", sub: "View audit events", icon: "📋", run: () => { openAudit(); closeCmdMenu(); } },
  { id: "upgrade", title: "Upgrade to Pro", sub: "Upgrade your plan", icon: "⤴", run: () => { upgradeToPro(); closeCmdMenu(); } },
];

function openCmdMenu(): void {
  if (!cmdMenu) return;
  if (cmdInput) cmdInput.value = "";
  if (cmdList) cmdList.innerHTML = "";
  renderCmdList(CMD_COMMANDS);
  cmdMenu.classList.remove("hidden");
  cmdInput?.focus();
}

function closeCmdMenu(): void {
  if (cmdMenu) cmdMenu.classList.add("hidden");
}

function renderCmdList(items: typeof CMD_COMMANDS): void {
  if (!cmdList) return;
  cmdList.innerHTML = "";
  for (const c of items) {
    const div = document.createElement("div");
    div.className = "cmd-item";
    div.innerHTML = `
      <div class="cmd-icon">${c.icon}</div>
      <div class="cmd-title">${c.title}</div>
      <div class="cmd-sub">${c.sub}</div>
    `;
    div.addEventListener("click", () => c.run());
    cmdList.appendChild(div);
  }
}

function filterCmdList(): void {
  if (!cmdInput || !cmdList) return;
  const q = cmdInput.value.toLowerCase();
  const filtered = CMD_COMMANDS.filter(c =>
    c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q)
  );
  renderCmdList(filtered);
}

// Share dialog
function shareDialog(): void {
  const m = document.getElementById("share-modal");
  if (m) m.classList.remove("hidden");
}

// More options
function moreOptions(): void {
  toast("More options coming soon");
}

// Knowledge UI rendering
function renderKnowledge(): void {
  const kl = document.getElementById("knowledge-list");
  if (!kl) return;
  kl.textContent = "";
  const items = [
    { title: "Q3 Growth Report", type: "pdf", desc: "Q3 sales and revenue analysis" },
    { title: "API Documentation", type: "doc", desc: "Internal API reference guide" },
    { title: "Meeting Notes - Planning", type: "docx", desc: "Weekly planning session notes" }
  ];
  if (items.length === 0) {
    kl.appendChild(el("div", "knowledge-empty", "No knowledge documents yet"));
    return;
  }
  for (const item of items) {
    const li = el("div", "knowledge-item");
    const icon = el("div", "doc-icon");
    icon.textContent = item.type === "pdf" ? "📄" : item.type === "docx" ? "📘" : "📝";
    const title = el("div", "doc-title", item.title);
    const desc = el("div", "doc-desc", item.desc);
    const actions = el("div", "doc-actions");
    const viewBtn = el("button", "doc-btn", "View");
    const delBtn = el("button", "doc-btn", "✕");
    delBtn.style.color = 'var(--text-dim)';
    delBtn.style.fontSize = "16px";
    delBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      li.remove();
    });
    actions.appendChild(viewBtn);
    actions.appendChild(delBtn);
    li.appendChild(icon);
    li.appendChild(title);
    li.appendChild(desc);
    li.appendChild(actions);
    kl.appendChild(li);
  }
}

// Connectors UI
function renderConnectors(): void {
  if (!connectorsList) return;
  connectorsList.textContent = "";
  const servers = settings && settings.mcpServers ? settings.mcpServers : {};
  if (Object.keys(servers).length === 0) {
    connectorsList.appendChild(el("div", "connector-empty", "No connectors configured"));
    return;
  }
  for (const [name, spec] of Object.entries(servers)) {
    const li = document.createElement("div");
    li.className = "connector-row";
    li.innerHTML = `
      <div class="connector-name">${escapeHtml(name)}</div>
      <div class="connector-command">${escapeHtml(typeof spec === "string" ? spec : ((spec as { command?: string }).command || ""))} ${Array.isArray((spec as { args?: string[] }).args) ? (spec as { args: string[] }).args.join(" ") : ""}</div>
      <button class="connector-test" type="button" title="Test connection">🔍 Test</button>
      <button class="connector-remove" type="button" title="Remove">✕</button>
    `;
    li.querySelector(".connector-test")?.addEventListener("click", async () => {
      const testBtn = li.querySelector(".connector-test") as HTMLButtonElement;
      testBtn.disabled = true;
      testBtn.textContent = "⏳ Testing...";
      try {
        // Get the server config
        const serverConfig = settings.mcpServers?.[name];
        if (!serverConfig || typeof serverConfig !== "object" || !serverConfig.command) {
          throw new Error("Invalid server config");
        }
        
        // Test via main process
        const result = await ddApi.mcpStart(name);
        if (result.ok) {
          toast(`✅ ${name}: Connected successfully`);
          // Stop the server after test
          await ddApi.mcpStop(name);
        } else {
          toast(`❌ ${name}: ${result.error || "Connection failed"}`);
        }
      } catch (err) {
        toast(`❌ ${name}: ${err && err.message ? err.message : String(err)}`);
      } finally {
        testBtn.disabled = false;
        testBtn.textContent = "🔍 Test";
      }
    });
    li.querySelector(".connector-remove")?.addEventListener("click", () => {
      if (settings && settings.mcpServers) {
        delete settings.mcpServers[name];
        ddApi.settingsSet(settings).then(() => {
          renderConnectors();
          renderServers();
        });
      }
    });
    connectorsList.appendChild(li);
  }
}

if (btnConnectorAdd) {
  btnConnectorAdd.addEventListener("click", async () => {
    const name = connectorName.value.trim();
    const command = connectorCommand.value.trim();
    const args = (connectorArgs.value.trim() || "").split(/\s+/).filter(Boolean);
    if (!name || !command) {
      toast("Name and command required");
      return;
    }
    settings.mcpServers = settings.mcpServers || {};
    (settings.mcpServers as Record<string, { command: string; args: string[] }>)[name] = { command, args };
    await ddApi.settingsSet(settings);
    connectorName.value = "";
    connectorCommand.value = "";
    connectorArgs.value = "";
    renderConnectors();
    renderServers();
    toast(`Connector "${name}" added`);
  });
}

// Share dialog copy buttons
document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  if (target.classList.contains("share-btn")) {
    const shareOption = target.closest(".share-option");
    if (!shareOption) return;
    const shareTitle = shareOption.querySelector(".share-title")?.textContent || "";
    const shareSub = shareOption.querySelector(".share-sub")?.textContent || "";
    if (shareTitle.toLowerCase().includes("copy link")) {
      navigator.clipboard.writeText(window.location.href).then(() => {
        target.textContent = "Copied!";
        setTimeout(() => target.textContent = "Copy", 1500);
      });
    } else if (shareTitle.toLowerCase().includes("markdown")) {
      const chatText = Array.from(chatLog.querySelectorAll(".chat-user, .chat-assistant"))
        .map(n => n.textContent)
        .join("\n\n");
      navigator.clipboard.writeText(chatText).then(() => {
        target.textContent = "Copied!";
        setTimeout(() => target.textContent = "Copy", 1500);
      });
    }
  }
});

// Theme toggle init
const savedTheme = localStorage.getItem("devils-theme");
if (savedTheme === "light") {
  document.body.classList.add("theme-light");
  if (btnTheme) btnTheme.classList.add("light");
}

// Connectors render on settings open
const origOpenSettings = openSettings;
const openSettingsWrapper = function() {
  origOpenSettings();
  renderConnectors();
};
// Replace the global openSettings
(window as unknown as { openSettings: () => void }).openSettings = openSettingsWrapper;

// Initialize
async function init(): Promise<void> {
  try {
    settings = await ddApi.settingsGet();
  } catch (err) {
    settings = { modes: {}, provider: "nvidia", mcpServers: {}, providers: {}, systemPrompt: "", supabase: { url: "", anonKey: "", sessionStore: {} } } as AppConfig;
    setStatus(`settings load failed: ${err && err.message ? err.message : String(err)}`);
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    settings = { modes: {}, provider: "nvidia", mcpServers: {}, providers: {}, systemPrompt: "", supabase: { url: "", anonKey: "", sessionStore: {} } } as AppConfig;
  }
  if (!settings.modes || typeof settings.modes !== "object") settings.modes = {};
  if (typeof settings.provider !== "string") settings.provider = "nvidia";
  settings.providers = settings.providers || {};
  settings.mcpServers = settings.mcpServers || {};
  settings.supabase = settings.supabase || { url: "", anonKey: "", sessionStore: {} };
  await loadProviderCatalog();
  applyModeUi();
  migrateLegacyChat();
  await refreshCloudState();
  let restoreId: string | null = null;
  try {
    restoreId = localStorage.getItem(ACTIVE_CONV_KEY);
  } catch {
    // ignore
  }
  if (restoreId && !conversations.some((c) => c.id === restoreId)) restoreId = null;
  if (conversations.length === 0) {
    go("home");
  } else if (restoreId) {
    await openConversation(restoreId);
  } else {
    await openConversation(conversations[0].id);
  }
  renderServers();
  renderTools([]);
  renderKnowledge();
  await refreshMcpData();
  setBusy(false);
  setStatus("Idle");
}

init();

// Export for global access (for inline handlers in HTML)
(window as unknown as { openSettings: () => void }).openSettings = openSettingsWrapper;
(window as unknown as { pickEndpoint: (el: HTMLElement | null, url: string, model: string) => void }).pickEndpoint = pickEndpoint;
(window as unknown as { connectEndpoint: () => Promise<void> }).connectEndpoint = connectEndpoint;
(window as unknown as { setModel: (name: string) => void }).setModel = setModel;
(window as unknown as { upgradeToPro: () => void }).upgradeToPro = upgradeToPro;
(window as unknown as { shareDialog: () => void }).shareDialog = shareDialog;
(window as unknown as { moreOptions: () => void }).moreOptions = moreOptions;
(window as unknown as { openCmdMenu: () => void }).openCmdMenu = openCmdMenu;