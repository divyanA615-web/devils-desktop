import type { ProviderResponse } from "./provider-types.js";
import { classifyError } from "./provider-types.js";

interface ChatMsg {
  role?: string;
  text?: string;
  toolId?: string;
  content?: string;
}

interface OpenAIToolCall {
  id?: string;
  index?: number;
  function?: { name?: string; arguments?: string };
}

interface OpenAIResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: OpenAIToolCall[];
    };
  }>;
}

function buildMessages(messages: unknown[], systemPrompt: string): unknown[] {
  const oaMessages: unknown[] = [];
  if (systemPrompt) oaMessages.push({ role: "system", content: systemPrompt });
  for (const raw of messages) {
    const m = raw as ChatMsg;
    if (!m || typeof m !== "object") continue;
    if (m.role === "user" || m.role === "assistant") {
      oaMessages.push({ role: m.role, content: m.text || "" });
    } else if (m.role === "tool") {
      oaMessages.push({ role: "tool", tool_call_id: m.toolId || "", content: m.content || "" });
    }
  }
  return oaMessages;
}

function buildTools(tools: unknown[]): unknown[] {
  return (tools as Array<Record<string, unknown>>).map((t) => ({
    type: "function",
    function: {
      name: typeof t.name === "string" ? t.name : "",
      description: typeof t.description === "string" ? t.description : "",
      parameters: t.schema || { type: "object" },
    },
  }));
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string" && raw) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

export async function callOpenAI(
  messages: unknown[],
  tools: unknown[],
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string
): Promise<ProviderResponse> {
  const body: Record<string, unknown> = {
    model,
    messages: buildMessages(messages, systemPrompt),
    temperature: 0.7,
    stream: false,
  };
  if (tools.length) body.tools = buildTools(tools);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (apiKey) headers["authorization"] = "Bearer " + apiKey;
  const res = await fetch(baseUrl.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw classifyError(res, "openai");
  }
  const data = (await res.json()) as OpenAIResponse;
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  for (const tc of msg?.tool_calls || []) {
    toolCalls.push({
      id: tc.id || "tc_" + Math.random().toString(36).slice(2),
      name: tc.function?.name || "",
      args: parseArgs(tc.function?.arguments),
    });
  }
  return { text: msg?.content || "", toolCalls };
}

export async function callOpenAIStream(
  messages: unknown[],
  tools: unknown[],
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string,
  onChunk: (chunk: string) => void
): Promise<{ text: string; toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> }> {
  const body: Record<string, unknown> = {
    model,
    messages: buildMessages(messages, systemPrompt),
    temperature: 0.7,
    stream: true,
  };
  if (tools.length) body.tools = buildTools(tools);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "text/event-stream",
    "cache-control": "no-cache",
  };
  if (apiKey) headers["authorization"] = "Bearer " + apiKey;
  const res = await fetch(baseUrl.replace(/\/+$/, "") + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw classifyError(res, "openai");
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body");
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  const toolCallIndex: Record<number, { id: string; name: string; args: string }> = {};
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx;
      while ((newlineIdx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        let chunk: OpenAIResponse & { choices?: Array<{ delta?: { content?: string; tool_calls?: OpenAIToolCall[] } }> };
        try {
          chunk = JSON.parse(payload) as typeof chunk;
        } catch {
          continue;
        }
        const choice = chunk.choices && chunk.choices[0];
        if (!choice) continue;
        const delta = choice.delta || {};
        if (delta.content) {
          fullText += delta.content;
          onChunk(delta.content);
        }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index != null ? tc.index : 0;
            if (!toolCallIndex[idx]) {
              toolCallIndex[idx] = { id: tc.id || "tc_" + idx, name: tc.function?.name || "", args: "" };
            }
            const entry = toolCallIndex[idx];
            if (tc.function && tc.function.name && !entry.name) entry.name = tc.function.name;
            if (tc.function && tc.function.arguments) entry.args += tc.function.arguments;
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  const toolCalls = Object.keys(toolCallIndex)
    .map((k) => Number(k))
    .sort((a, b) => a - b)
    .map((idx) => {
      const entry = toolCallIndex[idx];
      return { id: entry.id, name: entry.name, args: parseArgs(entry.args) };
    });
  return { text: fullText, toolCalls };
}
