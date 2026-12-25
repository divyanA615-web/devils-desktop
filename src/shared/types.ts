// Shared type definitions for Devil's Desktop

import type { AppConfig, ProviderConfig, SupabaseConfig, MCPEndpoint, ProviderInfo } from "./config.js";

export type Role = "user" | "assistant" | "tool" | "system";

export interface BaseMessage {
  role: Role;
  text?: string;
}

export interface UserMessage extends BaseMessage {
  role: "user";
  text: string;
  image?: string;
}

export interface AssistantMessage extends BaseMessage {
  role: "assistant";
  text?: string;
  toolCalls?: ToolCall[];
  model?: string;
  sources?: Source[];
}

export interface ToolMessage extends BaseMessage {
  role: "tool";
  toolId: string;
  name: string;
  content: string;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface Source {
  name: string;
  content: string;
}

export type ChatMessage = UserMessage | AssistantMessage | ToolMessage;

export interface Conversation {
  id: string;
  title: string;
  model?: string;
  updated_at: string;
  created_at?: string;
}

export interface MCPTool {
  exposedName: string;
  server: string;
  methodName: string;
  description: string;
  schema: Record<string, unknown>;
  /** Runtime tool-call arguments (populated when invoking a tool). */
  args?: Record<string, unknown>;
}

export interface MCPServerStatus {
  name: string;
  status: "running" | "stopped" | "error" | "unknown";
  tools?: MCPTool[];
}

export interface ScheduledTask {
  id: string;
  goal: string;
  interval_minutes: number;
  next_run_at: string;
  last_run_at?: string;
  enabled: boolean;
  created_at: string;
}

// Conversation search types
export interface ConversationSearchResult {
  conversation: Conversation;
  matches: Array<{
    messageIndex: number;
    snippet: string;
    score: number;
  }>;
  score: number;
}

// Document types
export interface Document {
  id: string;
  user_id: string;
  name: string;
  mime_type: string;
  size_bytes: number;
  status: "processing" | "ready" | "error";
  error_message?: string;
  created_at: string;
  updated_at: string;
}

export interface DocumentChunk {
  id: number;
  document_id: string;
  user_id: string;
  chunk_index: number;
  content: string;
  embedding: number[] | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ProcessedDocument {
  document: Omit<Document, "id" | "user_id" | "created_at" | "updated_at">;
  chunks: Array<{
    index: number;
    content: string;
    metadata: Record<string, unknown>;
  }>;
}

export interface ChunkingOptions {
  strategy: "semantic" | "fixed";
  maxTokens: number;
  overlapTokens: number;
}

export interface SearchResult {
  chunk: DocumentChunk;
  similarity: number;
}

export interface AuditEvent {
  event: string;
  details?: Record<string, unknown>;
  ts: string;
}

// IPC Types
export interface IPCPayloads {
  "dd:settings:get": { args: void; return: AppConfig };
  "dd:settings:set": { args: Partial<AppConfig>; return: AppConfig };
  "dd:mcp:start": { args: string; return: { ok: boolean; error?: string } };
  "dd:mcp:stop": { args: string; return: { ok: boolean; error?: string } };
  "dd:mcp:restart": { args: string; return: { ok: boolean; error?: string } };
  "dd:mcp:startAll": { args: void; return: Record<string, boolean | string> };
  "dd:mcp:status": { args: void; return: Record<string, string> };
  "dd:task:run": { args: string; return: { started: boolean } };
  "dd:task:reset": { args: void; return: { ok: boolean; error?: string } };
  "dd:tools:list": { args: void; return: MCPTool[] };
  "dd:providers:catalog": { args: void; return: ProviderInfo[] };
  "dd:providers:test": {
    args: { provider: string; apiKey: string; baseUrl: string; model: string };
    return: { ok: boolean; detail: string };
  };
  "dd:db:status": { args: void; return: { ok: boolean; data?: SupabaseStatus; error?: string } };
  "dd:auth:requestOtp": { args: string; return: { ok: boolean; error?: string } };
  "dd:auth:verifyOtp": { args: { email: string; code: string }; return: { ok: boolean; data?: { signedIn: boolean; email?: string | null }; error?: string } };
  "dd:auth:signOut": { args: void; return: { ok: boolean; error?: string } };
  "dd:conv:list": { args: void; return: { ok: boolean; data: Conversation[] } };
  "dd:conv:create": { args: string; return: { ok: boolean; data?: Conversation; error?: string } };
  "dd:conv:rename": { args: { id: string; title: string }; return: { ok: boolean; error?: string } };
  "dd:conv:delete": { args: string; return: { ok: boolean; error?: string } };
  "dd:msg:append": { args: { conversationId: string; kind: string; payload: unknown }; return: { ok: boolean; error?: string } };
  "dd:msg:list": { args: string; return: { ok: boolean; data?: ChatMessage[]; error?: string } };
  "dd:tasks:list": { args: void; return: { ok: boolean; data?: ScheduledTask[]; error?: string } };
  "dd:tasks:create": { args: { goal: string; intervalMinutes: number }; return: { ok: boolean; data?: ScheduledTask; error?: string } };
  "dd:tasks:update": { args: { id: string; enabled?: boolean; goal?: string; intervalMinutes?: number }; return: { ok: boolean; error?: string } };
  "dd:tasks:delete": { args: string; return: { ok: boolean; error?: string } };
  "dd:audit:cloud": { args: number; return: { ok: boolean; data?: AuditEvent[]; error?: string } };
  "dd:audit:read": { args: number; return: string[] };
  "dd:open:data": { args: void; return: { ok: boolean; error?: string } };
  "dd:open:external": { args: string; return: { ok: boolean; error?: string } };
  "dd:image:generate": { args: { provider: string; model: string; prompt: string; size?: string }; return: { ok: boolean; data?: { images?: Array<{ kind: "b64" | "url"; data?: string; url?: string }>; ok?: boolean; error?: string }; error?: string } };
  /** @returns `{ ok: boolean; ... }` — see DDApi for individual method result shapes */
  "dd:doc:pick": { args: void; return: { filePath: string; name: string; mimeType: string } | null };
  "dd:doc:upload": { args: { filePath: string; mimeType: string }; return: { ok: boolean; data?: Document; error?: string } };
  "dd:doc:list": { args: void; return: { ok: boolean; data?: Document[]; error?: string } };
  "dd:doc:delete": { args: string; return: { ok: boolean; error?: string } };
  "dd:doc:search": { args: { query: string; limit?: number; threshold?: number }; return: { ok: boolean; data?: SearchResult[]; error?: string } };
  "dd:conv:search": { args: { query: string; limit?: number }; return: { ok: boolean; data?: ConversationSearchResult[]; error?: string } };
}

export interface DDApi {
  settingsGet: () => Promise<AppConfig>;
  settingsSet: (settings: Partial<AppConfig>) => Promise<AppConfig>;
  mcpStart: (name: string) => Promise<{ ok: boolean; error?: string }>;
  mcpStop: (name: string) => Promise<{ ok: boolean; error?: string }>;
  mcpRestart: (name: string) => Promise<{ ok: boolean; error?: string }>;
  mcpStartAll: () => Promise<Record<string, boolean | string>>;
  mcpStatus: () => Promise<Record<string, string>>;
  taskRun: (goal: string) => Promise<{ started: boolean }>;
  taskReset: () => Promise<{ ok: boolean; error?: string }>;
  toolsList: () => Promise<MCPTool[]>;
  providersCatalog: () => Promise<ProviderInfo[]>;
  providersTest: (payload: { provider: string; apiKey: string; baseUrl: string; model: string }) => Promise<{ ok: boolean; detail: string }>;
  dbStatus: () => Promise<{ ok: boolean; data?: SupabaseStatus; error?: string }>;
  authRequestOtp: (email: string) => Promise<{ ok: boolean; error?: string }>;
  authVerifyOtp: (payload: { email: string; code: string }) => Promise<{ ok: boolean; data?: { signedIn: boolean; email?: string | null }; error?: string }>;
  authSignOut: () => Promise<{ ok: boolean; error?: string }>;
  convList: () => Promise<{ ok: boolean; data: Conversation[] }>;
  convCreate: (title: string) => Promise<{ ok: boolean; data?: Conversation; error?: string }>;
  convRename: (payload: { id: string; title: string }) => Promise<{ ok: boolean; error?: string }>;
  convDelete: (id: string) => Promise<{ ok: boolean; error?: string }>;
  msgAppend: (payload: { conversationId: string; kind: string; payload: unknown }) => Promise<{ ok: boolean; error?: string }>;
  msgList: (conversationId: string) => Promise<{ ok: boolean; data?: ChatMessage[]; error?: string }>;
  tasksList: () => Promise<{ ok: boolean; data?: ScheduledTask[]; error?: string }>;
  tasksCreate: (payload: { goal: string; intervalMinutes: number }) => Promise<{ ok: boolean; data?: ScheduledTask; error?: string }>;
  tasksUpdate: (payload: { id: string; enabled?: boolean; goal?: string; intervalMinutes?: number }) => Promise<{ ok: boolean; error?: string }>;
  tasksDelete: (id: string) => Promise<{ ok: boolean; error?: string }>;
  auditCloudRead: (limit: number) => Promise<{ ok: boolean; data?: AuditEvent[]; error?: string }>;
  auditRead: (limit: number) => Promise<string[]>;
  openData: (target?: string) => Promise<{ ok: boolean; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  imageGenerate: (payload: { provider: string; model: string; prompt: string; size?: string; baseUrl?: string }) => Promise<{ ok: boolean; data?: { images?: Array<{ kind: "b64" | "url"; data?: string; url?: string }>; ok?: boolean; error?: string }; error?: string }>;
  docUpload: (payload: { filePath: string; mimeType: string }) => Promise<{ ok: boolean; data?: Document; error?: string }>;
  docList: () => Promise<{ ok: boolean; data?: Document[]; error?: string }>;
  docDelete: (id: string) => Promise<{ ok: boolean; error?: string }>;
  docSearch: (payload: { query: string; limit?: number; threshold?: number }) => Promise<{ ok: boolean; data?: SearchResult[]; error?: string }>;
  pickDocument: () => Promise<{ filePath: string; name: string; mimeType: string } | null>;
  convSearch: (payload: { query: string; limit?: number }) => Promise<{ ok: boolean; data?: ConversationSearchResult[]; error?: string }>;
  onEvent: (callback: (event: DDApiEvent) => void) => void;
}

export interface DDApiEvent {
  type: string;
  [key: string]: unknown;
}

export interface SupabaseStatus {
  configured: boolean;
  signedIn: boolean;
  email?: string;
  userId?: string;
  error?: string;
}

export interface WindowWithAPI extends Window {
  ddApi: DDApi;
}

// Re-export from config
export type { AppConfig, ProviderConfig, SupabaseConfig, MCPEndpoint, ProviderInfo } from "./config.js";
export { DEFAULT_CONFIG, FREE_PROVIDERS } from "./config.js";