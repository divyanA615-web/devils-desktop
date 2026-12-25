import type { AppConfig } from "../shared/config.js";
import type { ChatMessage } from "../shared/types.js";
import { getConfig, stepLimit, modeKey, getProviderConfig } from "./config.js";
import { listFlattenedTools, runTool } from "./mcp.js";
import { callProviderStream, toNvidiaMessages, callProviderWithFallback } from "./providers.js";
import { audit, send } from "./ipc.js";
import { AppError, ErrorCode } from "../shared/errors.js";

let busy = false;
let history: ChatMessage[] = [];

function sanitizeJsObject(value: unknown): string {
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export async function runTask(text: string): Promise<void> {
  if (busy) {
    send("error", { message: "A task is already running." });
    return;
  }
  busy = true;
  const limit = stepLimit();
  audit("task_start", { mode: modeKey(), text: String(text).slice(0, 500) });
  history.push({ role: "user", text: String(text) });
  send("assistant_text", { role: "user", text: String(text) });
  try {
    let step = 0;
    while (step < limit) {
      step += 1;
      send("step", { step, limit });
      send("status", { message: "Thinking (step " + step + "/" + limit + ")" });
      const tools = await listFlattenedTools();
      let streamedText = "";
      const resp = await callProviderStream(toNvidiaMessages(history), tools, (chunk) => {
        streamedText += chunk;
        send("assistant_text", { role: "assistant", text: chunk, delta: true });
      });
      if (resp.text && resp.text !== streamedText) {
        send("assistant_text", { role: "assistant", text: resp.text });
      }
      if (!resp.toolCalls.length) {
        history.push({ role: "assistant", text: resp.text });
        audit("task_done", { steps: step });
        send("status", { message: "Done" });
        send("done", { steps: step });
        busy = false;
        return;
      }
      history.push({
        role: "assistant",
        text: resp.text,
        toolCalls: resp.toolCalls,
      });
      for (const tc of resp.toolCalls) {
        const content = await runTool({ exposedName: tc.name, args: tc.args });
        history.push({
          role: "tool",
          toolId: tc.id,
          name: tc.name,
          content: content,
        });
      }
    }
    audit("task_limit", { limit: limit });
    send("error", {
      message: "Step limit reached (" + limit + ") in " + modeKey() + " mode",
    });
  } catch (e) {
    const appError = e instanceof AppError ? e : AppError.fromUnknown(e);
    audit("task_error", { 
      error: appError.message,
      code: appError.code,
      provider: appError.provider,
      retryable: appError.retryable
    });
    send("error", { 
      message: appError.message,
      code: appError.code,
      retryable: appError.retryable
    });
  } finally {
    busy = false;
  }
}

export function resetTask(): void {
  history = [];
  audit("task_reset", {});
}

export function isBusy(): boolean {
  return busy;
}

export function getHistory(): ChatMessage[] {
  return history;
}

export function setHistory(newHistory: ChatMessage[]): void {
  history = newHistory;
}