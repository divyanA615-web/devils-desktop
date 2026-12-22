const api = window.ddApi;
if (!api) {
  throw new Error("ddApi is not exposed by preload");
}

const statusLine = document.getElementById("status-line");
const stepCounter = document.getElementById("step-counter");
const chatLog = document.getElementById("chat-log");
const taskForm = document.getElementById("task-form");
const taskInput = document.getElementById("task-input");
const btnRun = document.getElementById("btn-run");
const btnNewChat = document.getElementById("btn-new-chat");
const serverList = document.getElementById("server-list");
const toolList = document.getElementById("tool-list");
const mcpStartAll = document.getElementById("mcp-start-all");
const mcpRefresh = document.getElementById("mcp-refresh");
const btnSettings = document.getElementById("btn-settings");
const btnAudit = document.getElementById("btn-audit");
const godmodBanner = document.getElementById("godmod-banner");
const modeCheckboxes = {
  "10x": document.getElementById("mode-10x"),
  accountable: document.getElementById("mode-accountable"),
  godmod: document.getElementById("mode-godmod"),
};

const settingsModal = document.getElementById("settings-modal");
const providerSelect = document.getElementById("provider-select");
const kAnthroApiKey = document.getElementById("k-anthro-key");
const kAnthroModel = document.getElementById("k-anthro-model");
const kAnthroBase = document.getElementById("k-anthro-base");
const systemPrompt = document.getElementById("system-prompt");
const providerHint = document.getElementById("provider-hint");
const mcpJson = document.getElementById("mcp-json");
const mcpJsonError = document.getElementById("mcp-json-error");
const settingsCancel = document.getElementById("settings-cancel");
const settingsSave = document.getElementById("settings-save");

const auditModal = document.getElementById("audit-modal");
const auditLog = document.getElementById("audit-log");
const auditClose = document.getElementById("audit-close");

const typingIndicator = document.getElementById("typing-indicator");

const conversationList = document.getElementById("conversation-list");
const btnNewConversation = document.getElementById("btn-new-conversation");

const taskGoalInput = document.getElementById("task-goal-input");
const taskIntervalSelect = document.getElementById("task-interval-select");
const taskAddBtn = document.getElementById("task-add-btn");
const taskListPanel = document.getElementById("task-list-panel");

const sbUrl = document.getElementById("sb-url");
const sbAnonKey = document.getElementById("sb-anon-key");
const sbEmail = document.getElementById("sb-email");
const sbCode = document.getElementById("sb-code");
const btnSendCode = document.getElementById("btn-send-code");
const btnVerifyCode = document.getElementById("btn-verify-code");
const cloudStatus = document.getElementById("cloud-status");
const btnCloudSignOut = document.getElementById("btn-cloud-signout");

const sidebarToggle = document.getElementById("btn-sidebar-toggle");
const chatInput = document.getElementById("chat-input");
const chatSend = document.getElementById("chat-send");
const chatAttach = document.getElementById("chat-attach");

const toastEl = document.getElementById("toast");
const modelChip = document.getElementById("model-chip");
const histList = document.getElementById("hist-list");
const btnHistory = document.getElementById("btn-history");
const btnHistoryNew = document.getElementById("btn-history-new");
const btnNewChatSidebar = document.getElementById("btn-new-chat-sidebar");

const btnTheme = document.getElementById("theme-toggle");
const connectorsList = document.getElementById("connectors-list");
const connectorName = document.getElementById("connector-name");
const connectorCommand = document.getElementById("connector-command");
const connectorArgs = document.getElementById("connector-args");
const btnConnectorAdd = document.getElementById("btn-connector-add");

const homeInput = document.getElementById("home-input");
const homeSend = document.getElementById("home-send");
const homeAttach = document.getElementById("home-attach");
const agentGrid = document.getElementById("agent-grid");
const catTabs = document.getElementById("cat-tabs");

const CHAT_STORAGE_KEY = "devils-desktop.chat";
const CONV_LIST_KEY = "devils-desktop.conversations";
const CONV_KEY_PREFIX = "devils-desktop.conv.";
const ACTIVE_CONV_KEY = "devils-desktop.activeConv";

let settings = null;
let mcpState = new Map();
let busy = false;
let streamingAssistantNode = null;
let PROVIDER_CATALOG = [];
let conversations = [];
let activeConvId = null;
let cloudMode = false;
let pendingFile = null;
let currentConv = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function setStatus(text) {
  statusLine.textContent = text;
}

function setBusy(value) {
  busy = value;
  btnRun.disabled = value;
  taskInput.disabled = value;
}

let toastTimer;
function toast(msg) {
  const t = toastEl;
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

function go(name) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  const target = document.getElementById("screen-" + name);
  if (target) target.classList.add("active");
  if (statusLine) statusLine.textContent = name === "history" ? "History" : name === "home" ? "Home" : "Idle";
  if (name === "home") renderHome();
}

