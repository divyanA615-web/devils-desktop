// Devils Desktop — Supabase cloud sync (main process).
// Uses the anon/publishable key ONLY; all access is scoped by RLS.
// The refresh token (session) is persisted in the app config via a
// custom auth storage adapter.
const { createClient } = require("@supabase/supabase-js");

let getConfig = () => null;
let saveConfig = () => {};
let client = null;
let clientUrl = "";
let clientKey = "";

function init(configGetter, configSaver) {
  getConfig = configGetter;
  saveConfig = configSaver;
}

function sbConfig() {
  const c = getConfig();
  return (c && c.supabase) || {};
}

function getClient() {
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
    getItem: (k) => {
      const store = sbConfig().sessionStore || {};
      return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
    },
    setItem: (k, v) => {
      const c = getConfig();
      c.supabase = c.supabase || {};
      c.supabase.sessionStore = c.supabase.sessionStore || {};
      c.supabase.sessionStore[k] = String(v);
      saveConfig();
    },
    removeItem: (k) => {
      const c = getConfig();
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

function configured() {
  return !!(sbConfig().url && sbConfig().anonKey);
}

async function authStatus() {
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
    return { configured: true, signedIn: false, email: null, userId: null, error: String(e && e.message) };
  }
}

async function authRequestOtp(email) {
  const c = getClient();
  if (!c) throw new Error("Supabase is not configured (URL + anon key required)");
  const { error } = await c.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(error.message);
  return { sent: true };
}

async function authVerifyOtp(email, code) {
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
    email: session && session.user ? session.user.email : null,
  };
}

async function authSignOut() {
  const c = getClient();
  if (!c) return { signedOut: true };
  try {
    await c.auth.signOut();
  } catch (_e) {
    // ignore
  }
  return { signedOut: true };
}

async function requireSession() {
  const c = getClient();
  if (!c) throw new Error("Supabase is not configured");
  const { data, error } = await c.auth.getSession();
  if (error) throw new Error(error.message);
  if (!data || !data.session) throw new Error("Not signed in");
  return c;
}

// ---------- conversations ----------

async function convList() {
  const c = await requireSession();
  const { data, error } = await c
    .from("conversations")
    .select("id, title, created_at, updated_at")
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  return data || [];
}

async function convCreate(title) {
  const c = await requireSession();
  const { data, error } = await c
    .from("conversations")
    .insert({ title: String(title || "New conversation").slice(0, 200) })
    .select("id, title, created_at, updated_at")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

async function convRename(id, title) {
  const c = await requireSession();
  const { error } = await c
    .from("conversations")
    .update({ title: String(title || "").slice(0, 200), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function convDelete(id) {
  const c = await requireSession();
  const { error } = await c.from("conversations").delete().eq("id", id);
  if (error) throw new Error(error.message);
  return { ok: true };
}

// ---------- messages ----------

async function msgAppend(conversationId, kind, payload) {
  const c = await requireSession();
  const { error } = await c.from("messages").insert({
    conversation_id: conversationId,
    kind: String(kind || "text"),
    payload: payload || {},
  });
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function msgList(conversationId) {
  const c = await requireSession();
  const { data, error } = await c
    .from("messages")
    .select("kind, payload, created_at")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(2000);
  if (error) throw new Error(error.message);
  return (data || []).map((row) => row.payload);
}

// ---------- scheduled tasks ----------

async function tasksList() {
  const c = await requireSession();
  const { data, error } = await c
    .from("scheduled_tasks")
    .select("id, goal, interval_minutes, next_run_at, last_run_at, enabled")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) throw new Error(error.message);
  return data || [];
}

async function taskCreate(goal, intervalMinutes) {
  const c = await requireSession();
  const { data, error } = await c
    .from("scheduled_tasks")
    .insert({
      goal: String(goal || "").slice(0, 2000),
      interval_minutes: Math.max(1, parseInt(intervalMinutes, 10) || 60),
    })
    .select("id, goal, interval_minutes, next_run_at, last_run_at, enabled")
    .single();
  if (error) throw new Error(error.message);
  return data;
}

async function taskUpdate(id, patch) {
  const c = await requireSession();
  const clean = {};
  if (patch && typeof patch.enabled === "boolean") clean.enabled = patch.enabled;
  if (patch && typeof patch.goal === "string") clean.goal = patch.goal.slice(0, 2000);
  if (patch && Number.isFinite(patch.interval_minutes)) clean.interval_minutes = Math.max(1, parseInt(patch.interval_minutes, 10));
  const { error } = await c.from("scheduled_tasks").update(clean).eq("id", id);
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function taskDelete(id) {
  const c = await requireSession();
  const { error } = await c.from("scheduled_tasks").delete().eq("id", id);
  if (error) throw new Error(error.message);
  return { ok: true };
}

async function dueTasks() {
  const c = getClient();
  if (!c) return [];
  try {
    const { data } = await c
      .from("scheduled_tasks")
      .select("id, goal, interval_minutes")
      .eq("enabled", true)
      .lte("next_run_at", new Date().toISOString())
      .order("next_run_at", { ascending: true })
      .limit(5);
    return data || [];
  } catch (_e) {
    return [];
  }
}

async function markTaskRun(id, intervalMinutes) {
  const c = getClient();
  if (!c) return;
  const next = new Date(Date.now() + Math.max(1, parseInt(intervalMinutes, 10) || 60) * 60000).toISOString();
  try {
    await c
      .from("scheduled_tasks")
      .update({ last_run_at: new Date().toISOString(), next_run_at: next })
      .eq("id", id);
  } catch (_e) {
    // best effort
  }
}

// ---------- audit (append-only) ----------

async function auditAppend(event, details) {
  const c = getClient();
  if (!c) return;
  try {
    await c.from("audit_events").insert({
      event: String(event || "unknown").slice(0, 200),
      details: details || {},
    });
  } catch (_e) {
    // fire-and-forget; never break the app because of audit sync
  }
}

async function auditList(limit) {
  const c = await requireSession();
  const { data, error } = await c
    .from("audit_events")
    .select("event, details, ts")
    .order("ts", { ascending: false })
    .limit(Math.min(Math.max(parseInt(limit, 10) || 200, 1), 1000));
  if (error) throw new Error(error.message);
  return data || [];
}

module.exports = {
  init,
  configured,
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
};
