// Application bootstrap: wire events, load settings/Cloud/MCP state, restore the active view.

import type { DDApiEvent } from "../shared/types";
import { FREE_PROVIDERS } from "../shared/config";
import { apiAvailable, ddApi, emit, errorMessage, setStatus, toast } from "./core";
import { initTheme, initHeader, renderHeader } from "./header";
import { initDialogs } from "./dialogs";
import { initMarkdown } from "./markdown";
import { initExport } from "./export";
import {
  initConversations,
  migrateLegacyChat,
  openConversation,
  readStoredActiveId,
} from "./conversations";
import { handleDdEvent, initChat } from "./chat";
import { initPanels, refreshCloudState, refreshMcpData, refreshTools } from "./panels";
import { initSettings } from "./settings";
import { initAudit } from "./audit";
import { initPalette } from "./palette";
import { initSidebar, renderSidebar } from "./sidebar";
import { initLibrary } from "./library";
import { navigate } from "./router";
import { applyModeToState, applySavedSettings, cloneDefaultConfig, state } from "./state";

function attachEventBridge(): void {
  ddApi.onEvent((event: DDApiEvent) => {
    try {
      if (!event || typeof event !== "object") return;
      const type = String(event.type || "");
      if (type === "audit") return;
      if (type === "mcp") {
        const name = typeof event.name === "string" ? event.name : "";
        if (!name) return;
        const status = typeof event.status === "string" && event.status ? event.status : "unknown";
        state.mcpStatus = { ...state.mcpStatus, [name]: status };
        if (status === "error") {
          const detail = typeof event.error === "string" && event.error ? `: ${event.error}` : "";
          toast(`MCP server ${name} error${detail}`, "error");
        }
        emit("mcp:changed");
        void refreshTools();
        return;
      }
      handleDdEvent(event);
    } catch (err) {
      console.error("Failed to handle application event", err);
      toast(`Event handling failed: ${errorMessage(err)}`, "error");
    }
  });
}

export async function bootstrap(): Promise<void> {
  if (!apiAvailable()) {
    setStatus("Bridge unavailable", "danger");
    toast("Devil's Desktop bridge is unavailable. Launch the app through Electron.", "error");
    return;
  }

  // UI infrastructure
  initTheme();
  initDialogs();
  initMarkdown();
  initHeader();
  initExport();
  initConversations();
  initChat();
  initPanels();
  initSettings();
  initAudit();
  initPalette();
  initSidebar();
  initLibrary();

  // Listen for main-process events before any IPC that can trigger them.
  attachEventBridge();

  // Load saved settings
  try {
    const saved = await ddApi.settingsGet();
    state.settings = applySavedSettings(saved, cloneDefaultConfig());
  } catch (err) {
    state.settings = cloneDefaultConfig();
    toast(`Could not load saved settings: ${errorMessage(err)}`, "warn");
  }

  // Load provider catalog
  try {
    const catalog = await ddApi.providersCatalog();
    state.catalog = Array.isArray(catalog) && catalog.length > 0 ? catalog : Object.values(FREE_PROVIDERS);
  } catch (err) {
    state.catalog = Object.values(FREE_PROVIDERS);
    toast(`Could not load provider catalog: ${errorMessage(err)}`, "warn");
  }

  applyModeToState();
  emit("modes:changed");
  emit("settings:changed");
  renderHeader();

  // Local migration + Cloud state (conversations, tasks, knowledge)
  migrateLegacyChat();
  try {
    await refreshCloudState();
  } catch (err) {
    state.cloud = {
      configured: false,
      signedIn: false,
      email: null,
      userId: null,
      error: errorMessage(err),
      loaded: true,
    };
    emit("cloud:changed");
    toast(`Could not load Cloud state: ${errorMessage(err)}`, "warn");
  }

  // Restore the last open conversation, or start on Home.
  const storedId = readStoredActiveId();
  if (storedId && state.conversations.some((conv) => conv.id === storedId)) {
    try {
      await openConversation(storedId, { force: true });
    } catch (err) {
      toast(`Could not reopen the last conversation: ${errorMessage(err)}`, "warn");
      navigate("home");
    }
  } else {
    navigate("home");
  }

  // MCP status + flattened tools
  const mcpErr = await refreshMcpData();
  if (mcpErr) toast(`Could not load MCP status: ${mcpErr}`, "warn");

  renderHeader();
  renderSidebar();
  setStatus("Ready", "ok");
}
