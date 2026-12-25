// Devils Desktop — Supabase cloud sync (main process).
// Uses the anon/publishable key ONLY; all access is scoped by RLS.
// The refresh token (session) is persisted in the app config via a
// custom auth storage adapter.

import { createClient, SupabaseClient } from "@supabase/supabase-js";
import type { AppConfig } from "../shared/config.js";
import { AppError, ErrorCode, withRetry } from "../shared/errors.js";

let getConfig: () => AppConfig | null = () => null;
let saveConfig: () => void = () => {};

let client: SupabaseClient | null = null;
let clientUrl = "";
let clientKey = "";

export function init(configGetter: () => AppConfig | null, configSaver: () => void) {
  getConfig = configGetter;
  saveConfig = configSaver;
}

function sbConfig() {
  const c = getConfig();
  return (c && c.supabase) || { url: "", anonKey: "", sessionStore: {} };
}

function getClient(): SupabaseClient | null {
  const url = sbConfig().url || "";
  const key = sbConfig().anonKey || "";
  if (!url || !key) {
    client = null;
    return null;
  }
  if (client && clientUrl === url && clientKey === key) {
    return client;
  }

  const storage = {
    getItem: (k: string) => {
      const store = sbConfig().sessionStore || {};
      return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
    },
    setItem: (k: string, v: string) => {
      const c = getConfig();
      if (!c) return;
      c.supabase = c.supabase || { url: "", anonKey: "", sessionStore: {} };
      c.supabase.sessionStore = c.supabase.sessionStore || {};
      c.supabase.sessionStore[k] = String(v);
      saveConfig();
    },
    removeItem: (k: string) => {
      const c = getConfig();
      if (!c) return;
      if (c.supabase && c.supabase.sessionStore) {
        delete c.supabase.sessionStore[k];
        saveConfig();
      }
    },
  };

  client = createClient(url, key, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  clientUrl = url;
  clientKey = key;
  return client;
}

export function configured(): boolean {
  return !!(sbConfig().url && sbConfig().anonKey);
}

export async function authStatus(): Promise<{
  configured: boolean;
  signedIn: boolean;
  email: string | null;
  userId: string | null;
  error?: string;
}> {
  if (!configured()) {
    return { configured: false, signedIn: false, email: null, userId: null };
  }
  const c = getClient();
  if (!c) {
    return { configured: false, signedIn: false, email: null, userId: null };
  }
  try {
    const { data, error } = await c.auth.getSession();
    if (error) {
      return { configured: true, signedIn: false, email: null, userId: null, error: String(error.message) };
    }
    const session = data && data.session;
    if (!session || !session.user) {
      return { configured: true, signedIn: false, email: null, userId: null };
    }
    return {
      configured: true,
      signedIn: true,
      email: session.user.email || null,
      userId: session.user.id || null,
    };
  } catch (e) {
    return { configured: true, signedIn: false, email: null, userId: null, error: String(e && (e as Error).message) };
  }
}

export async function authRequestOtp(email: string): Promise<{ sent: true }> {
  const c = getClient();
  if (!c) throw new Error("Supabase is not configured (URL + anon key required)");
  const { error } = await c.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(error.message);
  return { sent: true };
}

export async function authVerifyOtp(email: string, code: string): Promise<{ signedIn: boolean; email: string | null }> {
  const c = getClient();
  if (!c) throw new Error("Supabase is not configured");
  const { data, error } = await c.auth.verifyOtp({
    email,
    token: String(code || "").trim(),
    type: "email",
  });
  if (error) throw new Error(error.message);
  const session = data && data.session;
  return {
    signedIn: !!(session && session.user),
    email: session && session.user ? session.user.email || null : null,
  };
}

export async function authSignOut(): Promise<{ signedOut: true }> {
  const c = getClient();
  if (!c) return { signedOut: true };
  try {
    await c.auth.signOut();
  } catch {
    // ignore
  }
  return { signedOut: true };
}

async function requireSession(): Promise<SupabaseClient> {
  const c = getClient();
  if (!c) throw new AppError(ErrorCode.CLOUD_NOT_CONFIGURED, "Supabase is not configured");
  const { data, error } = await c.auth.getSession();
  if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
  if (!data || !data.session) throw new AppError(ErrorCode.CLOUD_NOT_SIGNED_IN, "Not signed in", { retryable: false });
  return c;
}

// ---------- conversations ----------

async function withSupabaseRetry<T>(fn: () => Promise<T>): Promise<T> {
  return withRetry(fn, {
    maxRetries: 2,
    baseDelayMs: 500,
    maxDelayMs: 3000,
    backoffMultiplier: 2,
    retryableCodes: [
      ErrorCode.NETWORK_ERROR,
      ErrorCode.CONNECTION_TIMEOUT,
      ErrorCode.CLOUD_SYNC_FAILED,
    ],
  });
}

export async function convList(): Promise<Array<{ id: string; title: string; created_at: string; updated_at: string }>> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { data, error } = await c
      .from("conversations")
      .select("id, title, created_at, updated_at")
      .order("updated_at", { ascending: false })
      .limit(200);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return data || [];
  });
}

