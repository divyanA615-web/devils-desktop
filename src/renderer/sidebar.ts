// Persistent sidebar: navigation, all five workspace sections, Cloud footer, collapse + resize.

import { byId, emit, errorMessage, formatBytes, formatRelative, maybeById, on, storageGet, storageSet, toast, type View } from "./core";
import { deleteConversation, newConversation, openConversation, renameConversation } from "./conversations";
import { hasOpenLayer } from "./dialogs";
import { icon } from "./icons";
import {
  deleteDocument,
  deleteTask,
  openTaskModal,
  pickAndUploadDocument,
  refreshMcpAction,
  refreshTools,
  restartMcp,
  startAllMcp,
  startMcp,
  stopMcp,
  toggleTask,
} from "./panels";
import { navigate } from "./router";
import { isCloudMode, state } from "./state";

const COLLAPSE_KEY = "devils-sidebar-collapsed";
const WIDTH_KEY = "devils-sidebar-width";
const DEFAULT_WIDTH = 264;
const MIN_WIDTH = 220;
const MAX_WIDTH = 400;
const KEY_STEP = 16;
const MOBILE_MAX = 899;

let sidebarInit = false;
let collapsed = false;
let sidebarWidth = DEFAULT_WIDTH;
let dragPointerId: number | null = null;
let lastMobileTrigger: HTMLElement | null = null;

// ───────────── DOM helpers ─────────────

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconButton(iconName: Parameters<typeof icon>[0], label: string, title: string, extraClass = ""): HTMLButtonElement {
  const btn = el("button", `icon-btn-xs${extraClass ? ` ${extraClass}` : ""}`);
  btn.type = "button";
  btn.setAttribute("aria-label", label);
  btn.title = title;
  btn.innerHTML = icon(iconName, 13);
  return btn;
}

function wrapAsync(promise: Promise<unknown>, what: string): void {
  promise.catch((err) => {
    toast(`${what}: ${errorMessage(err)}`, "error");
  });
}

// ───────────── Sidebar prefs: width + collapse ─────────────

function clampWidth(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_WIDTH;
  return Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value)));
}

function applyWidth(value: number, persist: boolean): void {
  sidebarWidth = clampWidth(value);
  document.documentElement.style.setProperty("--sidebar-width", `${sidebarWidth}px`);
  const resizer = maybeById("sidebar-resizer");
  if (resizer) resizer.setAttribute("aria-valuenow", String(sidebarWidth));
  if (persist) storageSet(WIDTH_KEY, String(sidebarWidth));
}

function readStoredWidth(): number {
  const raw = storageGet(WIDTH_KEY);
  if (raw === null) return DEFAULT_WIDTH;
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_WIDTH;
  return clampWidth(n);
}

function updateCollapseButton(): void {
  const btn = maybeById<HTMLButtonElement>("sidebar-collapse");
  if (!btn) return;
  btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const label = collapsed ? "Expand sidebar" : "Collapse sidebar";
  btn.setAttribute("aria-label", label);
  btn.title = label;
}

function setCollapsed(next: boolean, persist: boolean): void {
  collapsed = next;
  const app = maybeById("app");
  if (app) app.classList.toggle("sidebar-collapsed", collapsed);
  updateCollapseButton();
  if (persist) storageSet(COLLAPSE_KEY, collapsed ? "1" : "0");
}

function applyPrefs(): void {
  applyWidth(readStoredWidth(), false);
  setCollapsed(storageGet(COLLAPSE_KEY) === "1", false);
}

// ───────────── Mobile drawer ─────────────

function isMobileViewport(): boolean {
  return window.innerWidth <= MOBILE_MAX;
}

function closeMobile(restoreFocus = true): void {
  const app = maybeById("app");
  if (!app || !app.classList.contains("sidebar-open")) return;
  app.classList.remove("sidebar-open");
  const menuBtn = maybeById<HTMLButtonElement>("mobile-menu-btn");
  if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  const backdrop = maybeById("sidebar-backdrop");
  if (backdrop) backdrop.setAttribute("aria-hidden", "true");
  if (restoreFocus) {
    if (lastMobileTrigger && document.contains(lastMobileTrigger)) lastMobileTrigger.focus();
    else menuBtn?.focus();
  }
  lastMobileTrigger = null;
}

