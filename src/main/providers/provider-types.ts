import type { AppConfig, ProviderInfo, FallbackConfig } from "../../shared/config.js";
import { FREE_PROVIDERS } from "../../shared/config.js";
import { getConfig, updateConfig } from "../config.js";
import { withRetry, AppError, ErrorCode, DEFAULT_RETRY_OPTIONS, DEFAULT_FALLBACK_CONFIG } from "../../shared/errors.js";

export interface ProviderResponse {
  text: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
}

export function toNvidiaMessages(history: unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const m of history) {
    if (m && typeof m === "object" && "role" in m && (m.role === "user" || m.role === "assistant")) {
      if ("text" in m && m.text) out.push({ role: m.role, content: m.text });
    } else if (m && typeof m === "object" && "role" in m && m.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: "toolId" in m ? m.toolId : "",
        content: "content" in m ? m.content : "",
      });
    }
  }
  for (const m of history) {
    if (m && typeof m === "object" && "role" in m && m.role === "assistant" && "toolCalls" in m && Array.isArray(m.toolCalls) && m.toolCalls.length) {
      out.push({
        role: "assistant",
        content: "text" in m ? m.text : null,
        tool_calls: m.toolCalls.map((t: { id: string; name: string; args: Record<string, unknown> }) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: JSON.stringify(t.args) },
        })),
      });
    }
  }
  return out;
}

export function classifyError(error: unknown, provider: string): AppError {
  const appError = AppError.fromUnknown(error, ErrorCode.PROVIDER_UNAVAILABLE, provider);
  
  if (error instanceof Response) {
    if (error.status === 401 || error.status === 403) {
      return new AppError(ErrorCode.AUTH_FAILED, `Authentication failed: ${error.statusText}`, { 
        statusCode: error.status, 
        provider,
        retryable: false 
      });
    }
    if (error.status === 429) {
      return new AppError(ErrorCode.RATE_LIMITED, `Rate limited: ${error.statusText}`, { 
        statusCode: error.status, 
        provider,
        retryable: true 
      });
    }
    if (error.status >= 500) {
      return new AppError(ErrorCode.PROVIDER_UNAVAILABLE, `Server error: ${error.status}`, { 
        statusCode: error.status, 
        provider,
        retryable: true 
      });
    }
    return new AppError(ErrorCode.INVALID_REQUEST, `HTTP ${error.status}: ${error.statusText}`, { 
      statusCode: error.status, 
      provider,
      retryable: false 
    });
  }
  
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("fetch") || msg.includes("network") || msg.includes("econnrefused")) {
      return new AppError(ErrorCode.NETWORK_ERROR, error.message, { provider, cause: error });
    }
    if (msg.includes("timeout") || error.name === "AbortError") {
      return new AppError(ErrorCode.CONNECTION_TIMEOUT, error.message, { provider, cause: error });
    }
    if (msg.includes("context length") || msg.includes("token limit")) {
      return new AppError(ErrorCode.CONTEXT_LENGTH_EXCEEDED, error.message, { provider, cause: error, retryable: false });
    }
    if (msg.includes("quota") || msg.includes("billing")) {
      return new AppError(ErrorCode.QUOTA_EXCEEDED, error.message, { provider, cause: error, retryable: false });
    }
  }
  
  return appError;
}

export async function updateProviderHealth(provider: string, healthy: boolean, latencyMs?: number, error?: string): Promise<void> {
  const config = getConfig();
  const health = config.providerHealth?.[provider] || { healthy: true, consecutiveFailures: 0 };
  
  health.lastCheck = new Date().toISOString();
  health.healthy = healthy;
  if (latencyMs !== undefined) health.latencyMs = latencyMs;
  if (error) health.error = error;
  
  if (healthy) {
    health.consecutiveFailures = 0;
  } else {
    health.consecutiveFailures += 1;
  }
  
  const updatedHealth = { ...config.providerHealth, [provider]: health };
  updateConfig({ providerHealth: updatedHealth });
}

export function getFallbackChain(): string[] {
  const config = getConfig();
  const fallback = config.fallback || DEFAULT_FALLBACK_CONFIG;
  const availableProviders = Object.keys(FREE_PROVIDERS);
  
  if (fallback.mode === "none") {
    return [config.provider || "nvidia"];
  }
  
  if (fallback.mode === "manual") {
    return fallback.priority.filter(p => availableProviders.includes(p));
  }
  
  // Auto mode: prioritize by health + latency
  const health = config.providerHealth || {};
  const scoredProviders = availableProviders
    .map(p => {
      const h = health[p];
      const score = h?.healthy ? (h.latencyMs || 1000) : 999999;
      return { provider: p, score };
    })
    .sort((a, b) => a.score - b.score)
    .map(x => x.provider);
  
  return scoredProviders;
}