function renderHome() {
  const input = document.getElementById("home-input");
  if (input) input.value = "";
  input.focus();
}

function stepText(payload) {
  const step = payload && typeof payload.step === "number" ? payload.step : null;
  const limit = payload && typeof payload.limit === "number" ? payload.limit : null;
  if (step !== null && limit !== null) return `${step}/${limit}`;
  if (step !== null) return String(step);
  return "";
}

function loadChat(convId) {
  try {
    const raw = localStorage.getItem(CONV_KEY_PREFIX + String(convId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

function saveChat() {
  if (!activeConvId) return;
  try {
    localStorage.setItem(CONV_KEY_PREFIX + String(activeConvId), JSON.stringify(chatItems));
  } catch (_e) {
  }
}

let chatItems = [];

function pushChatItem(item) {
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
    api
      .msgAppend({ conversationId: activeConvId, kind: item.kind, payload: item })
      .catch(() => {});
  }
}

// ---------- conversations (local + cloud) ----------

function loadLocalConversations() {
  try {
    const raw = localStorage.getItem(CONV_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_e) {
    return [];
  }
}

function saveLocalConversations() {
  try {
    localStorage.setItem(CONV_LIST_KEY, JSON.stringify(conversations));
  } catch (_e) {
  }
}

function migrateLegacyChat() {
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
  } catch (_e) {
  }
}

function normalizeCloudConv(row) {
  return {
    id: row.id,
    title: row.title || "Untitled",
    updated_at: row.updated_at || row.created_at || "",
  };
}

async function loadConversations() {
  if (cloudMode) {
    const resp = await api.convList();
    if (resp && resp.ok && Array.isArray(resp.data)) {
      conversations = resp.data.map(normalizeCloudConv);
      return;
    }
    conversations = loadLocalConversations();
    return;
  }
  conversations = loadLocalConversations();
}

function renderConversations() {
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

function formatRelative(iso) {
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
  } catch (_e) {
    return "";
  }
}

function renderHistoryList() {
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

  const groups = { today: [], yesterday: [], previous: [] };

  for (const c of conversations) {
    const d = new Date(c.updated_at || "");
    if (isNaN(d.getTime())) continue;
    if (d >= today) groups.today.push(c);
    else if (d >= yesterday) groups.yesterday.push(c);
    else if (d >= sevenDaysAgo) groups.previous.push(c);
  }

  const groupLabels = { today: "TODAY", yesterday: "YESTERDAY", previous: "PREVIOUS 7 DAYS" };

  for (const groupKey of ["today", "yesterday", "previous"]) {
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
            api.convRename({ id: c.id, title: t }).catch(() => toast("Failed to sync rename to cloud"));
          }
        }
      });
      histList.appendChild(li);
    }
  }
}

const AGENTS = [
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

function renderAgents(cat) {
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
    card.querySelector(".add-btn").addEventListener("click", () => {
      toast(`${name} added to your chat`);
    });
    agentGrid.appendChild(card);
  }
}

function renderExplore() {
  if (!catTabs) return;
  catTabs.addEventListener("click", (e) => {
    if (!e.target.classList.contains("cat-tab")) return;
    document.querySelectorAll(".cat-tab").forEach((t) => t.classList.remove("active"));
    e.target.classList.add("active");
    renderAgents(e.target.getAttribute("data-cat"));
  });
  renderAgents("All");
}

function persistActiveConv() {
  try {
    if (activeConvId) localStorage.setItem(ACTIVE_CONV_KEY, String(activeConvId));
    else localStorage.removeItem(ACTIVE_CONV_KEY);
  } catch (_e) {
  }
}