function openMobile(): void {
  const app = maybeById("app");
  if (!app) return;
  const menuBtn = maybeById<HTMLButtonElement>("mobile-menu-btn");
  const active = document.activeElement;
  lastMobileTrigger = active instanceof HTMLElement && active !== document.body ? active : menuBtn;
  app.classList.add("sidebar-open");
  if (menuBtn) menuBtn.setAttribute("aria-expanded", "true");
  const backdrop = maybeById("sidebar-backdrop");
  if (backdrop) backdrop.setAttribute("aria-hidden", "false");
  window.setTimeout(() => {
    const newChat = maybeById<HTMLButtonElement>("new-chat-btn");
    if (app.classList.contains("sidebar-open") && newChat) newChat.focus();
  }, 0);
}

// ───────────── Sidebar sections ─────────────

function renderConversationsSection(): void {
  const count = byId("conv-count");
  const list = byId("conv-list");
  const rows = [...state.conversations].sort((a, b) => {
    const ta = new Date(a.updated_at || 0).getTime() || 0;
    const tb = new Date(b.updated_at || 0).getTime() || 0;
    return tb - ta;
  });
  count.textContent = String(rows.length);
  list.textContent = "";
  if (rows.length === 0) {
    list.appendChild(el("p", "side-hint", "No conversations yet."));
    const newBtn = el("button", "side-link-btn", "New conversation");
    newBtn.type = "button";
    newBtn.addEventListener("click", () => {
      wrapAsync(newConversation(), "Could not create conversation");
    });
    list.appendChild(newBtn);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const conv of rows) {
    const title = conv.title || "Untitled conversation";
    const row = el("div", `conv-row${conv.id === state.activeConvId ? " is-active" : ""}`);
    row.dataset.convId = conv.id;

    const openBtn = el("button", "conv-open-btn", title);
    openBtn.type = "button";
    openBtn.title = title;
    if (conv.id === state.activeConvId) openBtn.setAttribute("aria-current", "true");
    openBtn.addEventListener("click", () => {
      wrapAsync(openConversation(conv.id), "Could not open conversation");
    });

    const actions = el("div", "conv-row-actions");
    const renameBtn = iconButton("edit", `Rename ${title}`, "Rename conversation", "conv-action-btn");
    renameBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      wrapAsync(renameConversation(conv.id, title), "Could not rename conversation");
    });
    const deleteBtn = iconButton("trash", `Delete ${title}`, "Delete conversation", "conv-action-btn is-danger");
    deleteBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      wrapAsync(deleteConversation(conv.id), "Could not delete conversation");
    });
    actions.append(renameBtn, deleteBtn);
    row.append(openBtn, actions);
    frag.appendChild(row);
  }
  list.appendChild(frag);
}

function mcpNames(): string[] {
  const configured = Object.keys(state.settings.mcpServers || {});
  const statuses = Object.keys(state.mcpStatus || {});
  return Array.from(new Set([...configured, ...statuses])).sort((a, b) => a.localeCompare(b));
}

function renderMcpSection(): void {
  const list = byId("mcp-list");
  list.textContent = "";
  const names = mcpNames();
  if (names.length === 0) {
    list.appendChild(el("p", "side-hint", "No MCP servers configured."));
    const configBtn = el("button", "side-link-btn", "Configure MCP");
    configBtn.type = "button";
    configBtn.addEventListener("click", () => emit("settings:open", "mcp"));
    list.appendChild(configBtn);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const name of names) {
    const status = (state.mcpStatus && state.mcpStatus[name]) || (state.settings.mcpServers?.[name] ? "stopped" : "unknown");
    const running = status === "running";
    const row = el("div", `mcp-row${running ? " is-running" : ""}`);
    row.dataset.server = name;

    const main = el("div", "mcp-row-main");
    const dot = el("span", `mcp-dot${running ? " is-running" : status === "error" ? " is-error" : ""}`);
    dot.setAttribute("aria-hidden", "true");
    const nameEl = el("span", "mcp-name", name);
    nameEl.title = `${name} · ${status}`;
    main.append(dot, nameEl);

    const side = el("div", "mcp-row-side");
    const toolCount = state.tools.filter((tool) => tool.server === name).length;
    const countEl = el("span", "mcp-tool-count", String(toolCount));
    countEl.title = `${toolCount} active tool${toolCount === 1 ? "" : "s"}`;
    side.appendChild(countEl);

    if (running) {
      const stopBtn = iconButton("stop", `Stop ${name}`, `Stop ${name}`, "mcp-inline-btn");
      stopBtn.addEventListener("click", () => wrapAsync(stopMcp(name), `Could not stop ${name}`));
      const restartBtn = iconButton("refresh", `Restart ${name}`, `Restart ${name}`, "mcp-inline-btn");
      restartBtn.addEventListener("click", () => wrapAsync(restartMcp(name), `Could not restart ${name}`));
      side.append(stopBtn, restartBtn);
    } else {
      const startBtn = el("button", "mcp-start-btn", status === "error" ? "Retry" : "Start");
      startBtn.type = "button";
      startBtn.title = `Start ${name}`;
      startBtn.setAttribute("aria-label", `Start ${name}`);
      startBtn.addEventListener("click", () => wrapAsync(startMcp(name), `Could not start ${name}`));
      side.appendChild(startBtn);
    }
    row.append(main, side);
    frag.appendChild(row);
  }
  list.appendChild(frag);

  const configBtn = el("button", "side-link-btn", "Configure MCP");
  configBtn.type = "button";
  configBtn.addEventListener("click", () => emit("settings:open", "mcp"));
  list.appendChild(configBtn);
}

