// Settings modal: provider config, execution modes, Cloud connection/auth, MCP servers.

import type { AppConfig, MCPEndpoint, ProviderConfig, ProviderInfo } from "../shared/types";
import { FREE_PROVIDERS } from "../shared/config";
import {
  MCPServersSchema,
  validateApiKey,
  validateBaseUrl,
  validateSupabaseAnonKey,
  validateSupabaseUrl,
} from "../shared/validation";
import {
  byId,
  ddApi,
  emit,
  errorMessage,
  maybeById,
  modesForSelection,
  on,
  setInlineResult,
  toast,
  type ModeKey,
  type SettingsTab,
} from "./core";
import { closeLayer, isLayerOpen, openLayer } from "./dialogs";
import { refreshCloudState, refreshMcpData, restartMcp, startAllMcp, startMcp, stopMcp, refreshMcpAction } from "./panels";
import { applyModeToState, applySavedSettings, saveModes, state } from "./state";

interface ProviderDraft {
  apiKey: string;
  model: string;
  baseUrl: string;
}

let drafts: Record<string, ProviderDraft> = {};
let currentProvider = "nvidia";
let testSeq = 0;
let saveSeq = 0;
let settingsInit = false;
let activeTab: SettingsTab = "providers";

// ───────────── Small DOM helpers ─────────────

function setFieldError(input: HTMLElement | null, errEl: HTMLElement | null, message: string): void {
  if (errEl) errEl.textContent = message || "";
  if (input) input.classList.toggle("is-invalid", Boolean(message));
}

function safeStr(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function providerCatalog(): ProviderInfo[] {
  if (state.catalog && state.catalog.length > 0) return state.catalog;
  return Object.values(FREE_PROVIDERS);
}

function providerInfo(id: string): ProviderInfo | undefined {
  return providerCatalog().find((entry) => entry.id === id) || FREE_PROVIDERS[id];
}

// ───────────── Tabs ─────────────

function switchTab(tab: SettingsTab): void {
  activeTab = tab;
  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-settings-tab]"))) {
    const isActive = btn.dataset.settingsTab === tab;
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
  }
  for (const panel of Array.from(document.querySelectorAll<HTMLElement>("[data-settings-panel]"))) {
    panel.hidden = panel.dataset.settingsPanel !== tab;
  }
  const saveBtn = maybeById<HTMLButtonElement>("settings-save-btn");
  if (saveBtn) saveBtn.hidden = tab === "general" || tab === "cloud";
}

// ───────────── Providers ─────────────

function initDrafts(): void {
  const next: Record<string, ProviderDraft> = {};
  for (const info of providerCatalog()) {
    const saved = state.settings.providers ? state.settings.providers[info.id] : undefined;
    next[info.id] = {
      apiKey: safeStr(saved?.apiKey),
      model: safeStr(saved?.model) || info.defaultModel || "",
      baseUrl: safeStr(saved?.baseUrl) || info.baseUrl || "",
    };
  }
  for (const [id, saved] of Object.entries(state.settings.providers || {})) {
    if (!next[id]) {
      next[id] = {
        apiKey: safeStr(saved?.apiKey),
        model: safeStr(saved?.model),
        baseUrl: safeStr(saved?.baseUrl),
      };
    }
  }
  drafts = next;
}

function populateProviderSelect(): void {
  const select = byId<HTMLSelectElement>("provider-select");
  select.textContent = "";
  const list = providerCatalog();
  const seen = new Set<string>();
  for (const info of list) {
    if (!info || !info.id || seen.has(info.id)) continue;
    seen.add(info.id);
    const opt = document.createElement("option");
    opt.value = info.id;
    opt.textContent = info.label || info.id;
    select.appendChild(opt);
  }
  for (const id of Object.keys(state.settings.providers || {})) {
    if (seen.has(id)) continue;
    if (!drafts[id]) continue;
    seen.add(id);
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = id;
    select.appendChild(opt);
  }
  const preferred = state.settings.provider || list[0]?.id || "nvidia";
  currentProvider = seen.has(preferred) ? preferred : list[0]?.id || "nvidia";
  select.value = currentProvider;
  if (!select.value && select.options.length > 0) {
    select.selectedIndex = 0;
    currentProvider = select.value;
  }
}

