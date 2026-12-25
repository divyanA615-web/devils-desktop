import { z } from "zod";

// MCP Server schema (Claude Desktop format)
export const MCPServerSchema = z.object({
  command: z.string({ error: "Command is required" }).min(1, "Command is required"),
  args: z.array(z.string()).optional().default([]),
  env: z.record(z.string(), z.string()).optional(),
});

export const MCPServersSchema = z.record(z.string(), MCPServerSchema);

// Provider-specific API key patterns
export const API_KEY_PATTERNS: Record<string, { pattern: RegExp; prefix: string; example: string }> = {
  nvidia: { pattern: /^nvapi-[\w-]+$/, prefix: "nvapi-", example: "nvapi-abc123..." },
  openai: { pattern: /^sk-[\w-]+$/, prefix: "sk-", example: "sk-abc123..." },
  anthropic: { pattern: /^sk-ant-[\w-]+$/, prefix: "sk-ant-", example: "sk-ant-abc123..." },
  openrouter: { pattern: /^sk-or-v1-[\w-]+$/, prefix: "sk-or-v1-", example: "sk-or-v1-abc123..." },
  groq: { pattern: /^gsk_[a-zA-Z0-9]+$/, prefix: "gsk_", example: "gsk_abc123..." },
  together: { pattern: /^[a-zA-Z0-9_-]+$/, prefix: "", example: "your-api-key" },
  ollama: { pattern: /.*/, prefix: "", example: "none (local)" },
};

// Validate API key format for a provider
export function validateApiKey(provider: string, apiKey: string): { valid: boolean; message?: string } {
  const keyInfo = API_KEY_PATTERNS[provider];
  if (!keyInfo) {
    return { valid: true }; // Unknown provider, skip validation
  }
  if (!apiKey || apiKey.trim() === "") {
    return { valid: false, message: "API key is required" };
  }
  if (!keyInfo.pattern.test(apiKey.trim())) {
    return { 
      valid: false, 
      message: `Invalid ${provider} API key format. Expected format: ${keyInfo.prefix}... (example: ${keyInfo.example})` 
    };
  }
  return { valid: true };
}

// Validate base URL
export function validateBaseUrl(baseUrl: string): { valid: boolean; message?: string } {
  if (!baseUrl || baseUrl.trim() === "") {
    return { valid: false, message: "Base URL is required" };
  }
  try {
    const url = new URL(baseUrl.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { valid: false, message: "URL must use http:// or https://" };
    }
    return { valid: true };
  } catch {
    return { valid: false, message: "Invalid URL format" };
  }
}

// Validate Supabase URL
export function validateSupabaseUrl(url: string): { valid: boolean; message?: string } {
  const baseResult = validateBaseUrl(url);
  if (!baseResult.valid) return baseResult;
  
  try {
    const u = new URL(url.trim());
    if (!u.hostname.endsWith(".supabase.co")) {
      return { valid: false, message: "Supabase URL must end with .supabase.co" };
    }
    return { valid: true };
  } catch {
    return { valid: false, message: "Invalid URL" };
  }
}

// Validate Supabase Anon Key (JWT format)
export function validateSupabaseAnonKey(key: string): { valid: boolean; message?: string } {
  if (!key || key.trim() === "") {
    return { valid: false, message: "Anon key is required" };
  }
  const parts = key.trim().split(".");
  if (parts.length !== 3) {
    return { valid: false, message: "Anon key must be a valid JWT (3 parts separated by .)" };
  }
  // Check if each part is valid base64url
  try {
    for (const part of parts) {
      // Add padding if needed
      const padded = part + "=".repeat((4 - part.length % 4) % 4);
      atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
    }
    return { valid: true };
  } catch {
    return { valid: false, message: "Anon key contains invalid base64 encoding" };
  }
}

// MCP Server connection test
export interface MCPTestResult {
  ok: boolean;
  tools?: number;
  error?: string;
}

export async function testMCPConnection(server: { command: string; args?: string[]; env?: Record<string, string> }): Promise<MCPTestResult> {
  // This would be implemented in the main process
  // For now, return a placeholder
  return { ok: false, error: "Not implemented in renderer" };
}

// Model autocomplete helpers
export function getModelSuggestions(provider: string, query: string, models: string[]): string[] {
  const lowerQuery = query.toLowerCase();
  return models
    .filter(m => m.toLowerCase().includes(lowerQuery))
    .slice(0, 10);
}

// Settings validation result
export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  warnings: Record<string, string>;
}

// Validate all settings
export function validateSettings(settings: {
  provider: string;
  providers: Record<string, { apiKey: string; model: string; baseUrl: string }>;
  supabase: { url: string; anonKey: string };
  mcpServers: Record<string, unknown>;
}): ValidationResult {
  const errors: Record<string, string> = {};
  const warnings: Record<string, string> = {};

  // Provider validation
  const providerConfig = settings.providers?.[settings.provider];
  if (providerConfig) {
    const keyCheck = validateApiKey(settings.provider, providerConfig.apiKey);
    if (!keyCheck.valid) errors["provider.apiKey"] = keyCheck.message!;

    const urlCheck = validateBaseUrl(providerConfig.baseUrl);
    if (!urlCheck.valid) errors["provider.baseUrl"] = urlCheck.message!;
  }

  // Supabase validation
  if (settings.supabase?.url) {
    const urlCheck = validateSupabaseUrl(settings.supabase.url);
    if (!urlCheck.valid) errors["supabase.url"] = urlCheck.message!;
  }
  if (settings.supabase?.anonKey) {
    const keyCheck = validateSupabaseAnonKey(settings.supabase.anonKey);
    if (!keyCheck.valid) errors["supabase.anonKey"] = keyCheck.message!;
  }

  // MCP servers validation
  if (settings.mcpServers) {
    const parsed = settings.mcpServers as Record<string, unknown>;
    for (const [name, config] of Object.entries(parsed)) {
      if (config && typeof config === "object" && !Array.isArray(config)) {
        const obj = config as Record<string, unknown>;
        if (!obj.command || typeof obj.command !== "string") {
          errors[`mcpServers.${name}.command`] = "Command is required";
        }
        if (obj.args && (!Array.isArray(obj.args) || !obj.args.every(a => typeof a === "string"))) {
          warnings[`mcpServers.${name}.args`] = "Args should be an array of strings";
        }
      } else {
        errors[`mcpServers.${name}`] = "Server config must be an object with command";
      }
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    warnings,
  };
}

export type { ValidationResult as SettingsValidationResult };