function renderToolsSection(): void {
  const count = byId("tool-count");
  const list = byId("tool-list");
  count.textContent = String(state.tools.length);
  list.textContent = "";
  if (state.tools.length === 0) {
    list.classList.remove("chip-wrap");
    list.appendChild(el("p", "side-hint", "No active tools."));
    const refreshBtn = el("button", "side-muted-btn", "Refresh tools");
    refreshBtn.type = "button";
    refreshBtn.addEventListener("click", () => {
      wrapAsync(refreshTools(), "Could not refresh tools");
    });
    list.appendChild(refreshBtn);
    return;
  }
  list.classList.add("chip-wrap");
  const frag = document.createDocumentFragment();
  for (const tool of state.tools) {
    const chip = el("span", "mono-chip", tool.exposedName);
    chip.title = tool.description ? `${tool.exposedName} — ${tool.description}` : tool.exposedName;
    frag.appendChild(chip);
  }
  list.appendChild(frag);
}

function renderKnowledgeSection(): void {
  const list = byId("knowledge-list");
  list.textContent = "";
  if (!isCloudMode()) {
    list.appendChild(el("p", "side-hint", "Sign in to Cloud to attach and index documents."));
    const settingsBtn = el("button", "side-link-btn", "Cloud settings");
    settingsBtn.type = "button";
    settingsBtn.addEventListener("click", () => emit("settings:open", "cloud"));
    list.appendChild(settingsBtn);
    return;
  }
  if (state.uploading) {
    list.appendChild(el("p", "side-hint", "Uploading and indexing…"));
  }
  const docs = [...state.documents].sort((a, b) => {
    const ta = new Date(a.created_at || 0).getTime() || 0;
    const tb = new Date(b.created_at || 0).getTime() || 0;
    return tb - ta;
  });
  if (docs.length === 0) {
    list.appendChild(el("p", "side-hint", "No documents indexed yet."));
    const uploadBtn = el("button", "side-muted-btn", "Upload document");
    uploadBtn.type = "button";
    uploadBtn.addEventListener("click", () => {
      wrapAsync(pickAndUploadDocument(), "Could not upload document");
    });
    list.appendChild(uploadBtn);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const doc of docs) {
    const row = el("div", "knowledge-row");
    row.dataset.docId = doc.id;
    const iconEl = el("span", "knowledge-row-icon");
    iconEl.setAttribute("aria-hidden", "true");
    iconEl.innerHTML = icon("file", 14);
    const main = el("div", "knowledge-row-main");
    const nameEl = el("span", "knowledge-row-name", doc.name);
    nameEl.title = doc.name;
    let statusText = "Ready";
    if (doc.status === "processing") statusText = "Processing…";
    else if (doc.status === "error") statusText = "Error";
    const metaEl = el("span", "knowledge-row-meta", `${formatBytes(doc.size_bytes)} · ${statusText}`);
    if (doc.status === "error" && doc.error_message) {
      metaEl.title = doc.error_message;
      row.title = doc.error_message;
    }
    main.append(nameEl, metaEl);
    const deleteBtn = iconButton("trash", `Delete ${doc.name}`, "Delete document");
    deleteBtn.addEventListener("click", () => {
      wrapAsync(deleteDocument(doc), "Could not delete document");
    });
    row.append(iconEl, main, deleteBtn);
    frag.appendChild(row);
  }
  list.appendChild(frag);
}

