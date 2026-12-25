// Shared renderer helpers: API handle, event bus, status, toast, storage, formatting.

import type { AppConfig, DDApi } from "../shared/types";
import { icon } from "./icons";

export const ddApi: DDApi = (window as unknown as { ddApi?: DDApi }).ddApi as DDApi;

export function apiAvailable(): boolean {
  return Boolean(ddApi && typeof ddApi.onEvent === "function" && typeof ddApi.settingsGet === "function");
}

// ───────────── Event bus ─────────────

export type View = "home" | "chat" | "history" | "library";
export type SettingsTab = "providers" | "general" | "cloud" | "mcp";
export type StatusKind = "info" | "ok" | "warn" | "danger";
export type ToastKind = "info" | "ok" | "warn" | "error";

export interface BusEvents {
  "conversations:changed": void;
  "active:changed": void;
  "messages:changed": void;
  "mcp:changed": void;
  "tools:changed": void;
  "knowledge:changed": void;
  "tasks:changed": void;
  "cloud:changed": void;
  "settings:changed": void;
  "modes:changed": void;
  "busy:changed": boolean;
  "uploading:changed": boolean;
  "view:changed": View;
  "history:refresh": void;
  "library:refresh": void;
  "settings:open": SettingsTab;
  "audit:open": void;
  "task:open": void;
  "theme:toggle": void;
  "sidebar:toggle": void;
}

type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

export function on<K extends keyof BusEvents>(event: K, handler: (payload: BusEvents[K]) => void): () => void {
  let set = listeners.get(event);
  if (!set) {
    set = new Set<Listener>();
    listeners.set(event, set);
  }
  const wrapped = handler as Listener;
  set.add(wrapped);
  return () => {
    listeners.get(event)?.delete(wrapped);
  };
}

export function emit<K extends keyof BusEvents>(event: K, payload?: BusEvents[K]): void {
  const set = listeners.get(event);
  if (!set) return;
  for (const handler of Array.from(set)) {
    try {
      handler(payload);
    } catch (err) {
      console.error(`Event handler failed for "${String(event)}"`, err);
    }
  }
}

// ───────────── DOM helpers ─────────────

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

export function maybeById<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return (document.getElementById(id) as T | null) ?? null;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// ───────────── Status / toast / inline results ─────────────

export function setStatus(text: string, kind: StatusKind = "info"): void {
  const pill = maybeById("status-pill");
  const label = maybeById("status-text");
  if (label) label.textContent = text || "";
  if (!pill) return;
  pill.classList.remove("is-ok", "is-warn", "is-danger");
  if (kind === "ok") pill.classList.add("is-ok");
  else if (kind === "warn") pill.classList.add("is-warn");
  else if (kind === "danger") pill.classList.add("is-danger");
  pill.title = text || "";
}

export function setStep(step: number, limit: number): void {
  const el = maybeById("step-counter");
  if (!el) return;
  const safeStep = Number.isFinite(step) && step > 0 ? Math.floor(step) : 0;
  const safeLimit = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;
  el.textContent = `${safeStep}/${safeLimit} steps`;
}

export function setInlineResult(
  el: HTMLElement | null,
  text: string,
  kind: "ok" | "error" | "pending" | "info" = "info"
): void {
  if (!el) return;
  el.textContent = text || "";
  el.classList.remove("is-ok", "is-error", "is-pending");
  if (!text) return;
  if (kind === "ok") el.classList.add("is-ok");
  else if (kind === "error") el.classList.add("is-error");
  else if (kind === "pending") el.classList.add("is-pending");
}

const TOAST_ICON: Record<ToastKind, "check" | "xCircle" | "alert" | "info"> = {
  ok: "check",
  error: "xCircle",
  warn: "alert",
  info: "info",
};

export function toast(message: string, kind: ToastKind = "info"): void {
  const region = maybeById("toast-region");
  if (!region) {
    console.warn("[toast]", message);
    return;
  }
  // Keep the stack short so repeated errors can't bury the UI.
  while (region.children.length >= 4) {
    region.firstElementChild?.remove();
  }
  const el = document.createElement("div");
  el.className = "toast";
  if (kind === "ok") el.classList.add("is-ok");
  else if (kind === "error") el.classList.add("is-error");
  else if (kind === "warn") el.classList.add("is-warn");
  else if (kind === "info") el.classList.add("is-info");
  el.dataset.kind = kind;
  const iconEl = document.createElement("span");
  iconEl.className = "toast-icon";
  iconEl.innerHTML = icon(TOAST_ICON[kind], 14, 2);
  const textEl = document.createElement("span");
  textEl.textContent = message;
  el.append(iconEl, textEl);
  region.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, 4500);
}

// ───────────── Storage ─────────────

export function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function storageSet(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function storageRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function storageGetJson<T>(key: string, fallback: T): T {
  const raw = storageGet(key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function storageSetJson(key: string, value: unknown): boolean {
  try {
    return storageSet(key, JSON.stringify(value));
  } catch {
    return false;
  }
}

// ───────────── Formatting / utility ─────────────

export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) return "";
  const diff = Date.now() - time;
  const future = diff < 0;
  const abs = Math.abs(diff);
  const mins = Math.floor(abs / 60000);
  let core: string;
  if (mins < 1) return "just now";
  if (mins < 60) core = `${mins}m`;
  else if (mins < 60 * 24) core = `${Math.floor(mins / 60)}h`;
  else if (mins < 60 * 24 * 7) core = `${Math.floor(mins / (60 * 24))}d`;
  else return date.toLocaleDateString();
  return future ? `in ${core}` : `${core} ago`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function sanitizeJsObject(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function uid(prefix = "id"): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") {
    return `${prefix}_${c.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function errorMessage(err: unknown): string {
  if (err === null || err === undefined) return "Unknown error";
  if (typeof err === "string") return err || "Unknown error";
  if (err instanceof Error) return err.message || err.name || "Unknown error";
  if (typeof err === "object") {
    const obj = err as { message?: unknown; error?: unknown };
    if (typeof obj.message === "string" && obj.message) return obj.message;
    if (typeof obj.error === "string" && obj.error) return obj.error;
    if (obj.error && typeof obj.error === "object") {
      const nested = obj.error as { message?: unknown };
      if (typeof nested.message === "string" && nested.message) return nested.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to execCommand fallback
  }
  try {
    const ta = document.createElement("textarea");
    ta.className = "clipboard-proxy";
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.setAttribute("aria-hidden", "true");
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

// ───────────── Execution modes ─────────────

export type ModeKey = "standard" | "10x" | "accountable" | "godmod";

export function stepLimitForMode(mode: ModeKey): number {
  switch (mode) {
    case "10x":
      return 30;
    case "godmod":
      return 50;
    case "accountable":
    case "standard":
    default:
      return 10;
  }
}

export function modeFromSettings(modes: Partial<AppConfig["modes"]> | undefined): ModeKey {
  if (modes?.godmod) return "godmod";
  if (modes?.["10x"]) return "10x";
  if (modes?.accountable) return "accountable";
  return "standard";
}

export function modesForSelection(mode: ModeKey): AppConfig["modes"] {
  return {
    "10x": mode === "10x",
    accountable: mode === "accountable",
    godmod: mode === "godmod",
  };
}