async function openConversation(convId) {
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
  // Cloud messages take priority when signed in; fall back to local copy.
  if (cloudMode) {
    try {
      const resp = await api.msgList(convId);
      if (resp && resp.ok && Array.isArray(resp.data) && resp.data.length > 0) {
        chatItems = resp.data;
      }
    } catch (_e) {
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
  api
    .taskReset()
    .catch((err) => setStatus(`task reset failed: ${err && err.message ? err.message : String(err)}`));
}

function makeLocalConversation(title) {
  const conv = {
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

async function newConversation() {
  let conv;
  if (cloudMode) {
    const resp = await api.convCreate("New conversation");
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

async function startChat(text) {
  text = (text || "").trim();
  if (!text) return;
  if (!activeConvId) {
    await newConversation();
    if (!activeConvId) return;
  }
  pushChatItem({ kind: "user", text });
  setBusy(true);
  setStatus("running…");
  try {
    await api.taskRun(text);
  } catch (err) {
    setStatus(`task start failed: ${err && err.message ? err.message : String(err)}`);
    setBusy(false);
  }
}

async function renameConversation(convId, currentTitle) {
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
    api.convRename({ id: convId, title }).catch(() => toast("Failed to sync rename to cloud"));
  }
}

async function deleteConversation(convId) {
  const conv = conversations.find((c) => c.id === convId);
  const label = conv && conv.title ? conv.title : "this conversation";
  if (!window.confirm(`Delete ${label}? Messages will be removed.`)) return;
  conversations = conversations.filter((c) => c.id !== convId);
  if (!cloudMode) saveLocalConversations();
  try {
    localStorage.removeItem(CONV_KEY_PREFIX + String(convId));
  } catch (_e) {
    toast("Failed to remove local conversation data");
  }
  if (cloudMode && !String(convId).startsWith("local-")) {
    api.convDelete(convId).catch(() => toast("Failed to delete conversation from cloud"));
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

// ---------- cloud auth ----------

function setCloudStatusUi(status) {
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

async function refreshCloudState() {
  let status = { configured: false, signedIn: false };
  try {
    const resp = await api.dbStatus();
    if (resp && resp.ok && resp.data) status = resp.data;
  } catch (_e) {}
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

// ---------- scheduled tasks ----------

let tasks = [];

async function loadTasks() {
  if (!cloudMode) {
    tasks = [];
    renderTasks();
    return;
  }
  try {
    const resp = await api.tasksList();
    tasks = resp && resp.ok && Array.isArray(resp.data) ? resp.data : [];
  } catch (_e) {
    tasks = [];
  }
  renderTasks();
}

function renderTasks() {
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
      const resp = await api.tasksUpdate({ id: t.id, enabled: !t.enabled });
      if (resp && resp.ok) {
        t.enabled = !t.enabled;
        renderTasks();
      }
    });
    del.addEventListener("click", async () => {
      if (!window.confirm("Delete this scheduled task?")) return;
      const resp = await api.tasksDelete(t.id);
      if (resp && resp.ok) {
        tasks = tasks.filter((x) => x.id !== t.id);
        renderTasks();
      }
    });
    taskListPanel.appendChild(li);
  }
}

function sanitizeJsObject(value) {
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch (_e) {
    return String(value);
  }
}

function appendChatBlock(className, text) {
  const node = el("div", className, text);
  chatLog.appendChild(node);
  chatLog.scrollTop = chatLog.scrollHeight;
  return node;
}

let streamingAssistantText = "";

function renderMarkdownInto(node, text) {
  if (!text) {
    node.textContent = "";
    return;
  }
  if (typeof marked !== "undefined" && typeof DOMPurify !== "undefined") {
    let html = "";
    try {
      html = marked.parse(text, { gfm: true, breaks: true });
    } catch (_e) {
      node.textContent = text;
      return;
    }
    node.innerHTML = DOMPurify.sanitize(html, {
      FORBID_TAGS: ["style", "form", "input", "iframe"],
      FORBID_ATTR: ["onerror", "onclick", "onload"],
    });
    addCopyButtons(node);
  } else {
    node.textContent = text;
  }
}

function addCopyButtons(scope) {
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
  const btn = event.target.closest ? event.target.closest(".code-copy-btn") : null;
  if (!btn) return;
  const pre = btn.closest("pre");
  const code = pre ? pre.querySelector("code") : null;
  const text = code ? code.textContent : pre ? pre.textContent : "";
  navigator.clipboard
    .writeText(text.replace(/Copy$/, ""))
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

function ensureStreamingAssistant() {
  if (streamingAssistantNode) return streamingAssistantNode;
  typingIndicator.classList.add("hidden");
  streamingAssistantNode = appendChatBlock("chat-assistant", "");
  streamingAssistantText = "";
  return streamingAssistantNode;
}

function sealStreamingAssistant() {
  if (streamingAssistantNode && streamingAssistantText) {
    renderMarkdownInto(streamingAssistantNode, streamingAssistantText);
    renderMsgActions(streamingAssistantNode);
  }
  streamingAssistantNode = null;
  streamingAssistantText = "";
}

function finishStreamingAssistant() {
  sealStreamingAssistant();
  typingIndicator.classList.add("hidden");
}

function renderMsgActions(scope) {
  const actions = document.createElement("div");
  actions.className = "msg-actions";
  actions.innerHTML = '<span data-action="copy">⧉ Copy</span><span data-action="regenerate">↻ Regenerate</span><span data-action="like">👍</span><span data-action="dislike">👎</span>';
  scope.appendChild(actions);

  actions.addEventListener("click", (e) => {
    const span = e.target.closest("[data-action]");
    if (!span) return;
    const action = span.getAttribute("data-action");
    const text = scope.textContent.replace(/⧉ Copy↻ Regenerate👍👎/g, "").trim();

    if (action === "copy") {
      navigator.clipboard.writeText(text).then(() => {
        span.textContent = "Copied!";
        setTimeout(() => { span.textContent = "⧉ Copy"; }, 1500);
      });
    } else if (action === "regenerate") {
      const userMsg = [...chatItems].reverse().find((i) => i.kind === "user");
      if (userMsg) {
        api.taskRun(userMsg.text).catch((err) => setStatus("regenerate failed: " + (err && err.message ? err.message : String(err))));
      }
    } else if (action === "like" || action === "dislike") {
      toast("Thanks for the feedback");
    }
  });
}

function renderChatItem(item) {
  if (item.kind === "user") {
    appendChatBlock("chat-user", item.text);
    return;
  }
  if (item.kind === "assistant") {
    const node = appendChatBlock("chat-assistant", "");
    renderMarkdownInto(node, item.text);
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
  if (item.kind === "assistant_image") {
    const node = appendChatBlock("chat-assistant", "");
    const img = document.createElement("img");
    img.src = item.text;
    img.alt = item.content || "Generated image";
    img.style.maxWidth = "100%";
    img.style.maxHeight = "400px";
    img.style.borderRadius = "8px";
    img.style.border = "1px solid var(--border)";
    img.style.borderRadius = "8px";
    node.appendChild(img);
    renderMsgActions(node);
    return;
  }
  if (item.kind === "tool-call") {
    appendChatBlock("chat-tool-call", `→ ${item.name} ${item.args}`);
    return;
  }
  if (item.kind === "tool-result") {
    appendChatBlock("chat-tool-result", `← ${item.name}\n${item.content}`);
    return;
  }
}

function renderAllChat() {
  chatLog.textContent = "";
  for (const item of chatItems) {
    renderChatItem(item);
  }
  chatLog.scrollTop = chatLog.scrollHeight;
}

function serverStatusPayloadShape() {
  return mcpState;
}

function extractMcpServerPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.servers)) return payload.servers;
  return [];
}

function extractToolsPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.tools)) return payload.tools;
  if (Array.isArray(payload.list)) return payload.list;
  return [];
}

function extractNamesPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload.names)) return payload.names;
  return [];
}

