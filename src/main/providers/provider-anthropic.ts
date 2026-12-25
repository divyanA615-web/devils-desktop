import type { ProviderResponse } from "./provider-types.js";
import { classifyError } from "./provider-types.js";

interface ChatMsg {
  role?: string;
  text?: string;
  toolId?: string;
  content?: string;
  toolCalls?: Array<{ id: string; name: string; args?: Record<string, unknown> }>;
}

interface AnthropicBlock {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

export async function callAnthropic(
  messages: unknown[],
  tools: unknown[],
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string
): Promise<ProviderResponse> {
  const anthMessages: unknown[] = [];
  for (const raw of messages) {
    const m = raw as ChatMsg;
    if (!m || typeof m !== "object") continue;
    if (m.role === "user") {
      anthMessages.push({ role: "user", content: m.text || "" });
    } else if (m.role === "assistant") {
      if (Array.isArray(m.toolCalls) && m.toolCalls.length) {
        const blocks: Array<Record<string, unknown>> = [];
        if (m.text) blocks.push({ type: "text", text: m.text });
        for (const t of m.toolCalls) {
          blocks.push({ type: "tool_use", id: t.id, name: t.name, input: t.args || {} });
        }
        anthMessages.push({ role: "assistant", content: blocks });
      } else if (m.text) {
        anthMessages.push({ role: "assistant", content: m.text });
      }
    } else if (m.role === "tool") {
      const last = anthMessages[anthMessages.length - 1] as { role?: string; content?: unknown } | undefined;
      const block = { type: "tool_result", tool_use_id: m.toolId || "", content: m.content || "" };
      if (last && last.role === "user" && Array.isArray(last.content)) {
        (last.content as unknown[]).push(block);
      } else {
        anthMessages.push({ role: "user", content: [block] });
      }
    }
  }
  const body: Record<string, unknown> = {
    model,
    max_tokens: 4096,
    system: systemPrompt,
    messages: anthMessages,
  };
  if (tools.length) {
    body.tools = (tools as Array<Record<string, unknown>>).map((t) => ({
      name: typeof t.name === "string" ? t.name : "",
      description: typeof t.description === "string" ? t.description : "",
      input_schema: t.schema || { type: "object" },
    }));
  }
  const res = await fetch(baseUrl.replace(/\/+$/, "") + "/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw classifyError(res, "anthropic");
  }
  const data = (await res.json()) as { content?: AnthropicBlock[] };
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  let text = "";
  for (const block of data.content || []) {
    if (block.type === "text" && typeof block.text === "string") text += block.text;
    if (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") {
      toolCalls.push({ id: block.id, name: block.name, args: block.input || {} });
    }
  }
  return { text, toolCalls };
}
