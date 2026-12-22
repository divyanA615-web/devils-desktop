import type { ProviderResponse } from "./provider-types.js";
import { FREE_PROVIDERS } from "../../shared/config.js";
import { getConfig } from "../config.js";
import { classifyError, updateProviderHealth } from "./provider-types.js";

export async function callOllama(
  messages: unknown[],
  tools: unknown[],
  _apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string
): Promise<ProviderResponse> {
  const ollamaMessages = messages.map((m) => {
    if (m && typeof m === "object" && "role" in m && m.role === "tool") {
      return { role: "tool", content: "content" in m ? m.content : "", tool_call_id: "toolId" in m ? m.toolId : "" };
    }
    return { role: "role" in m ? m.role : "user", content: "text" in m ? m.text : "" };
  });
  const body = {
    model,
    system: systemPrompt,
    messages: ollamaMessages,
    stream: false,
  };
  if (tools.length) {
    (body as Record<string, unknown>).tools = tools.map((t) => ({
      type: "function",
      function: { name: "name" in t ? t.name : "", description: "description" in t ? t.description : "", parameters: "schema" in t ? t.schema : { type: "object" } },
    }));
  }
  const res = await fetch(baseUrl + "/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw classifyError(res, "ollama");
  }
  const msg = data.message || {};
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  for (const tc of (msg.tool_calls || [])) {
    toolCalls.push({ id: tc.id || "tc_" + Math.random().toString(36).slice(2), name: tc.function.name, args: tc.function.arguments || {} });
  }
  return { text: msg.content || "", toolCalls };
}