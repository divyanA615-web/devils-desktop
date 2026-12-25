import type { ProviderResponse } from "./provider-types.js";
import { classifyError } from "./provider-types.js";

interface ChatMsg {
  role?: string;
  text?: string;
  toolId?: string;
  content?: string;
}

interface OllamaToolCall {
  id?: string;
  function?: { name?: string; arguments?: Record<string, unknown> | string };
}

export async function callOllama(
  messages: unknown[],
  tools: unknown[],
  _apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string
): Promise<ProviderResponse> {
  const ollamaMessages = (messages as ChatMsg[]).map((m) => {
    if (m && m.role === "tool") {
      return { role: "tool", content: m.content || "", tool_call_id: m.toolId || "" };
    }
    return { role: m && m.role ? m.role : "user", content: m && m.text ? m.text : "" };
  });
  const body: Record<string, unknown> = {
    model,
    system: systemPrompt,
    messages: ollamaMessages,
    stream: false,
  };
  if (tools.length) {
    body.tools = (tools as Array<Record<string, unknown>>).map((t) => ({
      type: "function",
      function: {
        name: typeof t.name === "string" ? t.name : "",
        description: typeof t.description === "string" ? t.description : "",
        parameters: t.schema || { type: "object" },
      },
    }));
  }
  const res = await fetch(baseUrl.replace(/\/+$/, "") + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw classifyError(res, "ollama");
  }
  const data = (await res.json()) as { message?: { content?: string; tool_calls?: OllamaToolCall[] } };
  const msg = data.message || {};
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  for (const tc of msg.tool_calls || []) {
    let args: Record<string, unknown> = {};
    if (typeof tc.function?.arguments === "string") {
      try {
        args = JSON.parse(tc.function.arguments);
      } catch {
        args = {};
      }
    } else if (tc.function?.arguments && typeof tc.function.arguments === "object") {
      args = tc.function.arguments;
    }
    toolCalls.push({
      id: tc.id || "tc_" + Math.random().toString(36).slice(2),
      name: tc.function?.name || "",
      args,
    });
  }
  return { text: msg.content || "", toolCalls };
}