function renderTasksSection(): void {
  const list = byId("task-list");
  list.textContent = "";
  if (!isCloudMode()) {
    list.appendChild(el("p", "side-hint", "Sign in to Cloud to schedule tasks."));
    const settingsBtn = el("button", "side-link-btn", "Cloud settings");
    settingsBtn.type = "button";
    settingsBtn.addEventListener("click", () => emit("settings:open", "cloud"));
    list.appendChild(settingsBtn);
    return;
  }
  if (state.tasks.length === 0) {
    list.appendChild(el("p", "side-hint", "No scheduled tasks."));
    const addBtn = el("button", "side-muted-btn", "New task");
    addBtn.type = "button";
    addBtn.addEventListener("click", () => {
      try {
        openTaskModal();
      } catch (err) {
        toast(`Could not open task dialog: ${errorMessage(err)}`, "error");
      }
    });
    list.appendChild(addBtn);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const task of state.tasks) {
    const row = el("div", `task-row${task.enabled ? "" : " is-disabled"}`);
    row.dataset.taskId = task.id;
    const main = el("div", "task-row-main");
    const goalEl = el("span", "task-row-goal", task.goal || "Untitled task");
    goalEl.title = task.goal || "";
    const next = task.next_run_at ? formatRelative(task.next_run_at) || task.next_run_at : "—";
    const metaText = `${task.enabled ? "" : "Paused · "}Every ${task.interval_minutes}m · next ${next}`;
    const metaEl = el("span", "task-row-meta", metaText);
    metaEl.title = metaText;
    main.append(goalEl, metaEl);

    const actions = el("div", "task-row-actions");
    const toggleBtn = iconButton(
      task.enabled ? "pause" : "play",
      task.enabled ? `Pause task ${task.goal}` : `Resume task ${task.goal}`,
      task.enabled ? "Pause task" : "Resume task"
    );
    toggleBtn.addEventListener("click", () => {
      wrapAsync(toggleTask(task), "Could not update task");
    });
    const deleteBtn = iconButton("trash", `Delete task ${task.goal}`, "Delete task");
    deleteBtn.addEventListener("click", () => {
      wrapAsync(deleteTask(task), "Could not delete task");
    });
    actions.append(toggleBtn, deleteBtn);
    row.append(main, actions);
    frag.appendChild(row);
  }
  list.appendChild(frag);
}

function renderCloudRow(): void {
  const btn = maybeById<HTMLButtonElement>("cloud-row-btn");
  const textEl = maybeById("cloud-row-text");
  const dot = maybeById("cloud-dot");
  if (!btn || !textEl || !dot) return;
  dot.classList.remove("is-signed-in", "is-error");
  const cloud = state.cloud;
  let text = "Checking…";
  let title = "Cloud settings";
  if (cloud.signedIn) {
    text = "Signed in";
    dot.classList.add("is-signed-in");
    title = cloud.email ? `Cloud: signed in as ${cloud.email}` : "Cloud: signed in";
  } else if (cloud.error) {
    text = "Cloud error";
    dot.classList.add("is-error");
    title = `Cloud error: ${cloud.error}`;
  } else if (cloud.configured) {
    text = "Not signed in";
    title = "Cloud settings — not signed in";
  } else if (cloud.loaded) {
    text = "Not configured";
    title = "Cloud settings — not configured";
  }
  textEl.textContent = text;
  btn.title = title;
}

export function renderSidebar(): void {
  renderConversationsSection();
  renderMcpSection();
  renderToolsSection();
  renderKnowledgeSection();
  renderTasksSection();
  renderCloudRow();
}

// ───────────── Resizing ─────────────

function endDrag(): void {
  if (dragPointerId === null) return;
  const pointerId = dragPointerId;
  dragPointerId = null;
  const resizer = maybeById("sidebar-resizer");
  if (resizer) {
    resizer.classList.remove("is-dragging");
    if (typeof resizer.releasePointerCapture === "function") {
      try {
        if (resizer.hasPointerCapture(pointerId)) resizer.releasePointerCapture(pointerId);
      } catch {
        // ignore capture release errors
      }
    }
  }
  document.body.classList.remove("is-resizing");
  storageSet(WIDTH_KEY, String(sidebarWidth));
}