export async function convCreate(title: string): Promise<{ id: string; title: string; created_at: string; updated_at: string }> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { data, error } = await c
      .from("conversations")
      .insert({ title: String(title || "New conversation").slice(0, 200) })
      .select("id, title, created_at, updated_at")
      .single();
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return data;
  });
}

export async function convRename(id: string, title: string): Promise<{ ok: true }> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { error } = await c
      .from("conversations")
      .update({ title: String(title || "").slice(0, 200), updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return { ok: true };
  });
}

export async function convDelete(id: string): Promise<{ ok: true }> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { error } = await c.from("conversations").delete().eq("id", id);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return { ok: true };
  });
}

// ---------- messages ----------

export async function msgAppend(conversationId: string, kind: string, payload: unknown): Promise<{ ok: true }> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { error } = await c.from("messages").insert({
      conversation_id: conversationId,
      kind: String(kind || "text"),
      payload: payload || {},
    });
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return { ok: true };
  });
}

export async function msgList(conversationId: string): Promise<unknown[]> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { data, error } = await c
      .from("messages")
      .select("kind, payload, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true })
      .limit(2000);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return (data || []).map((row) => row.payload);
  });
}

// ---------- scheduled tasks ----------

export async function tasksList(): Promise<Array<{
  id: string;
  goal: string;
  interval_minutes: number;
  next_run_at: string;
  last_run_at: string | null;
  enabled: boolean;
}>> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { data, error } = await c
      .from("scheduled_tasks")
      .select("id, goal, interval_minutes, next_run_at, last_run_at, enabled")
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return data || [];
  });
}

export async function taskCreate(goal: string, intervalMinutes: number): Promise<{
  id: string;
  goal: string;
  interval_minutes: number;
  next_run_at: string;
  last_run_at: string | null;
  enabled: boolean;
}> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { data, error } = await c
    .from("scheduled_tasks")
    .insert({
      goal: String(goal || "").slice(0, 2000),
      interval_minutes: Math.max(1, parseInt(String(intervalMinutes), 10) || 60),
    })
    .select("id, goal, interval_minutes, next_run_at, last_run_at, enabled")
    .single();
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return data;
  });
}

export async function taskUpdate(id: string, patch: { enabled?: boolean; goal?: string; interval_minutes?: number }): Promise<{ ok: true }> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const clean: Record<string, unknown> = {};
    if (typeof patch.enabled === "boolean") clean.enabled = patch.enabled;
    if (typeof patch.goal === "string") clean.goal = patch.goal.slice(0, 2000);
    if (Number.isFinite(patch.interval_minutes)) clean.interval_minutes = Math.max(1, parseInt(String(patch.interval_minutes), 10));
    const { error } = await c.from("scheduled_tasks").update(clean).eq("id", id);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return { ok: true };
  });
}

export async function taskDelete(id: string): Promise<{ ok: true }> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { error } = await c.from("scheduled_tasks").delete().eq("id", id);
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return { ok: true };
  });
}

export async function dueTasks(): Promise<Array<{ id: string; goal: string; interval_minutes: number }>> {
  return withSupabaseRetry(async () => {
    const c = getClient();
    if (!c) return [];
    const { data } = await c
      .from("scheduled_tasks")
      .select("id, goal, interval_minutes")
      .eq("enabled", true)
      .lte("next_run_at", new Date().toISOString())
      .order("next_run_at", { ascending: true })
      .limit(5);
    return data || [];
  });
}