function fillModelOptions(provider: string): void {
  const datalist = byId<HTMLDataListElement>("model-options");
  datalist.textContent = "";
  const info = providerInfo(provider);
  for (const model of info?.models || []) {
    const opt = document.createElement("option");
    opt.value = model;
    datalist.appendChild(opt);
  }
}

function clearProviderErrors(): void {
  setFieldError(byId("provider-apikey"), byId("err-provider-apikey"), "");
  setFieldError(byId("provider-model"), byId("err-provider-model"), "");
  setFieldError(byId("provider-baseurl"), byId("err-provider-baseurl"), "");
}

function loadDraft(provider: string): void {
  currentProvider = provider;
  const info = providerInfo(provider);
  const draft = drafts[provider] || {
    apiKey: "",
    model: info?.defaultModel || "",
    baseUrl: info?.baseUrl || "",
  };
  drafts[provider] = draft;
  byId<HTMLInputElement>("provider-apikey").value = draft.apiKey;
  byId<HTMLInputElement>("provider-model").value = draft.model;
  byId<HTMLInputElement>("provider-baseurl").value = draft.baseUrl;
  fillModelOptions(provider);
  clearProviderErrors();
  setInlineResult(maybeById("provider-test-result"), "", "info");
}

function syncDraftFromInputs(): void {
  const provider = byId<HTMLSelectElement>("provider-select").value || currentProvider;
  currentProvider = provider;
  drafts[provider] = {
    apiKey: byId<HTMLInputElement>("provider-apikey").value,
    model: byId<HTMLInputElement>("provider-model").value,
    baseUrl: byId<HTMLInputElement>("provider-baseurl").value,
  };
}

function clearSettingsError(): void {
  const banner = maybeById("settings-error");
  if (!banner) return;
  banner.textContent = "";
  banner.hidden = true;
}

function showSettingsError(message: string): void {
  const banner = maybeById("settings-error");
  if (!banner) {
    toast(message, "error");
    return;
  }
  banner.textContent = message;
  banner.hidden = false;
}

function validateProviderFields(provider: string, draft: ProviderDraft, mode: "test" | "save"): HTMLElement | null {
  const apiKeyInput = byId<HTMLInputElement>("provider-apikey");
  const modelInput = byId<HTMLInputElement>("provider-model");
  const baseUrlInput = byId<HTMLInputElement>("provider-baseurl");
  const errKey = byId("err-provider-apikey");
  const errModel = byId("err-provider-model");
  const errBase = byId("err-provider-baseurl");

  let firstInvalid: HTMLElement | null = null;
  const fail = (input: HTMLElement, errEl: HTMLElement, message: string): void => {
    setFieldError(input, errEl, message);
    if (!firstInvalid) firstInvalid = input;
  };

  const key = draft.apiKey.trim();
  let keyMessage = "";
  if (provider !== "ollama") {
    if (!key && mode === "test") {
      keyMessage = "API key is required.";
    } else if (key) {
      const keyCheck = validateApiKey(provider, key);
      if (!keyCheck.valid) keyMessage = keyCheck.message || "Invalid API key format.";
    }
  }
  if (keyMessage) fail(apiKeyInput, errKey, keyMessage);
  else setFieldError(apiKeyInput, errKey, "");

  const model = draft.model.trim();
  if (!model) fail(modelInput, errModel, "Model is required.");
  else setFieldError(modelInput, errModel, "");

  const base = draft.baseUrl.trim();
  const urlCheck = validateBaseUrl(base);
  if (!urlCheck.valid) fail(baseUrlInput, errBase, urlCheck.message || "Invalid base URL.");
  else setFieldError(baseUrlInput, errBase, "");

  return firstInvalid;
}

