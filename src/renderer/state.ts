// Renderer application state + mode persistence helpers.

import type {
  AppConfig,
  Conversation,
  Document,
  MCPTool,
  ProviderInfo,
  ScheduledTask,
} from "../shared/types";
import { DEFAULT_CONFIG } from "../shared/config";
import {
  ddApi,
  emit,
  errorMessage,
  modeFromSettings,
  setStep,
  stepLimitForMode,
  toast,
  type ModeKey,
  type View,
} from "./core";

export interface UiSource {
  name: string;
  content: string;
}

export interface UiToolCall {
  id: string;
  name: string;
  args: string;
  content: string;
  status: "running" | "done" | "error";
  error?: string;
}

export interface UiMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  kind?: "normal" | "error";
  tools?: UiToolCall[];
  sources?: UiSource[];
  status?: "streaming" | "done" | "error";
  createdAt?: string;
}

export interface CloudUiState {
  configured: boolean;
  signedIn: boolean;
  email: string | null;
  userId: string | null;
  error: string | null;
  loaded: boolean;
}

export interface AppState {
  settings: AppConfig;
  catalog: ProviderInfo[];
  cloud: CloudUiState;
  conversations: Conversation[];
  activeConvId: string | null;
  messages: UiMessage[];
  tasks: ScheduledTask[];
  documents: Document[];
  mcpStatus: Record<string, string>;
  tools: MCPTool[];
  busy: boolean;
  currentStep: number;
  stepLimit: number;
  uploading: boolean;
  view: View;
}

export function cloneDefaultConfig(): AppConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as AppConfig;
}

export function applySavedSettings(saved: unknown, fallback: AppConfig): AppConfig {
  if (!saved || typeof saved !== "object") return fallback;
  const s = saved as Partial<AppConfig>;
  return {
    ...fallback,
    ...s,
    provider: typeof s.provider === "string" && s.provider ? s.provider : fallback.provider,
    modes: { ...fallback.modes, ...(s.modes || {}) },
    providers: { ...fallback.providers, ...(s.providers || {}) },
    systemPrompt: typeof s.systemPrompt === "string" ? s.systemPrompt : fallback.systemPrompt,
    supabase: {
      ...fallback.supabase,
      ...(s.supabase || {}),
      sessionStore: {
        ...(fallback.supabase?.sessionStore || {}),
        ...((s.supabase && s.supabase.sessionStore) || {}),
      },
    },
    mcpServers: s.mcpServers && typeof s.mcpServers === "object" ? s.mcpServers : fallback.mcpServers,
  };
}

export const state: AppState = {
  settings: cloneDefaultConfig(),
  catalog: [],
  cloud: { configured: false, signedIn: false, email: null, userId: null, error: null, loaded: false },
  conversations: [],
  activeConvId: null,
  messages: [],
  tasks: [],
  documents: [],
  mcpStatus: {},
  tools: [],
  busy: false,
  currentStep: 0,
  stepLimit: 10,
  uploading: false,
  view: "home",
};

export function isCloudMode(): boolean {
  return Boolean(state.cloud.signedIn);
}

export function currentMode(): ModeKey {
  return modeFromSettings(state.settings.modes);
}

export function applyModeToState(mode: ModeKey = currentMode()): void {
  state.stepLimit = stepLimitForMode(mode);
  state.currentStep = 0;
  setStep(0, state.stepLimit);
}

export function setBusy(busy: boolean): void {
  if (state.busy === busy) return;
  state.busy = busy;
  emit("busy:changed", busy);
}

/**
 * Optimistically persist execution modes. On failure revert and toast.
 */
export async function saveModes(next: AppConfig["modes"]): Promise<boolean> {
  const prev = { ...state.settings.modes };
  state.settings.modes = { ...next };
  state.stepLimit = stepLimitForMode(modeFromSettings(next));
  state.currentStep = 0;
  setStep(0, state.stepLimit);
  emit("modes:changed");
  emit("settings:changed");
  try {
    const saved = await ddApi.settingsSet({ modes: { ...next } });
    if (saved && typeof saved === "object" && saved.modes) {
      state.settings.modes = { ...saved.modes };
      state.stepLimit = stepLimitForMode(modeFromSettings(state.settings.modes));
      emit("modes:changed");
      emit("settings:changed");
    }
    return true;
  } catch (err) {
    state.settings.modes = prev;
    state.stepLimit = stepLimitForMode(modeFromSettings(prev));
    state.currentStep = 0;
    setStep(0, state.stepLimit);
    emit("modes:changed");
    emit("settings:changed");
    toast(`Could not save mode: ${errorMessage(err)}`, "error");
    return false;
  }
}
