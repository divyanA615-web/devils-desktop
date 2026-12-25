import { ipcMain, dialog, shell } from "electron";
import type { AppConfig, MCPTool, DDApi, DDApiEvent } from "../shared/types.js";
import { getConfig, updateConfig, loadConfig, saveConfig, stepLimit, modeKey, AUDIT_PATH, CONFIG_DIR } from "./config.js";
import { startServer, stopServer, listFlattenedTools, stopAllServers, getMCPClients } from "./mcp.js";
import { runTask, resetTask, isBusy, getHistory, setHistory } from "./tasks.js";
import {
  configured as cloudConfigured,
  authStatus,
  authRequestOtp,
  authVerifyOtp,
  authSignOut,
  convList,
  convCreate,
  convRename,
  convDelete,
  msgAppend,
  msgList,
  tasksList,
  taskCreate,
  taskUpdate,
  taskDelete,
  dueTasks,
  markTaskRun,
  auditAppend,
  auditList,
  searchConversations,
  init as cloudInit,
} from "./supabase.js";
import { testProvider } from "./providers.js";
import {
  processAndStoreDocument,
  listDocuments,
  deleteDocument,
  searchSimilarChunks,
  getEmbeddingProvider,
} from "./documents.js";
import { AppError, ErrorCode } from "../shared/errors.js";
import { FREE_PROVIDERS } from "../shared/config.js";
import * as fs from "fs";
import * as path from "path";

let win: Electron.BrowserWindow | null = null;
let cloudInitialized = false;

export function setWindow(w: Electron.BrowserWindow): void {
  win = w;
}

export function send(type: string, payload: Record<string, unknown>): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send("dd:event", { type, ...payload });
  }
}

export function audit(event: string, details?: Record<string, unknown>): void {
  const payload = details || {};
  const line = JSON.stringify(Object.assign({ ts: new Date().toISOString(), event }, payload));
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_PATH, line + "\n", "utf8");
  } catch {
    // best effort
  }
  // Cloud dual-write (fire-and-forget; no-op when not signed in)
  auditAppend(event, payload).catch(() => {});
  send("audit", { ts: line });
}

function cloudGuard<T>(fn: () => Promise<T>): Promise<{ ok: boolean; data?: T; error?: string }> {
  return fn()
    .then((data) => ({ ok: true, data }))
    .catch((e) => ({ ok: false, error: String(e && (e as Error).message) }));
}