async function testProviderConnection(): Promise<void> {
  syncDraftFromInputs();
  const provider = currentProvider;
  const draft = drafts[provider] || { apiKey: "", model: "", baseUrl: "" };
  const resultEl = maybeById("provider-test-result");
  const btn = byId<HTMLButtonElement>("provider-test-btn");
  const firstInvalid = validateProviderFields(provider, draft, "test");
  if (firstInvalid) {
    setInlineResult(resultEl, "Fix the highlighted fields before testing.", "error");
    firstInvalid.focus();
    return;
  }
  const seq = ++testSeq;
  btn.disabled = true;
  setInlineResult(resultEl, "Testing…", "pending");
  try {
    const resp = await ddApi.providersTest({
      provider,
      apiKey: draft.apiKey.trim(),
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
    });
    if (seq !== testSeq) return;
    if (resp && resp.ok) {
      setInlineResult(resultEl, `OK — ${resp.detail || "Connection succeeded."}`, "ok");
    } else {
      setInlineResult(resultEl, `Failed — ${resp?.detail || "Connection failed."}`, "error");
    }
  } catch (err) {
    if (seq !== testSeq) return;
    setInlineResult(resultEl, `Failed — ${errorMessage(err)}`, "error");
  } finally {
    if (seq === testSeq) btn.disabled = false;
  }
}

// ───────────── General ─────────────

function renderGeneral(): void {
  const modes = state.settings.modes || { "10x": false, accountable: false, godmod: false };
  byId<HTMLInputElement>("mode-10x").checked = Boolean(modes["10x"]);
  byId<HTMLInputElement>("mode-accountable").checked = Boolean(modes.accountable);
  byId<HTMLInputElement>("mode-godmod").checked = Boolean(modes.godmod);
}

async function handleModeCheckbox(mode: Exclude<ModeKey, "standard">, checked: boolean): Promise<void> {
  const next: ModeKey = checked ? mode : "standard";
  renderGeneralFor(next);
  await saveModes(modesForSelection(next));
  renderGeneral();
}

function renderGeneralFor(mode: ModeKey): void {
  byId<HTMLInputElement>("mode-10x").checked = mode === "10x";
  byId<HTMLInputElement>("mode-accountable").checked = mode === "accountable";
  byId<HTMLInputElement>("mode-godmod").checked = mode === "godmod";
}

async function openDataFolder(): Promise<void> {
  try {
    const resp = await ddApi.openData();
    if (!resp || !resp.ok) toast(`Could not open data folder: ${resp?.error || "unknown error"}`, "error");
  } catch (err) {
    toast(`Could not open data folder: ${errorMessage(err)}`, "error");
  }
}

// ───────────── Cloud ─────────────

function renderCloudTab(): void {
  const configSection = maybeById("cloud-config-section");
  const authSection = maybeById("cloud-auth-section");
  const signedSection = maybeById("cloud-signed-in-section");
  const banner = maybeById("cloud-status-banner");
  const emailEl = maybeById("cloud-signed-in-email");
  const errorEl = maybeById("cloud-error");
  if (!configSection || !authSection || !signedSection) return;

  const signedIn = state.cloud.signedIn;
  configSection.hidden = signedIn;
  authSection.hidden = signedIn;
  signedSection.hidden = !signedIn;

  if (emailEl) {
    emailEl.textContent = signedIn
      ? state.cloud.email
        ? `Signed in as ${state.cloud.email}`
        : "Signed in to Cloud."
      : "";
  }
  if (banner) {
    banner.textContent = signedIn
      ? "Cloud is connected. Conversations, scheduled tasks, and knowledge documents sync to your Supabase project."
      : state.cloud.configured
        ? "Cloud is configured but not signed in. Enter your email to receive a one-time sign-in code."
        : "Connect a Supabase project to sync conversations, schedule tasks, and index knowledge documents. API keys never leave this device.";
  }
  if (errorEl) errorEl.textContent = state.cloud.error || "";
}

