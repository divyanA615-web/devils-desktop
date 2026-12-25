// Command palette (Ctrl/Cmd+K): navigation, settings, actions, recent conversations.

import { byId, emit, errorMessage, toast } from "./core";
import { openConversation, newConversation } from "./conversations";
import { closeLayer, hasOpenLayer, isLayerOpen, openLayer } from "./dialogs";
import { openExportModal } from "./export";
import { toggleTheme } from "./header";
import { icon, type IconName } from "./icons";
import { openTaskModal, pickAndUploadDocument, refreshMcpAction, startAllMcp } from "./panels";
import { navigate } from "./router";
import { state } from "./state";

interface Command {
  id: string;
  label: string;
  group: string;
  keywords?: string;
  icon: IconName;
  run: () => void | Promise<void>;
}

let paletteInit = false;
let items: Command[] = [];
let activeIndex = 0;

function buildCommands(): Command[] {
  const commands: Command[] = [
    {
      id: "new-chat",
      label: "New chat",
      group: "Actions",
      keywords: "conversation create",
      icon: "plus",
      run: () => newConversation(),
    },
    {
      id: "nav-home",
      label: "Go to Home",
      group: "Navigate",
      keywords: "home start",
      icon: "spark",
      run: () => navigate("home"),
    },
    {
      id: "nav-history",
      label: "Go to History",
      group: "Navigate",
      keywords: "history conversations search",
      icon: "clock",
      run: () => navigate("history"),
    },
    {
      id: "nav-library",
      label: "Go to Prompt Library",
      group: "Navigate",
      keywords: "prompts saved library",
      icon: "book",
      run: () => navigate("library"),
    },
    {
      id: "toggle-sidebar",
      label: "Toggle sidebar",
      group: "View",
      keywords: "collapse expand navigation",
      icon: "folder",
      run: () => emit("sidebar:toggle"),
    },
    {
      id: "toggle-theme",
      label: "Toggle theme",
      group: "View",
      keywords: "dark light appearance",
      icon: "spark",
      run: () => toggleTheme(),
    },
    {
      id: "settings-providers",
      label: "Settings: Providers",
      group: "Settings",
      keywords: "api key model provider",
      icon: "settings",
      run: () => emit("settings:open", "providers"),
    },
    {
      id: "settings-general",
      label: "Settings: General",
      group: "Settings",
      keywords: "modes execution 10x accountable godmod data folder",
      icon: "settings",
      run: () => emit("settings:open", "general"),
    },
    {
      id: "settings-cloud",
      label: "Settings: Cloud",
      group: "Settings",
      keywords: "supabase sign in sync account",
      icon: "settings",
      run: () => emit("settings:open", "cloud"),
    },
    {
      id: "settings-mcp",
      label: "Settings: MCP",
      group: "Settings",
      keywords: "servers configuration json",
      icon: "settings",
      run: () => emit("settings:open", "mcp"),
    },
    {
      id: "audit-log",
      label: "Open audit log",
      group: "Actions",
      keywords: "audit events trail",
      icon: "shield",
      run: () => emit("audit:open"),
    },
    {
      id: "new-task",
      label: "New scheduled task",
      group: "Actions",
      keywords: "schedule goal cron",
      icon: "clock",
      run: () => openTaskModal(),
    },
    {
      id: "upload-doc",
      label: "Upload document",
      group: "Actions",
      keywords: "knowledge file attach index",
      icon: "upload",
      run: () => pickAndUploadDocument(),
    },
    {
      id: "start-all-mcp",
      label: "Start all MCP servers",
      group: "MCP",
      keywords: "mcp launch tools",
      icon: "play",
      run: () => startAllMcp(),
    },
    {
      id: "refresh-mcp",
      label: "Refresh MCP status",
      group: "MCP",
      keywords: "mcp reload tools",
      icon: "refresh",
      run: () => refreshMcpAction(),
    },
  ];

  if (state.activeConvId && state.messages.length > 0) {
    commands.push({
      id: "export-conversation",
      label: "Export conversation",
      group: "Actions",
      keywords: "markdown json copy download",
      icon: "file",
      run: () => openExportModal(),
    });
  }

  const recent = [...state.conversations]
    .sort((a, b) => {
      const ta = new Date(a.updated_at || 0).getTime() || 0;
      const tb = new Date(b.updated_at || 0).getTime() || 0;
      return tb - ta;
    })
    .slice(0, 8);
  for (const conv of recent) {
    commands.push({
      id: `conv-${conv.id}`,
      label: conv.title || "Untitled conversation",
      group: "Conversation",
      keywords: conv.id,
      icon: "chat",
      run: () => openConversation(conv.id),
    });
  }
  return commands;
}

