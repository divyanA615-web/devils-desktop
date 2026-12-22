import type { ProviderResponse } from "./provider-types.js";
import { getConfig } from "../config.js";
import { classifyError, updateProviderHealth } from "./provider-types.js";

export async function callOpenAI(
  messages: unknown[],
  tools: unknown[],
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string
): Promise<ProviderResponse> {
  const oaMessages: unknown[] = [];
  if (systemPrompt) oaMessages.push({ role: "system", content: systemPrompt });
  for (const m of messages) {
    if (m && typeof m === "object" && "role" in m) {
      if (m.role === "user" || m.role === "assistant") {
        oaMessages.push({ role: m.role, content: "text" in m ? m.text : "" });
      } else if (m.role === "tool") {
        oaMessages.push({ role: "tool", tool_call_id: "toolId" in m ? m.toolId : "", content: "content" in m ? m.content : "" });
      }
    }
  }
  const body = {
    model,
    messages: oaMessages,
    temperature: 0.7,
    stream: false,
  };
  if (tools.length) {
    (body as Record<string, unknown>).tools = tools.map((t) => ({
      type: "function",
      function: { name: "name" in t ? t.name : "", description: "description" in t ? t.description : "", parameters: "schema" in t ? t.schema : { type: "object" } },
    }));
  }
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (apiKey) {
    headers["authorization"] = "Bearer " + apiKey;
  }
  const res = await fetch(baseUrl + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw classifyError(res, "openai");
  }
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  for (const tc of (msg && msg.tool_calls) || []) {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(tc.function.arguments || "{}");
    } catch {
      args = {};
    }
    toolCalls.push({ id: tc.id, name: tc.function.name, args });
  }
  return { text: (msg && msg.content) || "", toolCalls };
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
  const oaMessages: unknown[] = [];
  if (systemPrompt) oaMessages.push({ role: "system", content: systemPrompt });
  for (const m of messages) {
    if (m && typeof m === "object" && "role" in m) {
      if (m.role === "user" || m.role === "assistant") {
        oaMessages.push({ role: m.role, content: "text" in m ? m.text : "" });
      } else if (m.role === "tool") {
        oaMessages.push({ role: "tool", tool_call_id: "toolId" in m ? m.toolId : "", content: "content" in m ? m.content : "" });
      }
    }
  }
  const body = {
    model,
    messages: oaMessages,
    temperature: 0.7,
    stream: true,
  };
  if (tools.length) {
    (body as Record<string, unknown>).tools = tools.map((t) => ({
      type: "function",
      function: { name: "name" in t ? t.name : "", description: "description" in t ? t.description : "", parameters: "schema" in t ? t.schema : { type: "object" } },
    }));
  }
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "text/event-stream",
    "cache-control": "no-cache",
  };
  if (apiKey) {
    headers["authorization"] = "Bearer " + apiKey;
  }
  const res = await fetch(baseUrl + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const error = new Error(`API error ${res.status}: ${errText}`);
    (error as Error & { statusCode?: number }).statusCode = res.status;
    throw classifyError(res, "openai");
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body");
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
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
        let chunk;
        try {
          chunk = JSON.parse(payload);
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
              toolCallIndex[idx] = { id: tc.id, name: tc.function && tc.function.name, args: "" };
              toolCalls.push(toolCallIndex[idx]);
            }
            const entry = toolCallIndex[idx];
            if (tc.function && tc.function.arguments) entry.args += tc.function.arguments;
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  for (const tc of toolCalls) {
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(tc.args || "{}");
    } catch {
      args = {};
    }
    tc.args = args;
  }
  return { text: fullText, toolCalls };
}