function clearCloudErrors(): void {
  setFieldError(byId("cloud-url"), byId("err-cloud-url"), "");
  setFieldError(byId("cloud-anon-key"), byId("err-cloud-anon-key"), "");
  setFieldError(byId("cloud-otp-email"), byId("err-cloud-email"), "");
  const otpStatus = maybeById("cloud-otp-status");
  if (otpStatus) setInlineResult(otpStatus, "", "info");
  const configStatus = maybeById("cloud-config-status");
  if (configStatus) setInlineResult(configStatus, "", "info");
  const errorEl = maybeById("cloud-error");
  if (errorEl) errorEl.textContent = "";
}

async function saveCloudConfig(): Promise<void> {
  const urlInput = byId<HTMLInputElement>("cloud-url");
  const keyInput = byId<HTMLInputElement>("cloud-anon-key");
  const statusEl = maybeById("cloud-config-status");
  const url = urlInput.value.trim();
  const key = keyInput.value.trim();

  setFieldError(urlInput, byId("err-cloud-url"), "");
  setFieldError(keyInput, byId("err-cloud-anon-key"), "");

  let firstInvalid: HTMLElement | null = null;
  if (!url && !key) {
    // Both empty is allowed: clears the connection.
  } else if (!url || !key) {
    if (!url) {
      setFieldError(urlInput, byId("err-cloud-url"), "Project URL is required when an anon key is provided.");
      firstInvalid = urlInput;
    }
    if (!key) {
      setFieldError(keyInput, byId("err-cloud-anon-key"), "Anon key is required when a Project URL is provided.");
      if (!firstInvalid) firstInvalid = keyInput;
    }
  } else {
    const urlCheck = validateSupabaseUrl(url);
    if (!urlCheck.valid) {
      setFieldError(urlInput, byId("err-cloud-url"), urlCheck.message || "Invalid Supabase URL.");
      firstInvalid = urlInput;
    }
    const keyCheck = validateSupabaseAnonKey(key);
    if (!keyCheck.valid) {
      setFieldError(keyInput, byId("err-cloud-anon-key"), keyCheck.message || "Invalid anon key.");
      if (!firstInvalid) firstInvalid = keyInput;
    }
  }
  if (firstInvalid) {
    setInlineResult(statusEl, "Fix the highlighted fields before saving.", "error");
    firstInvalid.focus();
    return;
  }

  const btn = byId<HTMLButtonElement>("cloud-save-config-btn");
  const seq = ++saveSeq;
  btn.disabled = true;
  setInlineResult(statusEl, "Saving connection…", "pending");
  try {
    const sessionStore = state.settings.supabase?.sessionStore || {};
    const saved = await ddApi.settingsSet({ supabase: { url, anonKey: key, sessionStore } });
    if (seq !== saveSeq) return;
    state.settings = applySavedSettings(saved, state.settings);
    emit("settings:changed");
    setInlineResult(statusEl, "Connection saved.", "ok");
    toast("Cloud connection saved.", "ok");
    await refreshCloudState();
  } catch (err) {
    if (seq !== saveSeq) return;
    setInlineResult(statusEl, `Could not save connection: ${errorMessage(err)}`, "error");
  } finally {
    if (seq === saveSeq) btn.disabled = false;
  }
}

function cloudEmailValidation(): { email: string; ok: boolean } {
  const emailInput = byId<HTMLInputElement>("cloud-otp-email");
  const email = emailInput.value.trim();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  setFieldError(emailInput, byId("err-cloud-email"), valid ? "" : "Enter a valid email address.");
  return { email, ok: valid };
}

