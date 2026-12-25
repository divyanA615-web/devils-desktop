import { app } from "electron";
import * as path from "path";
import * as fs from "fs";
import { DEFAULT_CONFIG, FREE_PROVIDERS, deepMerge } from "../shared/config.js";
import type { AppConfig, ProviderConfig } from "../shared/config.js";

const CONFIG_DIR = app.getPath("userData");
const CONFIG_PATH = path.join(CONFIG_DIR, "devils-desktop.json");
const AUDIT_PATH = path.join(CONFIG_DIR, "audit.jsonl");

let config: AppConfig | null = null;

export function loadConfig(): AppConfig {
  const defaults = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as AppConfig;
  let next: AppConfig;
  let fresh = false;
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    next = deepMerge(defaults, parsed);
    next.modes = deepMerge(defaults.modes, parsed.modes || {});
    next.providers = deepMerge(defaults.providers, parsed.providers || {});
    next.supabase = deepMerge(defaults.supabase, parsed.supabase || {});
    next.supabase.sessionStore = next.supabase.sessionStore || {};
    next.mcpServers = next.mcpServers || {};
    if (typeof parsed.systemPrompt === "string") next.systemPrompt = parsed.systemPrompt;
    if (typeof parsed.provider !== "string" || !parsed.provider || !next.providers[parsed.provider]) {
      next.provider = "nvidia";
    }
    if (!next.providers.nvidia) {
      next.providers.nvidia = { ...defaults.providers.nvidia };
    }
  } catch {
    next = deepMerge(defaults, {} as Partial<AppConfig>);
    fresh = true;
  }
  config = next;
  if (fresh) saveConfig();
  return config;
}

export function getConfig(): AppConfig {
  if (!config) return loadConfig();
  return config;
}

export function saveConfig(): void {
  if (!config) return;
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), "utf8");
  } catch (e) {
    console.error("Config save error:", e);
  }
}

export function updateConfig(patch: Partial<AppConfig>): AppConfig {
  const current = config || loadConfig();
  if (patch.modes) current.modes = { ...current.modes, ...patch.modes };
  if (patch.provider) current.provider = patch.provider;
  if (patch.providers) current.providers = { ...current.providers, ...patch.providers };
  if (typeof patch.systemPrompt === "string") current.systemPrompt = patch.systemPrompt;
  if (patch.supabase) current.supabase = { ...current.supabase, ...patch.supabase };
  if (patch.mcpServers) current.mcpServers = patch.mcpServers;
  saveConfig();
  return current;
}

export function getProviderConfig(): ProviderConfig {
  return config?.providers[config.provider || "nvidia"] || DEFAULT_CONFIG.providers.nvidia;
}

export function modeKey(): "standard" | "10x" | "godmod" {
  if (config?.modes.godmod) return "godmod";
  if (config?.modes["10x"]) return "10x";
  return "standard";
}

export function stepLimit(): number {
  const limits = { standard: 10, "10x": 30, godmod: 50 };
  return limits[modeKey()];
}

export { CONFIG_DIR, CONFIG_PATH, AUDIT_PATH };