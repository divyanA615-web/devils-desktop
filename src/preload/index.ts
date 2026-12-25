import { contextBridge, ipcRenderer } from "electron";
import type { DDApi, DDApiEvent } from "../shared/types.js";

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

const ddApi: DDApi = {
  settingsGet: () => invoke("dd:settings:get"),
  settingsSet: (settings) => invoke("dd:settings:set", settings),
  mcpStart: (name) => invoke("dd:mcp:start", name),
  mcpStop: (name) => invoke("dd:mcp:stop", name),
  mcpRestart: (name) => invoke("dd:mcp:restart", name),
  mcpStartAll: () => invoke("dd:mcp:startAll"),
  mcpStatus: () => invoke("dd:mcp:status"),
  taskRun: (goal) => invoke("dd:task:run", goal),
  taskReset: () => invoke("dd:task:reset"),
  toolsList: () => invoke("dd:tools:list"),
  providersCatalog: () => invoke("dd:providers:catalog"),
  providersTest: (payload) => invoke("dd:providers:test", payload),
  dbStatus: () => invoke("dd:db:status"),
  authRequestOtp: (email) => invoke("dd:auth:requestOtp", email),
  authVerifyOtp: (payload) => invoke("dd:auth:verifyOtp", payload),
  authSignOut: () => invoke("dd:auth:signOut"),
  convList: () => invoke("dd:conv:list"),
  convCreate: (title) => invoke("dd:conv:create", title),
  convRename: (payload) => invoke("dd:conv:rename", payload),
  convDelete: (id) => invoke("dd:conv:delete", id),
  msgAppend: (payload) => invoke("dd:msg:append", payload),
  msgList: (conversationId) => invoke("dd:msg:list", conversationId),
  tasksList: () => invoke("dd:tasks:list"),
  tasksCreate: (payload) => invoke("dd:tasks:create", payload),
  tasksUpdate: (payload) => invoke("dd:tasks:update", payload),
  tasksDelete: (id) => invoke("dd:tasks:delete", id),
  auditCloudRead: (limit) => invoke("dd:audit:cloud", limit),
  auditRead: (limit) => invoke("dd:audit:read", limit),
  openData: (target) => invoke("dd:open:data", target),
  openExternal: (url) => invoke("dd:open:external", url),
  imageGenerate: (payload) => invoke("dd:image:generate", payload),
  docUpload: (payload) => invoke("dd:doc:upload", payload),
  docList: () => invoke("dd:doc:list"),
  docDelete: (id) => invoke("dd:doc:delete", id),
  docSearch: (payload) => invoke("dd:doc:search", payload),
  pickDocument: () => invoke("dd:doc:pick"),
  convSearch: (payload) => invoke("dd:conv:search", payload),
  onEvent: (callback: (event: DDApiEvent) => void) => {
    if (typeof callback !== "function") return;
    ipcRenderer.on("dd:event", (_e, payload) => {
      try {
        callback(payload);
      } catch (err) {
        console.error("dd:event handler error", err);
      }
    });
  },
};

contextBridge.exposeInMainWorld("ddApi", ddApi);