async function requestOtp(): Promise<void> {
  const { email, ok } = cloudEmailValidation();
  if (!ok) {
    byId<HTMLInputElement>("cloud-otp-email").focus();
    return;
  }
  const statusEl = maybeById("cloud-otp-status");
  const sendBtn = byId<HTMLButtonElement>("cloud-otp-send-btn");
  const verifyBtn = byId<HTMLButtonElement>("cloud-otp-verify-btn");
  if (!state.cloud.configured) {
    setInlineResult(statusEl, "Save a Supabase connection first.", "error");
    return;
  }
  sendBtn.disabled = true;
  setInlineResult(statusEl, "Sending code…", "pending");
  try {
    const resp = await ddApi.authRequestOtp(email);
    if (resp && resp.ok) {
      setInlineResult(statusEl, "Code sent. Check your email.", "ok");
    } else {
      setInlineResult(statusEl, resp?.error || "Could not send the sign-in code.", "error");
    }
  } catch (err) {
    setInlineResult(statusEl, `Could not send the sign-in code: ${errorMessage(err)}`, "error");
  } finally {
    sendBtn.disabled = false;
    verifyBtn.disabled = false;
  }
}

async function verifyOtp(): Promise<void> {
  const { email, ok } = cloudEmailValidation();
  if (!ok) {
    byId<HTMLInputElement>("cloud-otp-email").focus();
    return;
  }
  const codeInput = byId<HTMLInputElement>("cloud-otp-code");
  const code = codeInput.value.trim();
  const statusEl = maybeById("cloud-otp-status");
  if (!code) {
    setInlineResult(statusEl, "Enter the one-time code from your email.", "error");
    codeInput.focus();
    return;
  }
  const sendBtn = byId<HTMLButtonElement>("cloud-otp-send-btn");
  const verifyBtn = byId<HTMLButtonElement>("cloud-otp-verify-btn");
  sendBtn.disabled = true;
  verifyBtn.disabled = true;
  setInlineResult(statusEl, "Verifying code…", "pending");
  try {
    const resp = await ddApi.authVerifyOtp({ email, code });
    if (resp && resp.ok && resp.data && resp.data.signedIn) {
      codeInput.value = "";
      setInlineResult(statusEl, "Signed in.", "ok");
      const verifiedEmail = resp.data.email || email;
      toast(`Signed in as ${verifiedEmail}.`, "ok");
      await refreshCloudState();
      renderCloudTab();
    } else if (resp && resp.ok) {
      setInlineResult(statusEl, "That code was not accepted. Request a new code and try again.", "error");
    } else {
      setInlineResult(statusEl, resp?.error || "Could not verify the code.", "error");
    }
  } catch (err) {
    setInlineResult(statusEl, `Could not verify the code: ${errorMessage(err)}`, "error");
  } finally {
    sendBtn.disabled = false;
    verifyBtn.disabled = false;
  }
}

async function signOutCloud(): Promise<void> {
  const btn = byId<HTMLButtonElement>("cloud-signout-btn");
  const errorEl = maybeById("cloud-error");
  btn.disabled = true;
  if (errorEl) errorEl.textContent = "";
  try {
    const resp = await ddApi.authSignOut();
    if (!resp || !resp.ok) {
      const message = resp?.error || "Could not sign out.";
      if (errorEl) errorEl.textContent = message;
      else toast(message, "error");
      return;
    }
    toast("Signed out of Cloud.", "ok");
    await refreshCloudState();
    renderCloudTab();
  } catch (err) {
    const message = `Could not sign out: ${errorMessage(err)}`;
    if (errorEl) errorEl.textContent = message;
    else toast(message, "error");
  } finally {
    btn.disabled = false;
  }
}

// ───────────── MCP ─────────────

function parseMcpJson(): { servers?: Record<string, MCPEndpoint>; error?: string } {
  const textarea = byId<HTMLTextAreaElement>("mcp-json");
  const raw = textarea.value.trim();
  if (!raw) return { servers: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { error: `Invalid JSON: ${errorMessage(err)}` };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { error: "MCP configuration must be a JSON object mapping server names to definitions." };
  }
  const result = MCPServersSchema.safeParse(parsed);
  if (!result.success) {
    const issue = result.error.issues[0];
    const where = issue && issue.path.length > 0 ? issue.path.join(".") : "config";
    return { error: `${where}: ${issue?.message || "Invalid MCP server configuration."}` };
  }
  return { servers: result.data as Record<string, MCPEndpoint> };
}

