// Main providers module - re-exports all provider functionality

export { toNvidiaMessages } from "./providers/provider-types.js";
export { callAnthropic } from "./providers/provider-anthropic.js";
export { callOllama } from "./providers/provider-ollama.js";
export { callOpenAI, callOpenAIStream } from "./providers/provider-openai.js";
export { callProviderWithFallback } from "./providers/provider-fallback.js";
export { testProvider } from "./providers/provider-test.js";

// Main entry points
import { callProviderWithFallback } from "./providers/provider-fallback.js";

export async function callProvider(
  messages: unknown[],
  tools: unknown[],
  onChunk?: (chunk: string) => void
): Promise<{ text: string; toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> }> {
  return callProviderWithFallback(messages, tools, onChunk);
}

export async function callProviderStream(
  messages: unknown[],
  tools: unknown[],
  onChunk: (chunk: string) => void
): Promise<{ text: string; toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> }> {
  return callProviderWithFallback(messages, tools, onChunk);
}