export async function markTaskRun(id: string, intervalMinutes: number): Promise<void> {
  return withSupabaseRetry(async () => {
    const c = getClient();
    if (!c) return;
    const next = new Date(Date.now() + Math.max(1, parseInt(String(intervalMinutes), 10) || 60) * 60000).toISOString();
    await c
      .from("scheduled_tasks")
      .update({ last_run_at: new Date().toISOString(), next_run_at: next })
      .eq("id", id);
  });
}

// ---------- audit (append-only) ----------

export async function auditAppend(event: string, details: Record<string, unknown>): Promise<void> {
  const c = getClient();
  if (!c) return;
  try {
    await c.from("audit_events").insert({
      event: String(event || "unknown").slice(0, 200),
      details: details || {},
    });
  } catch {
    // fire-and-forget; never break the app because of audit sync
  }
}

export async function auditList(limit: number): Promise<Array<{ event: string; details: Record<string, unknown>; ts: string }>> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    const { data, error } = await c
      .from("audit_events")
      .select("event, details, ts")
      .order("ts", { ascending: false })
      .limit(Math.min(Math.max(parseInt(String(limit), 10) || 200, 1), 1000));
    if (error) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, error.message, { provider: "supabase", cause: error });
    return data || [];
  });
}

// Conversation search
export interface ConversationSearchResult {
  conversation: {
    id: string;
    title: string;
    created_at: string;
    updated_at: string;
  };
  matches: Array<{
    messageIndex: number;
    snippet: string;
    score: number;
  }>;
  score: number;
}

export async function searchConversations(
  userId: string,
  query: string,
  limit: number = 20
): Promise<ConversationSearchResult[]> {
  return withSupabaseRetry(async () => {
    const c = await requireSession();
    
    // First, get user's conversations
    const { data: conversations, error: convError } = await c
      .from("conversations")
      .select("id, title, created_at, updated_at")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(100);
    
    if (convError) throw new AppError(ErrorCode.CLOUD_SYNC_FAILED, convError.message, { provider: "supabase", cause: convError });
    if (!conversations || conversations.length === 0) return [];
    
    const results: ConversationSearchResult[] = [];
    const queryLower = query.toLowerCase();
    
    // Search through messages for each conversation
    for (const conv of conversations) {
      const { data: messages, error: msgError } = await c
        .from("messages")
        .select("kind, payload, created_at")
        .eq("conversation_id", conv.id)
        .order("created_at", { ascending: true })
        .limit(200);
      
      if (msgError) continue; // Skip this conversation on error
      if (!messages || messages.length === 0) continue;
      
      const matches: Array<{ messageIndex: number; snippet: string; score: number }> = [];
      
      messages.forEach((msg, idx) => {
        const payload = msg.payload as { text?: string; content?: string };
        const text = payload?.text || payload?.content || "";
        const textLower = text.toLowerCase();
        
        if (textLower.includes(queryLower)) {
          // Calculate simple score based on frequency and position
          const frequency = (textLower.match(new RegExp(queryLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
          const positionBonus = idx < 10 ? 1.5 : 1.0; // Boost early messages
          const score = frequency * positionBonus;
          
          // Extract snippet around match
          const matchIndex = textLower.indexOf(queryLower);
          const snippetStart = Math.max(0, matchIndex - 50);
          const snippetEnd = Math.min(text.length, matchIndex + query.length + 50);
          let snippet = text.slice(snippetStart, snippetEnd);
          if (snippetStart > 0) snippet = "..." + snippet;
          if (snippetEnd < text.length) snippet = snippet + "...";
          
          matches.push({
            messageIndex: idx,
            snippet,
            score,
          });
        }
      });
      
      if (matches.length > 0) {
        // Sort matches by score descending
        matches.sort((a, b) => b.score - a.score);
        // Calculate conversation score (sum of top 3 match scores)
        const topScores = matches.slice(0, 3).reduce((sum, m) => sum + m.score, 0);
        results.push({
          conversation: conv,
          matches: matches.slice(0, 5), // Top 5 matches per conversation
          score: topScores,
        });
      }
    }
    
    // Sort by score descending
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  });
}