function initResizer(): void {
  const resizer = byId("sidebar-resizer");

  resizer.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 && ev.pointerType === "mouse") return;
    if (isMobileViewport()) return;
    ev.preventDefault();
    dragPointerId = ev.pointerId;
    resizer.classList.add("is-dragging");
    document.body.classList.add("is-resizing");
    try {
      resizer.setPointerCapture(ev.pointerId);
    } catch {
      // pointer capture is best-effort
    }
    applyWidth(ev.clientX, false);
  });

  resizer.addEventListener("pointermove", (ev) => {
    if (dragPointerId === null || ev.pointerId !== dragPointerId) return;
    applyWidth(ev.clientX, false);
  });

  resizer.addEventListener("pointerup", (ev) => {
    if (dragPointerId === null || ev.pointerId !== dragPointerId) return;
    endDrag();
  });
  resizer.addEventListener("pointercancel", (ev) => {
    if (dragPointerId === null || ev.pointerId !== dragPointerId) return;
    endDrag();
  });
  resizer.addEventListener("lostpointercapture", () => {
    endDrag();
  });

  resizer.addEventListener("keydown", (ev) => {
    let next: number | null = null;
    if (ev.key === "ArrowLeft") next = sidebarWidth - KEY_STEP;
    else if (ev.key === "ArrowRight") next = sidebarWidth + KEY_STEP;
    else if (ev.key === "Home") next = MIN_WIDTH;
    else if (ev.key === "End") next = MAX_WIDTH;
    if (next === null) return;
    ev.preventDefault();
    applyWidth(next, true);
  });
}

// ───────────── Initialization ─────────────

export function initSidebar(): void {
  if (sidebarInit) return;
  sidebarInit = true;

  const app = byId("app");
  applyPrefs();
  renderSidebar();
  initResizer();

  // Navigation
  byId("new-chat-btn").addEventListener("click", () => {
    wrapAsync(newConversation(), "Could not create conversation");
  });
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-nav]"))) {
    btn.addEventListener("click", () => {
      const view = btn.dataset.nav;
      if (view === "home" || view === "chat" || view === "history" || view === "library") {
        navigate(view as View);
      }
    });
  }

  // Desktop collapse toggle
  byId("sidebar-collapse").addEventListener("click", () => {
    setCollapsed(!collapsed, true);
  });

  // Mobile drawer
  const menuBtn = byId<HTMLButtonElement>("mobile-menu-btn");
  menuBtn.addEventListener("click", () => {
    if (app.classList.contains("sidebar-open")) closeMobile();
    else openMobile();
  });
  byId("sidebar-close-mobile").addEventListener("click", () => closeMobile());
  byId("sidebar-backdrop").addEventListener("click", () => closeMobile());

  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    if (!app.classList.contains("sidebar-open")) return;
    if (hasOpenLayer()) return;
    if (document.querySelector(".modal-backdrop:not([hidden]), .palette-backdrop:not([hidden])")) return;
    ev.preventDefault();
    closeMobile();
  });

  const mobileMedia = window.matchMedia("(min-width: 900px)");
  const onMediaChange = (): void => {
    closeMobile(false);
  };
  if (typeof mobileMedia.addEventListener === "function") mobileMedia.addEventListener("change", onMediaChange);
  else if (typeof mobileMedia.addListener === "function") mobileMedia.addListener(onMediaChange);

  // Header actions in sidebar sections
  byId("side-mcp-start-all").addEventListener("click", () => {
    wrapAsync(startAllMcp(), "Could not start MCP servers");
  });
  byId("side-mcp-refresh").addEventListener("click", () => {
    wrapAsync(refreshMcpAction(), "Could not refresh MCP status");
  });
  byId("side-upload-doc").addEventListener("click", () => {
    wrapAsync(pickAndUploadDocument(), "Could not upload document");
  });
  byId("task-add-btn").addEventListener("click", () => {
    try {
      openTaskModal();
    } catch (err) {
      toast(`Could not open task dialog: ${errorMessage(err)}`, "error");
    }
  });

  // Footer actions
  byId("settings-btn").addEventListener("click", () => emit("settings:open", "providers"));
  byId("audit-btn").addEventListener("click", () => emit("audit:open"));
  byId("cloud-row-btn").addEventListener("click", () => emit("settings:open", "cloud"));

  // Data events
  on("conversations:changed", () => renderConversationsSection());
  on("active:changed", () => renderConversationsSection());
  on("mcp:changed", () => renderMcpSection());
  on("tools:changed", () => {
    renderToolsSection();
    renderMcpSection();
  });
  on("settings:changed", () => renderMcpSection());
  on("knowledge:changed", () => renderKnowledgeSection());
  on("tasks:changed", () => renderTasksSection());
  on("cloud:changed", () => {
    renderCloudRow();
    renderKnowledgeSection();
    renderTasksSection();
  });
  on("uploading:changed", () => renderKnowledgeSection());
  on("view:changed", () => closeMobile());
  on("sidebar:toggle", () => {
    if (isMobileViewport()) {
      if (app.classList.contains("sidebar-open")) closeMobile();
      else openMobile();
    } else {
      setCollapsed(!collapsed, true);
    }
  });

  updateCollapseButton();
  const backdrop = maybeById("sidebar-backdrop");
  if (backdrop) backdrop.setAttribute("aria-hidden", "true");
}