function formatMcpJson(): void {
  const textarea = byId<HTMLTextAreaElement>("mcp-json");
  const errEl = byId("err-mcp-json");
  const raw = textarea.value.trim();
  if (!raw) {
    textarea.value = "{}";
    setFieldError(textarea, errEl, "");
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    setFieldError(textarea, errEl, `Invalid JSON: ${errorMessage(err)}`);
    textarea.focus();
    return;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    setFieldError(textarea, errEl, "MCP configuration must be a JSON object mapping server names to definitions.");
    textarea.focus();
    return;
  }
  textarea.value = JSON.stringify(parsed, null, 2);
  setFieldError(textarea, errEl, "");
}

function badgeEl(label: string, kind: "ok" | "danger" | "neutral" | "warn"): HTMLElement {
  const badge = document.createElement("span");
  badge.className = `badge badge-${kind}`;
  const dot = document.createElement("span");
  dot.className = "badge-dot";
  dot.setAttribute("aria-hidden", "true");
  const text = document.createElement("span");
  text.textContent = label;
  badge.append(dot, text);
  return badge;
}

function actionButton(label: string, onClick: () => void, title?: string): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn-secondary btn-sm";
  btn.textContent = label;
  if (title) btn.title = title;
  btn.addEventListener("click", onClick);
  return btn;
}

function renderMcpServerList(): void {
  const list = maybeById("mcp-servers-list");
  if (!list) return;
  list.textContent = "";
  const servers = state.settings.mcpServers || {};
  const statuses = state.mcpStatus || {};
  const names = Array.from(new Set([...Object.keys(servers), ...Object.keys(statuses)])).sort((a, b) =>
    a.localeCompare(b)
  );
  if (names.length === 0) {
    const hint = document.createElement("p");
    hint.className = "side-hint";
    hint.textContent = "No MCP servers configured yet. Add one above and save.";
    list.appendChild(hint);
    return;
  }
  for (const name of names) {
    const cfg = servers[name];
    const status = statuses[name] || (cfg ? "stopped" : "unknown");
    const row = document.createElement("div");
    row.className = "server-row";

    const main = document.createElement("div");
    main.className = "server-row-main";
    const dot = document.createElement("span");
    dot.className = "mcp-dot";
    if (status === "running") dot.classList.add("is-running");
    else if (status === "error") dot.classList.add("is-error");
    dot.setAttribute("aria-hidden", "true");
    const textWrap = document.createElement("div");
    textWrap.className = "server-row-text";
    const nameEl = document.createElement("span");
    nameEl.className = "server-row-name";
    nameEl.textContent = name;
    nameEl.title = name;
    const cmdEl = document.createElement("span");
    cmdEl.className = "server-row-cmd";
    if (cfg) {
      const cmdText = [cfg.command, ...(Array.isArray(cfg.args) ? cfg.args : [])].join(" ");
      cmdEl.textContent = cmdText;
      cmdEl.title = cmdText;
    } else {
      cmdEl.textContent = "Not in saved configuration";
    }
    textWrap.append(nameEl, cmdEl);
    main.append(dot, textWrap);

    const actions = document.createElement("div");
    actions.className = "server-row-actions";
    if (status === "running") actions.appendChild(badgeEl("running", "ok"));
    else if (status === "error") actions.appendChild(badgeEl("error", "danger"));
    else if (status === "stopped") actions.appendChild(badgeEl("stopped", "neutral"));
    else actions.appendChild(badgeEl(status || "unknown", "neutral"));

    if (status === "running") {
      actions.appendChild(actionButton("Stop", () => void stopMcp(name), `Stop ${name}`));
      actions.appendChild(actionButton("Restart", () => void restartMcp(name), `Restart ${name}`));
    } else if (status === "error") {
      actions.appendChild(actionButton("Retry", () => void startMcp(name), `Retry starting ${name}`));
    } else {
      actions.appendChild(actionButton("Start", () => void startMcp(name), `Start ${name}`));
    }
    row.append(main, actions);
    list.appendChild(row);
  }
}

