import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { AppConfig } from "../shared/config.js";
import type { MCPTool } from "../shared/types.js";
import { getConfig } from "./config.js";
import { audit, send } from "./ipc.js";
import { AppError, ErrorCode } from "../shared/errors.js";

const mcpClients = new Map<string, Client>();

function sanitize(name: string): string {
  return String(name).replace(/[^A-Za-z0-9_-]/g, "_");
}

function serializeToolResult(result: unknown): string {
  if (!result) return "";
  let text = "";
  if (Array.isArray((result as { content?: unknown[] }).content)) {
    for (const block of (result as { content: unknown[] }).content) {
      if (block && typeof block === "object" && "type" in block && block.type === "text" && "text" in block) {
        text += String(block.text) + "\n";
      } else {
        text += "[" + ((block && typeof block === "object" && "type" in block ? String(block.type) : "unknown")) + " block]\n";
      }
    }
  }
  if (result && typeof result === "object" && "isError" in result && result.isError) {
    text = "[tool error] " + text;
  }
  text = text.trim();
  if (text.length > 8000) {
    text = text.slice(0, 8000) + "\n[truncated]";
  }
  return text;
}

export async function startServer(name: string): Promise<MCPTool[]> {
  const config = getConfig();
  const spec = config.mcpServers?.[name];
  if (!spec || !spec.command) {
    throw new Error("No config for MCP server: " + name);
  }
  if (mcpClients.has(name)) await stopServer(name);

  const transport = new StdioClientTransport({
    command: spec.command,
    args: spec.args || [],
    env: spec.env ? { ...spec.env } : undefined,
  });
  const client = new Client({
    name: "devils-desktop",
    version: "0.1.0",
  });
  await client.connect(transport);
  const toolsResp = await client.listTools();
  mcpClients.set(name, client);
  const tools: MCPTool[] = (toolsResp.tools || []).map((t) => ({
    exposedName: sanitize(name) + "__" + sanitize(t.name),
    server: name,
    methodName: t.name,
    description: t.description || "",
    schema: t.inputSchema || { type: "object" },
  }));
  audit("mcp_started", { server: name, tools: tools.length });
  send("mcp", { name, status: "running", tools });
  return tools;
}

export async function stopServer(name: string): Promise<void> {
  const client = mcpClients.get(name);
  if (!client) return;
  mcpClients.delete(name);
  try {
    await client.close();
  } catch {
    // ignore
  }
  audit("mcp_stopped", { server: name });
  send("mcp", { name, status: "stopped", tools: [] });
}

export async function listFlattenedTools(): Promise<MCPTool[]> {
  const out: MCPTool[] = [];
  for (const [serverName, client] of mcpClients) {
    try {
      const resp = await client.listTools();
      for (const t of resp.tools || []) {
        out.push({
          exposedName: sanitize(serverName) + "__" + sanitize(t.name),
          server: serverName,
          methodName: t.name,
          description: t.description || "",
          schema: t.inputSchema || { type: "object" },
        });
      }
    } catch (e) {
      audit("mcp_list_tools_error", {
        server: serverName,
        error: String(e && (e as Error).message),
      });
    }
  }
  return out;
}

export async function runTool(entry: Pick<MCPTool, "exposedName" | "args">, timeoutMs: number = 30000): Promise<string> {
  const idx = entry.exposedName.indexOf("__");
  const serverName = entry.exposedName.slice(0, idx);
  const methodName = entry.exposedName.slice(idx + 2);
  const client = mcpClients.get(serverName);
  if (!client) {
    const error = new AppError(ErrorCode.MCP_SERVER_ERROR, `MCP server not running: ${serverName}`, { 
      provider: "mcp", 
      details: { server: serverName }
    });
    audit("tool_error", { name: entry.exposedName, error: error.toJSON() });
    send("tool_error", { name: entry.exposedName, error: error.toJSON() });
    return "[tool error] " + error.message;
  }
  const args = entry.args || {};
  let allowed = true;
  const config = getConfig();
  if (config.modes.accountable && !config.modes.godmod) {
    // Note: confirmToolCall is handled in main process via dialog
    // This will be implemented in ipc.ts
    allowed = true; // placeholder - actual confirmation via IPC
  }
  if (!allowed) {
    const error = new AppError(ErrorCode.TOOL_EXECUTION_FAILED, "User denied tool execution", { 
      provider: "mcp",
      retryable: false,
      details: { server: serverName, tool: methodName }
    });
    audit("tool_denied", { name: entry.exposedName, args, error: error.toJSON() });
    send("tool_error", { name: entry.exposedName, error: error.toJSON() });
    return "User denied tool execution.";
  }
  audit("tool_call", { name: entry.exposedName, args });
  send("tool_call", { name: entry.exposedName, args });
  try {
    // Create a promise that rejects after timeout
    const toolPromise = client.callTool({
      name: methodName,
      arguments: args,
    });
    
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new AppError(ErrorCode.TOOL_TIMEOUT, `Tool execution timed out after ${timeoutMs}ms`, {
          provider: "mcp",
          details: { server: serverName, tool: methodName, timeoutMs }
        }));
      }, timeoutMs);
    });
    
    const result = await Promise.race([toolPromise, timeoutPromise]);
    const content = serializeToolResult(result);
    audit("tool_result", { name: entry.exposedName, content });
    send("tool_result", { name: entry.exposedName, content });
    return content;
  } catch (e) {
    const appError = e instanceof AppError ? e : new AppError(
      ErrorCode.TOOL_EXECUTION_FAILED, 
      String(e && (e as Error).message),
      { provider: "mcp", cause: e as Error }
    );
    const content = "[tool error] " + appError.message;
    audit("tool_result", { name: entry.exposedName, content, error: true, errorDetails: appError.toJSON() });
    send("tool_error", { name: entry.exposedName, error: appError.toJSON() });
    return content;
  }
}

export function getMCPClients(): Map<string, Client> {
  return mcpClients;
}

export async function stopAllServers(): Promise<void> {
  for (const name of Array.from(mcpClients.keys())) {
    try {
      await stopServer(name);
    } catch {
      // ignore
    }
  }
}