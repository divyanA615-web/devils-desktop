// Top bar: theme, mode select, model chip, export button.

import {
  byId,
  emit,
  errorMessage,
  modeFromSettings,
  modesForSelection,
  on,
  setStep,
  storageGet,
  storageSet,
  toast,
  type ModeKey,
} from "./core";
import { saveModes, state } from "./state";
import { openExportModal } from "./export";

const THEME_KEY = "devils-theme";
let headerInit = false;

export function applyTheme(theme: "dark" | "light"): void {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
}

export function toggleTheme(): void {
  const isDark = document.documentElement.classList.contains("dark");
  const next: "dark" | "light" = isDark ? "light" : "dark";
  applyTheme(next);
  storageSet(THEME_KEY, next);
  toast(next === "dark" ? "Dark theme" : "Light theme", "info");
}

export function initTheme(): void {
  const stored = storageGet(THEME_KEY);
  applyTheme(stored === "light" ? "light" : "dark");
}

export function renderHeader(): void {
  const mode = modeFromSettings(state.settings.modes);
  const modeSelect = byId<HTMLSelectElement>("mode-select");
  modeSelect.value = mode;
  modeSelect.disabled = state.busy;
  modeSelect.title = state.busy ? "Execution mode is locked while a task is running" : "Execution mode";

  const providerId = state.settings.provider || "nvidia";
  const cfg = state.settings.providers ? state.settings.providers[providerId] : undefined;
  const info = state.catalog.find((entry) => entry.id === providerId);
  const model = (cfg && cfg.model) || info?.defaultModel || "not configured";
  const chipText = byId("model-chip-text");
  chipText.textContent = `${providerId}:${model}`;

  const chip = byId<HTMLButtonElement>("model-chip");
  chip.title = `Provider: ${info?.label || providerId} · Model: ${model} — click to configure`;
  chip.setAttribute("aria-label", `Current model ${providerId}:${model}. Change model provider.`);
  chip.disabled = state.busy;

  const stepText = `${state.currentStep}/${state.stepLimit} steps`;
  const stepCounter = byId("step-counter");
  if (stepCounter.textContent !== stepText) stepCounter.textContent = stepText;
}

export function initHeader(): void {
  if (headerInit) return;
  headerInit = true;

  const modeSelect = byId<HTMLSelectElement>("mode-select");
  modeSelect.addEventListener("change", () => {
    const mode = modeSelect.value as ModeKey;
    void saveModes(modesForSelection(mode));
  });

  byId<HTMLButtonElement>("model-chip").addEventListener("click", () => {
    if (state.busy) {
      toast("Wait for the current task to finish before changing models.", "warn");
      return;
    }
    emit("settings:open", "providers");
  });

  byId<HTMLButtonElement>("theme-toggle-btn").addEventListener("click", () => toggleTheme());

  byId<HTMLButtonElement>("export-btn").addEventListener("click", () => {
    try {
      openExportModal();
    } catch (err) {
      toast(`Could not open export dialog: ${errorMessage(err)}`, "error");
    }
  });

  on("theme:toggle", () => toggleTheme());
  on("settings:changed", () => renderHeader());
  on("modes:changed", () => renderHeader());
  on("busy:changed", () => renderHeader());
  on("messages:changed", () => {
    // Export availability depends on active conversation state.
    const exportBtn = document.getElementById("export-btn") as HTMLButtonElement | null;
    if (exportBtn && state.view === "chat" && state.activeConvId) exportBtn.hidden = false;
  });
}
