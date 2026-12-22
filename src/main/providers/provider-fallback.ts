import { FREE_PROVIDERS } from "../../shared/config.js";
import { getConfig } from "../config.js";
import { withRetry, AppError, ErrorCode, DEFAULT_RETRY_OPTIONS, DEFAULT_FALLBACK_CONFIG } from "../../shared/errors.js";
import { callAnthropic } from "./provider-anthropic.js";
import { callOllama } from "./provider-ollama.js";
import { callOpenAI, callOpenAIStream } from "./provider-openai.js";
import type { ProviderResponse } from "./provider-types.js";
import { updateProviderHealth, getFallbackChain } from "./provider-types.js";

export async function callProviderInternal(
  messages: unknown[], 
  tools: unknown[], 
  provider: string,
  onChunk?: (chunk: string) => void
): Promise<ProviderResponse> {
  const config = getConfig();
  const info = FREE_PROVIDERS[provider];
  const p = config.providers[provider] || {};
  if (!info) throw new AppError(ErrorCode.PROVIDER_UNAVAILABLE, `Unknown provider: ${provider}`, { provider });
  
  const apiKey = p.apiKey || "";
  const baseUrl = p.baseUrl || info.baseUrl;
  const model = p.model || info.defaultModel;
  const systemPrompt = config.systemPrompt || "";
  
  const startTime = Date.now();
  
  try {
    let response: ProviderResponse;
    
    if (info.format === "anthropic") {
      response = await callAnthropic(messages, tools, apiKey, baseUrl, model, systemPrompt);
    } else if (info.format === "ollama") {
      response = await callOllama(messages, tools, apiKey, baseUrl, model, systemPrompt);
    } else {
      // OpenAI-compatible
      if (onChunk) {
        response = await callOpenAIStream(messages, tools, apiKey, baseUrl, model, systemPrompt, onChunk);
      } else {
        response = await callOpenAI(messages, tools, apiKey, baseUrl, model, systemPrompt);
      }
    }
    
    const latency = Date.now() - startTime;
    await updateProviderHealth(provider, true, latency);
    return response;
  } catch (error) {
    const latency = Date.now() - startTime;
    await updateProviderHealth(provider, false, latency, String(error));
    throw error;
  }
}

export async function callProviderWithFallback(
  messages: unknown[],
  tools: unknown[],
  onChunk?: (chunk: string) => void
): Promise<ProviderResponse> {
  const config = getConfig();
  const fallback = config.fallback || DEFAULT_FALLBACK_CONFIG;
  const chain = getFallbackChain();
  
  let lastError: AppError | undefined;
  
  for (let i = 0; i < chain.length; i++) {
    const provider = chain[i];
    const maxRetries = fallback.maxRetriesPerProvider;
    
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const response = await withRetry(
          () => callProviderInternal(messages, tools, provider, onChunk),
          {
            ...DEFAULT_RETRY_OPTIONS,
            maxRetries: 0, // We handle retries manually per provider
            onRetry: (attemptNum, error) => {
              console.warn(`Provider ${provider} retry ${attemptNum}/${maxRetries}:`, error.message);
            }
          }
        );
        
        // Success! If we fell back, log it
        if (i > 0) {
          console.log(`Fell back to provider: ${provider}`);
        }
        return response;
      } catch (error) {
        lastError = error instanceof AppError ? error : new AppError(ErrorCode.PROVIDER_UNAVAILABLE, String(error), { provider });
        
        // If this is the last retry for this provider, try next provider
        if (attempt === maxRetries) {
          console.warn(`Provider ${provider} failed after ${maxRetries + 1} attempts:`, lastError.message);
          break;
        }
      }
    }
  }
  
  // All providers exhausted
  throw lastError || new AppError(ErrorCode.PROVIDER_UNAVAILABLE, "All providers failed", { provider: "fallback" });
}