function filterCommands(all: Command[], query: string): Command[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return all;
  return all.filter((cmd) => {
    const hay = `${cmd.label} ${cmd.group} ${cmd.keywords || ""}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  });
}

function setActive(index: number): void {
  const list = byId("palette-list");
  const buttons = Array.from(list.querySelectorAll<HTMLElement>(".palette-item"));
  if (buttons.length === 0) {
    activeIndex = -1;
    return;
  }
  const next = ((index % buttons.length) + buttons.length) % buttons.length;
  activeIndex = next;
  buttons.forEach((btn, i) => {
    const active = i === next;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
    if (active) btn.scrollIntoView({ block: "nearest" });
  });
}

function runCommand(cmd: Command): void {
  closePalette();
  try {
    const result = cmd.run();
    if (result && typeof (result as Promise<void>).catch === "function") {
      (result as Promise<void>).catch((err) => {
        toast(`Command failed: ${errorMessage(err)}`, "error");
      });
    }
  } catch (err) {
    toast(`Command failed: ${errorMessage(err)}`, "error");
  }
}

function renderList(): void {
  const list = byId("palette-list");
  const input = byId<HTMLInputElement>("palette-input");
  const query = input.value;
  items = filterCommands(buildCommands(), query);
  list.textContent = "";
  if (items.length === 0) {
    activeIndex = -1;
    const empty = document.createElement("div");
    empty.className = "palette-empty";
    empty.textContent = "No matching commands.";
    list.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  items.forEach((cmd, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "palette-item";
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", "false");
    btn.dataset.index = String(index);

    const iconEl = document.createElement("span");
    iconEl.className = "palette-item-icon";
    iconEl.innerHTML = icon(cmd.icon, 14);
    const labelEl = document.createElement("span");
    labelEl.className = "palette-item-label";
    labelEl.textContent = cmd.label;
    const groupEl = document.createElement("span");
    groupEl.className = "palette-item-group";
    groupEl.textContent = cmd.group;
    btn.append(iconEl, labelEl, groupEl);

    btn.addEventListener("click", () => runCommand(cmd));
    btn.addEventListener("mouseenter", () => setActive(index));
    frag.appendChild(btn);
  });
  list.appendChild(frag);
  if (items.length > 0) setActive(0);
  else activeIndex = -1;
}

function closePalette(): void {
  const backdrop = byId("palette-backdrop");
  if (isLayerOpen(backdrop)) closeLayer(backdrop);
}

export function openPalette(): void {
  const backdrop = byId("palette-backdrop");
  const input = byId<HTMLInputElement>("palette-input");
  input.value = "";
  renderList();
  if (!isLayerOpen(backdrop)) openLayer(backdrop);
  input.focus();
  input.select();
}

export function initPalette(): void {
  if (paletteInit) return;
  paletteInit = true;

  const input = byId<HTMLInputElement>("palette-input");

  input.addEventListener("input", () => renderList());
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (items.length > 0) setActive(activeIndex + 1);
      return;
    }
    if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (items.length > 0) setActive(activeIndex - 1);
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const cmd = activeIndex >= 0 ? items[activeIndex] : undefined;
      if (cmd) runCommand(cmd);
      return;
    }
  });

  document.addEventListener("keydown", (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    if (ev.key.toLowerCase() !== "k") return;
    if (hasOpenLayer()) return;
    const anyModal = document.querySelector(".modal-backdrop:not([hidden]), .palette-backdrop:not([hidden])");
    if (anyModal) return;
    ev.preventDefault();
    openPalette();
  });
}