export function registerIpc(): void {
  if (!cloudInitialized) {
    cloudInit(() => getConfig(), saveConfig);
    cloudInitialized = true;
  }

  ipcMain.handle("dd:settings:get", (): AppConfig => getConfig());

  ipcMain.handle("dd:settings:set", (_e, patch: Partial<AppConfig>): AppConfig => {
    return updateConfig(patch);
  });

  ipcMain.handle("dd:mcp:start", async (_e, name: string) => {
    try {
      await startServer(name);
      return { ok: true };
    } catch (e) {
      audit("mcp_error", { server: name, error: String(e && (e as Error).message) });
      send("mcp", { name, status: "error" });
      return { ok: false, error: String(e && (e as Error).message) };
    }
  });

  ipcMain.handle("dd:mcp:stop", async (_e, name: string) => {
    await stopServer(name);
    return { ok: true };
  });

  ipcMain.handle("dd:mcp:restart", async (_e, name: string) => {
    try {
      await stopServer(name);
      await startServer(name);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e && (e as Error).message) };
    }
  });

  ipcMain.handle("dd:mcp:startAll", async () => {
    const config = getConfig();
    const results: Record<string, boolean | string> = {};
    for (const name of Object.keys(config.mcpServers || {})) {
      try {
        await startServer(name);
        results[name] = true;
      } catch (e) {
        results[name] = String(e && (e as Error).message);
      }
    }
    return results;
  });

  ipcMain.handle("dd:mcp:status", () => {
    const config = getConfig();
    const status: Record<string, string> = {};
    for (const name of Object.keys(config.mcpServers || {})) {
      status[name] = getMCPClients().has(name) ? "running" : "stopped";
    }
    return status;
  });

  ipcMain.handle("dd:task:run", async (_e, text: string) => {
    runTask(text);
    return { started: true };
  });

  ipcMain.handle("dd:task:reset", () => {
    resetTask();
    return { ok: true };
  });

  ipcMain.handle("dd:tools:list", () => listFlattenedTools());

  ipcMain.handle("dd:providers:catalog", () => {
    return Object.entries(FREE_PROVIDERS).map(([id, info]) => ({
      id,
      label: info.label,
      format: info.format,
      defaultModel: info.defaultModel,
      models: [...info.models],
      baseUrl: info.baseUrl,
      authHeader: info.authHeader,
      authPrefix: info.authPrefix,
    }));
  });

  ipcMain.handle("dd:providers:test", async (_e, testReq: { provider: string; apiKey: string; baseUrl: string; model: string }) => {
    return testProvider(testReq);
  });

  ipcMain.handle("dd:db:status", () => cloudGuard(() => authStatus()));

  ipcMain.handle("dd:auth:requestOtp", (_e, email: string) => cloudGuard(() => authRequestOtp(email)));

  ipcMain.handle("dd:auth:verifyOtp", (_e, req: { email: string; code: string }) =>
    cloudGuard(() => authVerifyOtp(req.email, req.code))
  );

  ipcMain.handle("dd:auth:signOut", () => cloudGuard(() => authSignOut()));

  ipcMain.handle("dd:conv:list", () => cloudGuard(() => convList()));

  ipcMain.handle("dd:conv:create", (_e, title: string) => cloudGuard(() => convCreate(title)));

  ipcMain.handle("dd:conv:rename", (_e, req: { id: string; title: string }) =>
    cloudGuard(() => convRename(req.id, req.title))
  );

  ipcMain.handle("dd:conv:delete", (_e, id: string) => cloudGuard(() => convDelete(id)));

  ipcMain.handle("dd:conv:search", (_e, payload: { query: string; limit?: number }) => cloudGuard(async () => {
    const status = await authStatus();
    if (!status.signedIn) throw new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in");
    return searchConversations(status.userId!, payload.query, payload.limit || 20);
  }));

  ipcMain.handle("dd:msg:append", (_e, req: { conversationId: string; kind: string; payload: unknown }) =>
    cloudGuard(() => msgAppend(req.conversationId, req.kind, req.payload))
  );

  ipcMain.handle("dd:msg:list", (_e, conversationId: string) => cloudGuard(() => msgList(conversationId)));

  ipcMain.handle("dd:tasks:list", () => cloudGuard(() => tasksList()));

  ipcMain.handle("dd:tasks:create", (_e, req: { goal: string; intervalMinutes: number }) =>
    cloudGuard(() => taskCreate(req.goal, req.intervalMinutes))
  );

  ipcMain.handle("dd:tasks:update", (_e, req: { id: string; enabled?: boolean; goal?: string; intervalMinutes?: number }) =>
    cloudGuard(() => taskUpdate(req.id, req))
  );

  ipcMain.handle("dd:tasks:delete", (_e, id: string) => cloudGuard(() => taskDelete(id)));

  ipcMain.handle("dd:audit:cloud", (_e, limit: number) => cloudGuard(() => auditList(limit)));

  ipcMain.handle("dd:audit:read", (_e, limit: number) => {
    try {
      const raw = fs.readFileSync(AUDIT_PATH, "utf8");
      const lines = raw.trim().split("\n").filter(Boolean);
      return lines.slice(-(limit || 200));
    } catch {
      return [];
    }
  });

  ipcMain.handle("dd:open:data", () => {
    shell.openPath(CONFIG_DIR);
    return { ok: true };
  });

  ipcMain.handle("dd:open:external", async (_e, rawUrl: string) => {
    try {
      const url = new URL(String(rawUrl));
      if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false };
      await shell.openExternal(url.toString());
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  // Image generation
  ipcMain.handle("dd:image:generate", async (_e, payload: { provider: string; model: string; prompt: string; size?: string; baseUrl?: string }) => {
    return cloudGuard(async () => {
      const config = getConfig();
      const pId = payload.provider || config.provider || "nvidia";
      const info = FREE_PROVIDERS[pId];
      if (!info) return { ok: false, error: "Unknown provider: " + pId };
      const p = config.providers[pId] || {};
      const apiKey = p.apiKey || "";
      const baseUrl = (payload.baseUrl || p.baseUrl || info.baseUrl).replace(/\/+$/, "");
      const model = payload.model || p.model || info.defaultModel;
      const prompt = payload.prompt || "";
      const size = payload.size || "1024x1024";

      if (!prompt) throw new Error("Prompt is required");

      if (info.format === "anthropic" || info.format === "ollama") {
        throw new Error("Image generation not supported for " + info.format + " provider");
      }

      const headers: Record<string, string> = { "content-type": "application/json" };
      if (apiKey) headers[info.authHeader] = info.authPrefix + apiKey;

      const url = baseUrl + "/images/generations";
      const body = { model, prompt, n: 1, size };

      const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
      const data = (await res.json()) as { data?: Array<{ b64_json?: string; url?: string }> };
      if (!res.ok) {
        throw new Error(pId + " image generation error " + res.status + ": " + JSON.stringify(data));
      }

      const images: Array<{ kind: "b64"; data: string } | { kind: "url"; url: string }> = [];
      const dataArray = data.data || [];
      for (const item of dataArray) {
        if (item.b64_json) {
          images.push({ kind: "b64", data: item.b64_json });
        } else if (item.url) {
          images.push({ kind: "url", url: item.url });
        }
      }
      return { images };
    });
  });

  // Open native file picker for document upload (returns a real filesystem path)
  ipcMain.handle("dd:doc:pick", async () => {
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      title: "Choose a document to index",
      properties: ["openFile"],
      filters: [
        { name: "Documents", extensions: ["pdf", "docx", "csv", "md", "markdown", "txt", "json"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = res.filePaths[0];
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const mimeByExt: Record<string, string> = {
      pdf: "application/pdf",
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      csv: "text/csv",
      md: "text/markdown",
      markdown: "text/markdown",
      txt: "text/plain",
      json: "application/json",
    };
    return {
      filePath,
      name: path.basename(filePath),
      mimeType: mimeByExt[ext] || "application/octet-stream",
    };
  });

  // Document upload
  ipcMain.handle("dd:doc:upload", async (_e, payload: { filePath: string; mimeType: string }) => {
    return cloudGuard(async () => {
      const config = getConfig();
      const status = await authStatus();
      if (!status.signedIn) throw new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in");
      const userId = status.userId!;
      const document = await processAndStoreDocument(userId, payload.filePath, payload.mimeType);
      return document;
    });
  });

  // Document list
  ipcMain.handle("dd:doc:list", () => cloudGuard(async () => {
    const config = getConfig();
    const status = await authStatus();
    if (!status.signedIn) throw new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in");
    return listDocuments(status.userId!);
  }));

  // Document delete
  ipcMain.handle("dd:doc:delete", (_e, id: string) => cloudGuard(async () => {
    const config = getConfig();
    const status = await authStatus();
    if (!status.signedIn) throw new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in");
    await deleteDocument(id);
    return { ok: true };
  }));

  // Document search (RAG)
  ipcMain.handle("dd:doc:search", (_e, payload: { query: string; limit?: number; threshold?: number }) => cloudGuard(async () => {
    const config = getConfig();
    const status = await authStatus();
    if (!status.signedIn) throw new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in");
    
    const embeddingProvider = getEmbeddingProvider();
    if (!embeddingProvider) {
      throw new AppError(ErrorCode.PROVIDER_UNAVAILABLE, "No embedding provider configured");
    }
    
    const embeddings = await embeddingProvider.generate([payload.query]);
    if (!embeddings.length || !embeddings[0].length) {
      throw new AppError(ErrorCode.PROVIDER_UNAVAILABLE, "Failed to generate query embedding");
    }
    
    const results = await searchSimilarChunks(
      status.userId!,
      embeddings[0],
      payload.limit || 5,
      payload.threshold || 0.7
    );
    return results;
  }));
}

// Scheduled agent tasks: check every 60s while the app is open
export function startTaskScheduler(): void {
  setInterval(async () => {
    try {
      const due = await dueTasks();
      for (const t of due) {
        if (isBusy()) break; // one task at a time; re-checked next tick
        await markTaskRun(t.id, t.interval_minutes);
        audit("scheduled_task_start", { id: t.id, goal: String(t.goal).slice(0, 200) });
        runTask(t.goal);
      }
    } catch {
      // best effort
    }
  }, 60000);
}