// ───────────── Save ─────────────

async function saveSettings(): Promise<void> {
  clearSettingsError();
  syncDraftFromInputs();

  const mcpTextarea = byId<HTMLTextAreaElement>("mcp-json");
  const mcpErrEl = byId("err-mcp-json");
  const mcpResult = parseMcpJson();
  setFieldError(mcpTextarea, mcpErrEl, mcpResult.error || "");

  const provider = currentProvider;
  const draft = drafts[provider] || { apiKey: "", model: "", baseUrl: "" };
  const firstInvalid = validateProviderFields(provider, draft, "save");

  if (firstInvalid) {
    switchTab("providers");
    showSettingsError("Fix the highlighted provider fields before saving.");
    firstInvalid.focus();
    return;
  }
  if (mcpResult.error || !mcpResult.servers) {
    switchTab("mcp");
    mcpTextarea.focus();
    return;
  }

  const providers: Record<string, ProviderConfig> = {};
  const ids = new Set([...Object.keys(drafts), ...Object.keys(state.settings.providers || {})]);
  for (const id of ids) {
    const saved = state.settings.providers ? state.settings.providers[id] : undefined;
    const d = drafts[id] || {
      apiKey: safeStr(saved?.apiKey),
      model: safeStr(saved?.model),
      baseUrl: safeStr(saved?.baseUrl),
    };
    providers[id] = {
      apiKey: d.apiKey.trim(),
      model: d.model.trim(),
      baseUrl: d.baseUrl.trim(),
    };
  }

  const systemPrompt = byId<HTMLTextAreaElement>("system-prompt").value.trim();
  const payload: Partial<AppConfig> = {
    provider,
    providers,
    systemPrompt,
    mcpServers: mcpResult.servers,
  };

  const saveBtn = byId<HTMLButtonElement>("settings-save-btn");
  const modal = byId("settings-modal");
  const seq = ++saveSeq;
  saveBtn.disabled = true;
  try {
    const saved = await ddApi.settingsSet(payload);
    if (seq !== saveSeq) return;
    const merged: AppConfig = saved
      ? applySavedSettings(saved, { ...state.settings, ...payload } as AppConfig)
      : applySavedSettings(payload, state.settings);
    state.settings = merged;
    applyModeToState();
    emit("settings:changed");
    emit("modes:changed");
    toast("Settings saved.", "ok");
    closeLayer(modal);
    const err = await refreshMcpData();
    if (err) toast(`Could not refresh MCP status: ${err}`, "error");
  } catch (err) {
    if (seq !== saveSeq) return;
    switchTab("providers");
    showSettingsError(`Could not save settings: ${errorMessage(err)}`);
  } finally {
    if (seq === saveSeq) saveBtn.disabled = false;
  }
}

// ───────────── Open / init ─────────────

export function openSettings(tab: SettingsTab = "providers"): void {
  const modal = byId("settings-modal");
  initDrafts();
  populateProviderSelect();
  loadDraft(currentProvider);
  byId<HTMLTextAreaElement>("system-prompt").value = safeStr(state.settings.systemPrompt);
  byId<HTMLTextAreaElement>("mcp-json").value = JSON.stringify(state.settings.mcpServers || {}, null, 2);
  setFieldError(byId("mcp-json"), byId("err-mcp-json"), "");
  byId<HTMLInputElement>("cloud-url").value = safeStr(state.settings.supabase?.url);
  byId<HTMLInputElement>("cloud-anon-key").value = safeStr(state.settings.supabase?.anonKey);
  byId<HTMLInputElement>("cloud-otp-code").value = "";
  clearProviderErrors();
  clearCloudErrors();
  clearSettingsError();
  renderGeneral();
  renderCloudTab();
  renderMcpServerList();
  switchTab(tab);
  if (!isLayerOpen(modal)) openLayer(modal);
  if (tab === "providers") {
    const select = byId<HTMLSelectElement>("provider-select");
    window.setTimeout(() => select.focus(), 0);
  }
}

