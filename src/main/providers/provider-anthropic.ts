import type { ProviderResponse } from "./provider-types.js";
import { FREE_PROVIDERS } from "../../shared/config.js";
import { getConfig } from "../config.js";
import { classifyError, updateProviderHealth } from "./provider-types.js";

export async function callAnthropic(
  messages: unknown[],
  tools: unknown[],
  apiKey: string,
  baseUrl: string,
  model: string,
  systemPrompt: string
): Promise<ProviderResponse> {
  const anthMessages: unknown[] = [];
  for (const m of messages) {
    if (m && typeof m === "object" && "role" in m) {
      if (m.role === "user") {
        anthMessages.push({ role: "user", content: "text" in m ? m.text : "" });
      } else if (m.role === "assistant") {
        if ("toolCalls" in m && Array.isArray(m.toolCalls) && m.toolCalls.length) {
          const blocks = [];
          if ("text" in m && m.text) blocks.push({ type: "text", text: m.text });
          for (const t of m.toolCalls) {
            blocks.push({ type: "tool_use", id: t.id, name: t.name, input: t.args || {} });
          }
          anthMessages.push({ role: "assistant", content: blocks });
        } else if ("text" in m && m.text) {
          anthMessages.push({ role: "assistant", content: m.text });
        }
      } else if (m.role === "tool") {
        const last = anthMessages[anthMessages.length - 1];
        const block = { type: "tool_result", tool_use_id: "toolId" in m ? m.toolId : "", content: "content" in m ? m.content : "" };
        if (last && typeof last === "object" && "role" in last && last.role === "user" && Array.isArray(last.content)) {
          (last.content as unknown[]).push(block);
        } else {
          anthMessages.push({ role: "user", content: [block] });
        }
      }
    }
  }
  const body = {
    model,
    max_tokens: 4096,
    system: systemPrompt,
    messages: anthMessages,
  };
  if (tools.length) {
    (body as Record<string, unknown>).tools = tools.map((t) => ({
      name: "name" in t ? t.name : "",
      description: "description" in t ? t.description : "",
      input_schema: "schema" in t ? t.schema : { type: "object" },
    }));
  }
  const res = await fetch(baseUrl + "/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw classifyError(res, "anthropic");
  }
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  let text = "";
  for (const block of data.content || []) {
    if (block.type === "text") text += block.text;
    if (block.type === "tool_use") {
      toolCalls.push({ id: block.id, name: block.name, args: block.input });
    }
  }
  return { text, toolCalls };
}