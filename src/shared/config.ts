// Shared configuration types for Devil's Desktop

export interface ProviderConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  sessionStore: Record<string, string>;
}

export interface MCPEndpoint {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface AppConfig {
  modes: {
    "10x": boolean;
    accountable: boolean;
    godmod: boolean;
  };
  provider: string;
  providers: Record<string, ProviderConfig>;
  systemPrompt: string;
  supabase: SupabaseConfig;
  mcpServers: Record<string, MCPEndpoint>;
}

export interface ProviderInfo {
  id: string;
  label: string;
  format: "openai" | "anthropic" | "ollama";
  defaultModel: string;
  models: string[];
  baseUrl: string;
  authHeader: string;
  authPrefix: string;
}

export const DEFAULT_CONFIG: AppConfig = {
  modes: { "10x": false, accountable: false, godmod: false },
  provider: "nvidia",
  providers: {
    nvidia: {
      apiKey: "",
      model: "meta/llama-3.1-8b-instruct",
      baseUrl: "https://integrate.api.nvidia.com/v1",
    },
  },
  systemPrompt: "You are Devil's Desktop, an agent with tool access. Use tools when the request needs them.",
  supabase: { url: "", anonKey: "", sessionStore: {} },
  mcpServers: {},
};

export const FREE_PROVIDERS: Record<string, ProviderInfo> = {
  nvidia: {
    id: "nvidia",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    label: "NVIDIA (free tier)",
    format: "openai",
    defaultModel: "meta/llama-3.1-8b-instruct",
    models: [
      "meta/llama-3.1-8b-instruct",
      "meta/llama-3.1-70b-instruct",
      "meta/llama-3.3-70b-instruct",
      "nvidia/nemotron-4-340b-instruct",
      "z-ai/glm-5.3-flash",
      "mistralai/mistral-7b-instruct-v0.3",
      "google/gemma-2-9b-it",
    ],
  },
  anthropic: {
    id: "anthropic",
    baseUrl: "https://api.anthropic.com",
    authHeader: "x-api-key",
    authPrefix: "",
    label: "Anthropic",
    format: "anthropic",
    defaultModel: "claude-3-haiku-20240307",
    models: ["claude-3-haiku-20240307", "claude-3-sonnet-20240229", "claude-3-opus-20240229"],
  },
  openai: {
    id: "openai",
    baseUrl: "https://api.openai.com/v1",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    label: "OpenAI",
    format: "openai",
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-3.5-turbo"],
  },
  openrouter: {
    id: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    label: "OpenRouter (free models)",
    format: "openai",
    defaultModel: "meta-llama/llama-3.1-8b-instruct:free",
    models: [
      "meta-llama/llama-3.1-8b-instruct:free",
      "meta-llama/llama-3.1-70b-instruct:free",
      "google/gemma-2-9b-it:free",
      "microsoft/phi-3-medium-128k-instruct:free",
      "nvidia/nemotron-4-340b-instruct:free",
    ],
  },
  groq: {
    id: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    label: "Groq (free tier)",
    format: "openai",
    defaultModel: "llama-3.1-8b-instant",
    models: ["llama-3.1-8b-instant", "llama-3.3-70b-versatile", "mixtral-8x7b-32768"],
  },
  together: {
    id: "together",
    baseUrl: "https://api.together.xyz/v1",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    label: "Together (free tier)",
    format: "openai",
    defaultModel: "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
    models: ["meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo", "mistralai/Mixtral-8x7B-Instruct-v0.1"],
  },
  ollama: {
    id: "ollama",
    baseUrl: "http://localhost:11434",
    authHeader: "Authorization",
    authPrefix: "Bearer ",
    label: "Ollama (local, free)",
    format: "ollama",
    defaultModel: "llama3.1:8b",
    models: ["llama3.1:8b", "llama3.2:3b", "phi3:mini", "gemma2:9b"],
  },
};

export interface AppConfig {
  modes: {
    "10x": boolean;
    accountable: boolean;
    godmod: boolean;
  };
  provider: string;
  providers: Record<string, ProviderConfig>;
  systemPrompt: string;
  supabase: SupabaseConfig;
  mcpServers: Record<string, MCPEndpoint>;
  // Provider resilience settings
  fallback?: FallbackConfig;
  providerHealth?: Record<string, ProviderHealth>;
}

export interface ProviderHealth {
  healthy: boolean;
  latencyMs?: number;
  lastCheck?: string;
  error?: string;
  consecutiveFailures: number;
}

export interface FallbackConfig {
  mode: "auto" | "manual" | "none";
  priority: string[];
  maxRetriesPerProvider: number;
}

export const DEFAULT_FALLBACK_CONFIG: FallbackConfig = {
  mode: "auto",
  priority: ["nvidia", "openrouter", "groq", "together"],
  maxRetriesPerProvider: 1,
};

export function deepMerge<T extends object>(target: T, source: Partial<T>): T {
  const result: Record<string, unknown> = { ...(target as Record<string, unknown>) };
  for (const key of Object.keys(source)) {
    const sourceValue = (source as Record<string, unknown>)[key];
    const targetValue = result[key];
    if (
      sourceValue &&
      typeof sourceValue === "object" &&
      !Array.isArray(sourceValue) &&
      targetValue &&
      typeof targetValue === "object" &&
      !Array.isArray(targetValue)
    ) {
      result[key] = deepMerge(targetValue as object, sourceValue as object);
    } else if (sourceValue !== undefined) {
      result[key] = sourceValue;
    }
  }
  return result as T;
}