function renderServers() {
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
        await api.mcpStart(name);
      } catch (err) {
        setStatus(`mcp start failed: ${err && err.message ? err.message : String(err)}`);
      }
      startBtn.disabled = false;
    });
    const stopBtn = el("button", "server-button", "Stop");
    stopBtn.addEventListener("click", async () => {
      stopBtn.disabled = true;
      try {
        await api.mcpStop(name);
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

function renderTools(toolNames) {
  toolList.textContent = "";
  if (!toolNames || toolNames.length === 0) {
    toolList.appendChild(el("li", "tool-empty", "No tools available"));
    return;
  }
  for (const name of toolNames) {
    toolList.appendChild(el("li", "tool-row", String(name)));
  }
}

function applyModeUi() {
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

function pickEndpoint(el, url, model) {
  const epUrl = document.getElementById("ep-url");
  const epModel = document.getElementById("ep-model");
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

async function connectEndpoint() {
  const epUrl = document.getElementById("ep-url");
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
    if (chipModel) chipModel.textContent = "Free · " + (document.getElementById("ep-model") ? document.getElementById("ep-model").value : "model");
    toast("Connected — free endpoint live");
  }, 1000);
}

function setModel(name) {
  const chipModel = document.getElementById("chip-model");
  if (chipModel) chipModel.textContent = name;
  toast("Model set to " + name);
}

function providerFields(provider) {
  const src = settings && settings.providers && settings.providers[provider];
  const out = src || {};
  return {
    apiKey: typeof out.apiKey === "string" ? out.apiKey : "",
    model: typeof out.model === "string" ? out.model : "",
    baseUrl: typeof out.baseUrl === "string" ? out.baseUrl : "",
  };
}

function renderModelOptions(models, selected) {
  const datalist = document.getElementById("model-options");
  datalist.innerHTML = "";
  for (const m of models) {
    const opt = document.createElement("option");
    opt.value = m;
    datalist.appendChild(opt);
  }
  if (selected) kAnthroModel.value = selected;
}

async function loadProviderCatalog() {
  let catalog = [];
  try {
    catalog = await api.providersCatalog();
  } catch (_e) {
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
  const entry = catalog.find((e) => e.id === defaultProvider) || {};
  renderModelOptions(
    entry.models || [],
    providerFields(defaultProvider).model || entry.defaultModel || ""
  );
}

function updateProviderHint(providerId) {
  const hints = {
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

function fillSettingsModal() {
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
  } catch (_e) {
    serverJson = "{}";
  }
  mcpJson.value = serverJson;
  mcpJsonError.classList.add("hidden");
  mcpJsonError.textContent = "";
  updateProviderHint(provider);
  const entry = PROVIDER_CATALOG.find((e) => e.id === provider) || {};
  renderModelOptions(
    entry.models || [],
    providerFields(provider).model || entry.defaultModel || ""
  );
  settings.supabase = settings.supabase || { url: "", anonKey: "", sessionStore: {} };
  sbUrl.value = settings.supabase.url || "";
  sbAnonKey.value = settings.supabase.anonKey || "";
  refreshCloudState();
}

function openSettings() {
  fillSettingsModal();
  settingsModal.classList.remove("hidden");
}

function closeSettings() {
  settingsModal.classList.add("hidden");
}

function saveSettingsFromModal() {
  const parsedServers = {};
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
  api
    .settingsSet(settings)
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

function renderAuditRows(rows) {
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

function openAudit() {
  auditModal.classList.remove("hidden");
  auditLog.textContent = "Loading…";
  if (cloudMode) {
    api
      .auditCloudRead(200)
      .then((resp) => {
        if (!(resp && resp.ok)) {
          auditLog.textContent = "cloud audit failed: " + ((resp && resp.error) || "unknown");
          return;
        }
        const rows = (resp.data || []).map((r) => {
          const ts = r.ts ? `[${r.ts}] ` : "";
          let detail = "";
          try {
            detail = r.details && Object.keys(r.details).length > 0 ? " " + sanitizeJsObject(r.details) : "";
          } catch (_e) {}
          return ts + r.event + detail;
        });
        renderAuditRows(rows);
      })
      .catch((err) => {
        auditLog.textContent = `failed: ${err && err.message ? err.message : String(err)}`;
      });
    return;
  }
  api
    .auditRead(200)
    .then((payload) => {
      const names = extractNamesPayload(payload);
      const lines = names.length > 0 ? names : [];
      const rows = [];
      for (const line of lines) {
        let summary = "";
        try {
          const parsed = JSON.parse(line);
          const tsPart = parsed && parsed.ts !== undefined ? `[${parsed.ts}] ` : "";
          summary = tsPart + (parsed && parsed.summary !== undefined ? String(parsed.summary) : sanitizeJsObject(parsed));
        } catch (_e) {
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

function closeAudit() {
  auditModal.classList.add("hidden");
}

async function refreshMcpData() {
  try {
    const statusPayload = await api.mcpStatus();
    const servers = extractMcpServerPayload(statusPayload);
    const next = new Map();
    for (const item of servers) {
      const rawName = item && item.name !== undefined ? item.name : item;
      const name = String(rawName);
      const rawStatus = item && item.status !== undefined ? item.status : "unknown";
      next.set(name, { status: String(rawStatus), raw: item });
    }
    mcpState = next;
    renderServers();
  } catch (err) {
    setStatus(`mcp status failed: ${err && err.message ? err.message : String(err)}`);
  }
  try {
    const toolsPayload = await api.toolsList();
    const tools = extractToolsPayload(toolsPayload);
    const names = tools
      .map((t) => {
        if (t === null || typeof t !== "object") return String(t);
        return typeof t.name === "string" && t.name ? t.name : sanitizeJsObject(t);
      })
      .map((n) => (n.length > 80 ? `${n.slice(0, 77)}…` : n));
    renderTools(names);
  } catch (_err) {
    renderTools([]);
  }
}

taskForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = taskInput.value.trim();
  if (!text || busy) return;
  pushChatItem({ kind: "user", text });
  taskInput.value = "";
  setBusy(true);
  setStatus("running…");
  stepCounter.textContent = "";
  api
    .taskRun(text)
    .catch((err) => setStatus(`task start failed: ${err && err.message ? err.message : String(err)}`));
});

btnNewChat.addEventListener("click", () => {
  newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
});

btnNewConversation.addEventListener("click", () => {
  newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
});

btnHistory.addEventListener("click", () => {
  renderHistoryList();
  go("history");
});

btnHistoryNew.addEventListener("click", () => {
  newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
});

btnHome.addEventListener("click", () => go("home"));

btnExplore.addEventListener("click", () => {
  renderExplore();
  go("explore");
});

btnHome.addEventListener("click", () => go("home"));

btnTheme.addEventListener("click", () => {
  document.body.classList.toggle("theme-light");
  const isLight = document.body.classList.contains("theme-light");
  localStorage.setItem("devils-theme", isLight ? "light" : "dark");
  toast(isLight ? "Light theme" : "Dark theme");
});

// Sidebar toggle
sidebarToggle.addEventListener("click", () => {
  document.body.classList.toggle("sidebar-collapsed");
});

// New chat from sidebar
btnNewChatSidebar.addEventListener("click", () => {
  newConversation().catch((err) => setStatus(`new conversation failed: ${err && err.message ? err.message : String(err)}`));
});

// Chat input — show/hide send button based on input value
chatInput.addEventListener("input", () => {
  const hasText = chatInput.value.trim().length > 0;
  btnRun.style.display = hasText ? "block" : "none";
});

chatSend.addEventListener("click", () => {
  const text = chatInput.value.trim();
  if (!text) return;
  pushChatItem({ kind: "user", text });
  chatInput.value = "";
  btnRun.style.display = "none";
  setBusy(true);
  setStatus("running…");
  stepCounter.textContent = "";
  api.taskRun(text).catch((err) => setStatus(`task start failed: ${err && err.message ? err.message : String(err)}`));
});

chatInput.addEventListener("keypress", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    chatSend.click();
  }
});

chatAttach.addEventListener("click", () => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.onchange = (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev2) => {
      const dataUrl = ev2.target.result;
      const text = chatInput.value.trim();
      const prompt = text || "A beautiful image";
      pushChatItem({ kind: "user", text, image: dataUrl });
      chatInput.value = "";
      setBusy(true);
      setStatus("generating image…");
      api.imageGenerate({ provider: settings?.providers?.[settings.provider]?.model ? settings.provider : "nvidia", model: settings?.providers?.[settings.provider]?.model || "stabilityai/sdxl-1", prompt }).then((result) => {
        setBusy(false);
        if (result.ok && result.data && result.data.length > 0) {
          pushChatItem({ kind: "assistant_image", text: prompt, image: result.data[0].data });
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

// Initialize
chatInput.value = "";
btnRun.style.display = "none";

// Model chip click -> model selector dropdown
modelChip.addEventListener("click", () => {
  const p = settings && settings.providers && settings.providers[settings.provider];
  const models = p && p.models ? p.models : [];
  if (models.length === 0) {
    toast("No models available for this provider");
    return;
  }
  const modelListHtml = models.map(m => `<div class="model-option" data-model="${escapeHtml(m)}">${escapeHtml(m)}${conv && conv.model === m ? "  ✓" : ""}</div>`).join("");
  const picker = document.createElement("div");
  picker.className = "model-picker";
  picker.innerHTML = `<div style="padding:8px 12px;font-weight:600;">Select model</div>${modelListHtml}<div style="padding:6px 12px;font-size:11px;color:var(--text-dim)">Click a model to switch</div>`;
  picker.style.position = "fixed";
  picker.style.top = "60px";
  picker.style.right = "16px";
  picker.style.minWidth = "200px";
  picker.style.background = "var(--bg-panel)";
  picker.style.border = "1px solid var(--border)";
  picker.style.borderRadius = "8px";
  picker.style.boxShadow = "0 10px 30px -10px rgba(0,0,0,0.5)";
  document.body.appendChild(picker);
  picker.querySelectorAll(".model-option").forEach(el => {
    el.addEventListener("click", () => {
      const model = el.getAttribute("data-model");
      if (currentConv) currentConv.model = model;
      if (cloudMode && currentConv && !currentConv.id.startsWith("local-")) {
        api.convRename({ id: currentConv.id, title: currentConv.title }).catch(() => toast("Failed to sync model change to cloud"));
      }
      modelChip.textContent = model;
      picker.remove();
      toast("Model set to " + model);
    });
  });
  document.addEventListener("click", function dismiss(e) {
    if (!picker.contains(e.target) && e.target !== modelChip) {
      picker.remove();
      document.removeEventListener("click", dismiss);
    }
  }, { once: true });
});

// Connectors UI
function renderConnectors() {  if (!connectorsList) return;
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
      <div class="connector-command">${escapeHtml(typeof spec === "string" ? spec : (spec.command || ""))} ${Array.isArray(spec.args) ? spec.args.join(" ") : ""}</div>
      <button class="connector-remove" type="button" title="Remove">✕</button>
    `;
    li.querySelector(".connector-remove").addEventListener("click", () => {
      delete settings.mcpServers[name];
      api.settingsSet(settings).then(() => {
        renderConnectors();
        renderServers();
      });
    });
    connectorsList.appendChild(li);
  }
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

btnConnectorAdd.addEventListener("click", async () => {
  const name = connectorName.value.trim();
  const command = connectorCommand.value.trim();
  const args = (connectorArgs.value.trim() || "").split(/\s+/).filter(Boolean);
  if (!name || !command) {
    toast("Name and command required");
    return;
  }
  settings.mcpServers = settings.mcpServers || {};
  settings.mcpServers[name] = { command, args };
  await api.settingsSet(settings);
  connectorName.value = "";
  connectorCommand.value = "";
  connectorArgs.value = "";
  renderConnectors();
  renderServers();
  toast(`Connector "${name}" added`);
});

// Share dialog copy buttons
document.addEventListener("click", (e) => {
  if (e.target.classList.contains("share-btn")) {
    const shareOption = e.target.closest(".share-option");
    if (!shareOption) return;
    const title = shareOption.querySelector(".share-title").textContent;
    const shareText = shareOption.querySelector(".share-sub").textContent;
    if (shareTitle.toLowerCase().includes("copy link")) {
      navigator.clipboard.writeText(window.location.href).then(() => {
        e.target.textContent = "Copied!";
        setTimeout(() => e.target.textContent = "Copy", 1500);
      });
    } else if (shareTitle.toLowerCase().includes("markdown")) {
      const chatText = Array.from(chatLog.querySelectorAll(".chat-user, .chat-assistant"))
        .map(n => n.textContent)
        .join("\n\n");
      navigator.clipboard.writeText(chatText).then(() => {
        e.target.textContent = "Copied!";
        setTimeout(() => e.target.textContent = "Copy", 1500);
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
openSettings = function() {
  origOpenSettings();
  renderConnectors();
};

homeInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") startChat(homeInput.value);
});

homeSend.addEventListener("click", () => {
  startChat(homeInput.value);
});

homeAttach.addEventListener("click", () => {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".txt,.md,.csv,.pdf,.json";
  input.onchange = (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev2) => {
      const content = ev2.target.result || "";
      const name = file.name || "untitled";
      pendingFile = { name, content };
      homeAttach.textContent = "📎 " + name;
      toast(`Attached ${name}`);
    };
    reader.readAsText(file);
  };
  input.click();
});

catTabs.addEventListener("click", (e) => {
  if (!e.target.classList.contains("cat-tab")) return;
  document.querySelectorAll(".cat-tab").forEach((t) => t.classList.remove("active"));
  e.target.classList.add("active");
  renderAgents(e.target.getAttribute("data-cat"));
});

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
    if (cmdMenu && !cmdMenu.classList.contains("hidden")) {
      closeCmdMenu();
    } else {
      openCmdMenu();
    }
  }
});

document.addEventListener("click", (e) => {
  if (cmdMenu && !cmdMenu.classList.contains("hidden") && !cmdMenu.contains(e.target)) {
    closeCmdMenu();
  }
});

// Settings model pane tab switching
document.querySelectorAll(".mtab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".mtab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    document.querySelectorAll("#pane-model > .tab-pane").forEach(p => p.classList.remove("active"));
    const paneId = tab.getAttribute("data-tab");
    const pane = document.getElementById(paneId);
    if (pane) pane.classList.add("active");
  });
});

taskAddBtn.addEventListener("click", async () => {
  const goal = (taskGoalInput.value || "").trim();
  if (!goal) {
    setStatus("scheduled task needs a goal");
    return;
  }
  const intervalMinutes = parseInt(taskIntervalSelect.value, 10) || 60;
  const resp = await api.tasksCreate({ goal, intervalMinutes });
  if (resp && resp.ok) {
    taskGoalInput.value = "";
    await loadTasks();
    setStatus("scheduled task added");
  } else {
    setStatus("task add failed: " + ((resp && resp.error) || "unknown error"));
  }
});

btnSendCode.addEventListener("click", async () => {
  const email = (sbEmail.value || "").trim();
  if (!email || email.indexOf("@") < 1) {
    cloudStatus.textContent = "Enter a valid email first";
    cloudStatus.className = "cloud-status";
    return;
  }
  btnSendCode.disabled = true;
  cloudStatus.textContent = "Sending code…";
  const resp = await api.authRequestOtp(email);
  btnSendCode.disabled = false;
  if (resp && resp.ok) {
    cloudStatus.textContent = "Code sent — check your email";
    cloudStatus.className = "cloud-status ok";
  } else {
    cloudStatus.textContent = "Send failed: " + ((resp && resp.error) || "unknown error");
    cloudStatus.className = "cloud-status fail";
  }
});

btnVerifyCode.addEventListener("click", async () => {
  const email = (sbEmail.value || "").trim();
  const code = (sbCode.value || "").trim();
  if (!email || !code) {
    cloudStatus.textContent = "Email + 6-digit code required";
    cloudStatus.className = "cloud-status fail";
    return;
  }
  btnVerifyCode.disabled = true;
  cloudStatus.textContent = "Verifying…";
  const resp = await api.authVerifyOtp({ email, code });
  btnVerifyCode.disabled = false;
  if (resp && resp.ok && resp.data && resp.data.signedIn) {
    sbCode.value = "";
    await refreshCloudState();
    setStatus("cloud sync enabled");
  } else {
    cloudStatus.textContent = "Verify failed: " + ((resp && resp.error) || ((resp && resp.data && !resp.data.signedIn && "invalid code") || "unknown error"));
    cloudStatus.className = "cloud-status fail";
  }
});

btnCloudSignOut.addEventListener("click", async () => {
  await api.authSignOut();
  await refreshCloudState();
  setStatus("cloud sync disabled");
});

for (const key of Object.keys(modeCheckboxes)) {
  modeCheckboxes[key].addEventListener("change", () => {
    if (!settings) return;
    settings.modes = settings.modes || {};
    settings.modes[key] = modeCheckboxes[key].checked;
    applyModeUi();
    api
      .settingsSet(settings)
      .catch((err) => setStatus(`settings save failed: ${err && err.message ? err.message : String(err)}`));
  });
}

providerSelect.addEventListener("change", () => {
  const provider = providerSelect.value;
  updateProviderHint(provider);
  const entry = PROVIDER_CATALOG.find((e) => e.id === provider) || {};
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

const btnTestProvider = document.getElementById("btn-test-provider");
if (btnTestProvider) {
  btnTestProvider.addEventListener("click", async () => {
    const testResult = document.getElementById("provider-test-result");
    btnTestProvider.disabled = true;
    testResult.textContent = "Testing…";
    testResult.className = "provider-test-result testing";
    try {
      const result = await api.providersTest({
        provider: providerSelect.value,
        apiKey: kAnthroApiKey.value,
        baseUrl: kAnthroBase.value,
        model: kAnthroModel.value,
      });
      testResult.textContent = result && result.ok ? "OK — " + (result.detail || "connected") : "FAILED — " + ((result && result.detail) || "unknown error");
      testResult.className = "provider-test-result " + (result && result.ok ? "ok" : "fail");
    } catch (err) {
      testResult.textContent = "FAILED — " + (err && err.message ? err.message : String(err));
      testResult.className = "provider-test-result fail";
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
    setModel(epModel.value);
  });
}

mcpStartAll.addEventListener("click", async () => {
  try {
    await api.mcpStartAll();
  } catch (err) {
    setStatus(`mcp start-all failed: ${err && err.message ? err.message : String(err)}`);
  }
});

mcpRefresh.addEventListener("click", () => refreshMcpData());

btnSettings.addEventListener("click", openSettings);
settingsCancel.addEventListener("click", closeSettings);
settingsSave.addEventListener("click", saveSettingsFromModal);

btnAudit.addEventListener("click", openAudit);
auditClose.addEventListener("click", closeAudit);

api.onEvent((event) => {
  if (!event || typeof event !== "object") return;
  const type = event.type;
  if (type === "step") {
    stepCounter.textContent = stepText(event);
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
    pushChatItem({ kind: "tool-call", name: String(event.name || "?"), args: sanitizeJsObject(event.args) });
  } else if (type === "tool_result") {
    pushChatItem({ kind: "tool-result", name: String(event.name || "?"), content: typeof event.content === "string" ? event.content : sanitizeJsObject(event.content) });
  } else if (type === "error") {
    finishStreamingAssistant();
    pushChatItem({ kind: "error", text: typeof event.message === "string" && event.message ? event.message : "unknown error" });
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

// ---------- Upgrade to Pro ----------
function upgradeToPro() {
  const m = document.getElementById("upgrade-modal");
  if (m) m.classList.remove("hidden");
  settings.plan = settings.plan || "free";
  settings.plan = "pro";
  api.settingsSet(settings)
    .then(() => toast("Pro plan activated (demo)"))
    .catch(() => toast("Failed to save Pro plan setting"));
}

// ---------- Command menu (⌘K) ----------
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

function openCmdMenu() {
  if (!cmdMenu) return;
  cmdInput.value = "";
  cmdList.innerHTML = "";
  renderCmdList(CMD_COMMANDS);
  cmdMenu.classList.remove("hidden");
  cmdInput.focus();
}

function closeCmdMenu() {
  if (cmdMenu) cmdMenu.classList.add("hidden");
}

function renderCmdList(items) {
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

function filterCmdList() {
  if (!cmdInput || !cmdList) return;
  const q = cmdInput.value.toLowerCase();
  const filtered = CMD_COMMANDS.filter(c =>
    c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q)
  );
  renderCmdList(filtered);
}

// ---------- Share dialog ----------
function shareDialog() {
  const m = document.getElementById("share-modal");
  if (m) m.classList.remove("hidden");
}

// ---------- More options ----------
function moreOptions() {
  toast("More options coming soon");
}

async function init() {
  try {
    settings = await api.settingsGet();
  } catch (err) {
    settings = { modes: {}, provider: "nvidia", mcpServers: {} };
    setStatus(`settings load failed: ${err && err.message ? err.message : String(err)}`);
  }
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
    settings = { modes: {}, provider: "nvidia", mcpServers: {} };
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
  let restoreId = null;
  try {
    restoreId = localStorage.getItem(ACTIVE_CONV_KEY);
  } catch (_e) {}
  if (restoreId && !conversations.some((c) => c.id === restoreId)) restoreId = null;
  if (conversations.length === 0) {
    // No existing conversation — land on home screen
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

// Settings model pane tabs
document.querySelectorAll(".mtab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".mtab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    document.querySelectorAll("#pane-model > .tab-pane").forEach(p => p.classList.remove("active"));
    const pane = document.getElementById(tab.getAttribute("data-tab"));
    if (pane) pane.classList.add("active");
  });
});
document.querySelectorAll(".mtab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".mtab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");
    document.querySelectorAll("#pane-model > .tab-pane").forEach(p => p.classList.remove("active"));
    const pane = document.getElementById(tab.getAttribute("data-tab"));
    if (pane) pane.classList.add("active");
  });
});
function renderKnowledge() {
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