export function initSettings(): void {
  if (settingsInit) return;
  settingsInit = true;

  const modal = byId("settings-modal");
  const close = (): void => closeLayer(modal);
  byId("settings-close-btn").addEventListener("click", close);
  byId("settings-cancel-btn").addEventListener("click", close);

  for (const btn of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-settings-tab]"))) {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.settingsTab as SettingsTab | undefined;
      if (tab) switchTab(tab);
    });
  }

  const providerSelect = byId<HTMLSelectElement>("provider-select");
  providerSelect.addEventListener("change", () => {
    // Each input event already syncs into drafts[currentProvider]; just load the newly selected draft.
    loadDraft(providerSelect.value);
  });

  for (const id of ["provider-apikey", "provider-model", "provider-baseurl"] as const) {
    const input = byId<HTMLInputElement>(id);
    input.addEventListener("input", () => {
      syncDraftFromInputs();
      setFieldError(input, byId(`err-${id}`), "");
      testSeq += 1;
      setInlineResult(maybeById("provider-test-result"), "", "info");
      byId<HTMLButtonElement>("provider-test-btn").disabled = false;
    });
  }

  byId("provider-test-btn").addEventListener("click", () => {
    void testProviderConnection();
  });

  byId<HTMLFormElement>("providers-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    void saveSettings();
  });

  byId("settings-save-btn").addEventListener("click", () => {
    void saveSettings();
  });

  // General tab
  const modeMap: Array<[string, Exclude<ModeKey, "standard">]> = [
    ["mode-10x", "10x"],
    ["mode-accountable", "accountable"],
    ["mode-godmod", "godmod"],
  ];
  for (const [id, mode] of modeMap) {
    byId<HTMLInputElement>(id).addEventListener("change", (ev) => {
      const checked = (ev.target as HTMLInputElement).checked;
      void handleModeCheckbox(mode, checked);
    });
  }
  byId("open-data-btn").addEventListener("click", () => {
    void openDataFolder();
  });

  // Cloud tab
  byId("cloud-save-config-btn").addEventListener("click", () => {
    void saveCloudConfig();
  });
  byId("cloud-otp-email").addEventListener("input", () => {
    setFieldError(byId("cloud-otp-email"), byId("err-cloud-email"), "");
  });
  byId("cloud-otp-send-btn").addEventListener("click", () => {
    void requestOtp();
  });
  byId("cloud-otp-verify-btn").addEventListener("click", () => {
    void verifyOtp();
  });
  byId("cloud-otp-code").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void verifyOtp();
    }
  });
  byId("cloud-signout-btn").addEventListener("click", () => {
    void signOutCloud();
  });

  // MCP tab
  byId("mcp-json").addEventListener("input", () => {
    setFieldError(byId("mcp-json"), byId("err-mcp-json"), "");
  });
  byId("mcp-format-btn").addEventListener("click", () => formatMcpJson());
  byId("mcp-start-all-btn").addEventListener("click", () => {
    void startAllMcp();
  });
  byId("mcp-refresh-btn").addEventListener("click", () => {
    void refreshMcpAction();
  });
  byId<HTMLFormElement>("mcp-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    void saveSettings();
  });

  on("settings:open", (tab) => openSettings(tab));
  on("cloud:changed", () => renderCloudTab());
  on("modes:changed", () => renderGeneral());
  on("settings:changed", () => {
    renderMcpServerList();
  });
  on("mcp:changed", () => renderMcpServerList());
  on("tools:changed", () => renderMcpServerList());

  // Keep cloud UI honest if state was hydrated before init.
  renderGeneral();
  renderCloudTab();
  renderMcpServerList();
}
