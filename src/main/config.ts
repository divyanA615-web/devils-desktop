import { app } from "electron";
import * as path from "path";
import * as fs from "fs";
import { DEFAULT_CONFIG, FREE_PROVIDERS } from "../shared/config.js";
import type { AppConfig, ProviderConfig } from "../shared/config.js";

const CONFIG_DIR = app.getPath("userData");
const CONFIG_PATH = path.join(CONFIG_DIR, "devils-desktop.json");
const AUDIT_PATH = path.join(CONFIG_DIR, "audit.jsonl");

let config: AppConfig | null = null;

export function loadConfig(): AppConfig {
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    config = deepMerge(DEFAULT_CONFIG, parsed);
    config.modes = deepMerge(DEFAULT_CONFIG.modes, parsed.modes || {});
    config.providers = deepMerge(DEFAULT_CONFIG.providers, parsed.providers || {});
    if (typeof parsed.systemPrompt === "string") config.systemPrompt = parsed.systemPrompt;
    if (!config.providers[config.provider || "nvidia"]) {
      config.provider = "nvidia";
      config.providers.nvidia = { ...DEFAULT_CONFIG.providers.nvidia };
    }
    config.supabase = deepMerge(DEFAULT_CONFIG.supabase, parsed.supabase || {});
    config.supabase.sessionStore = config.supabase.sessionStore || {};
  } catch {
    config = { ...DEFAULT_CONFIG };
    saveConfig();
  }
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
  if (patch.modes) config!.modes = { ...config!.modes, ...patch.modes };
  if (patch.provider) config!.provider = patch.provider;
  if (patch.providers) config!.providers = { ...config!.providers, ...patch.providers };
  if (patch.systemPrompt) config!.systemPrompt = patch.systemPrompt;
  if (patch.supabase) config!.supabase = { ...config!.supabase, ...patch.supabase };
  if (patch.mcpServers) config!.mcpServers = patch.mcpServers;
  if (patch.plan) config!.plan = patch.plan;
  saveConfig();
  return config!;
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

function deepMerge<T extends Record<string, unknown>>(target: T, source: Partial<T>): T {
  const result = { ...target };
  for (const key of Object.keys(source) as (keyof T)[]) {
    const sourceValue = source[key];
    const targetValue = target[key];
    if (
      sourceValue &&
      typeof sourceValue === "object" &&
      !Array.isArray(sourceValue) &&
      targetValue &&
      typeof targetValue === "object" &&
      !Array.isArray(targetValue)
    ) {
      result[key] = deepMerge(targetValue, sourceValue);
    } else if (sourceValue !== undefined) {
      result[key] = sourceValue as T[keyof T];
    }
  }
  return result;
}

export { CONFIG_DIR, CONFIG_PATH, AUDIT_PATH };