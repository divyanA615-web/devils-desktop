// In-memory ddApi mock injected into the built renderer for Playwright tests.

import type { DDApiEvent, MCPTool, ProviderInfo } from "../../src/shared/types";

export interface MockOptions {
  signedIn?: boolean;
  configured?: boolean;
  email?: string | null;
  settings?: Record<string, unknown>;
  mcpServers?: Record<string, unknown>;
  mcpStatus?: Record<string, string>;
  tools?: MCPTool[];
  documents?: Array<Record<string, unknown>>;
  tasks?: Array<Record<string, unknown>>;
  conversations?: Array<Record<string, unknown>>;
  cloudMessages?: Record<string, unknown[]>;
  auditCloud?: Array<Record<string, unknown>>;
  auditLocal?: string[];
  rag?: { docId?: string; content?: string; chunkIndex?: number } | null;
  pickFile?: { filePath: string; name: string; mimeType: string } | null;
  localStorage?: Record<string, string>;
  providerTest?: { ok: boolean; detail: string };
  dbStatusError?: string | null;
  runDelayMs?: number;
}

type AnyRecord = Record<string, any>;

export function installMockDdApi(arg?: MockOptions): void {
  const options: MockOptions = arg || {};
  const w = window as AnyRecord;

  if (options.localStorage) {
    try {
      for (const [key, value] of Object.entries(options.localStorage)) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // ignore storage failures
    }
  }

  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const nowIso = (): string => new Date().toISOString();

  const catalog: ProviderInfo[] = [
    {
      id: "nvidia",
      label: "NVIDIA (free tier)",
      format: "openai",
      defaultModel: "meta/llama-3.1-8b-instruct",
      models: ["meta/llama-3.1-8b-instruct", "meta/llama-3.3-70b-instruct"],
      baseUrl: "https://integrate.api.nvidia.com/v1",
      authHeader: "Authorization",
      authPrefix: "Bearer ",
    },
    {
      id: "openai",
      label: "OpenAI",
      format: "openai",
      defaultModel: "gpt-4o-mini",
      models: ["gpt-4o-mini", "gpt-4o"],
      baseUrl: "https://api.openai.com/v1",
      authHeader: "Authorization",
      authPrefix: "Bearer ",
    },
    {
      id: "anthropic",
      label: "Anthropic",
      format: "anthropic",
      defaultModel: "claude-3-haiku-20240307",
      models: ["claude-3-haiku-20240307"],
      baseUrl: "https://api.anthropic.com",
      authHeader: "x-api-key",
      authPrefix: "",
    },
    {
      id: "ollama",
      label: "Ollama (local, free)",
      format: "ollama",
      defaultModel: "llama3.1",
      models: ["llama3.1"],
      baseUrl: "http://localhost:11434",
      authHeader: "Authorization",
      authPrefix: "Bearer ",
    },
  ];

  const settings: AnyRecord = {
    modes: { "10x": false, accountable: false, godmod: false },
    provider: "nvidia",
    providers: {
      nvidia: {
        apiKey: "nvapi-test-key-123",
        model: "meta/llama-3.1-8b-instruct",
        baseUrl: "https://integrate.api.nvidia.com/v1",
      },
      openai: {
        apiKey: "",
        model: "gpt-4o-mini",
        baseUrl: "https://api.openai.com/v1",
      },
    },
    systemPrompt: "You are Devil's Desktop, an agent with tool access. Use tools when the request needs them.",
    supabase: { url: "", anonKey: "", sessionStore: {} },
    mcpServers: {
      filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] },
      github: { command: "npx", args: ["-y", "@modelcontextprotocol/server-github"] },
    },
  };
  if (options.settings) {
    for (const [key, value] of Object.entries(options.settings)) {
      settings[key] = clone(value);
    }
  }
  if (options.mcpServers) {
    settings.mcpServers = clone(options.mcpServers);
  }

  let configured = options.configured ?? false;
  let signedIn = Boolean(options.signedIn);
  let email: string | null = options.email ?? (signedIn ? "dev@example.com" : null);
  if (signedIn || configured) {
    configured = true;
    if (!settings.supabase.url) settings.supabase.url = "https://demo.supabase.co";
    if (!settings.supabase.anonKey) {
      settings.supabase.anonKey = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2ln";
    }
  }

  // MCP state
  const mcpStatuses: Record<string, string> = {};
  for (const name of Object.keys(settings.mcpServers || {})) {
    mcpStatuses[name] = name === "filesystem" ? "running" : "stopped";
  }
  if (options.mcpStatus) Object.assign(mcpStatuses, options.mcpStatus);

  const makeTool = (server: string): MCPTool => {
    if (server === "filesystem") {
      return {
        exposedName: "filesystem__read_file",
        server,
        methodName: "read_file",
        description: "Read a file from the workspace",
        schema: { type: "object", properties: { path: { type: "string" } } },
      };
    }
    if (server === "github") {
      return {
        exposedName: "github__list_issues",
        server,
        methodName: "list_issues",
        description: "List repository issues",
        schema: { type: "object" },
      };
    }
    return {
      exposedName: `${server}__run`,
      server,
      methodName: "run",
      description: `Run ${server} tool`,
      schema: { type: "object" },
    };
  };

  let tools: MCPTool[] = options.tools
    ? clone(options.tools)
    : Object.keys(settings.mcpServers || {})
        .filter((name) => mcpStatuses[name] === "running")
        .map((name) => makeTool(name));

  // Cloud data
  let documents: AnyRecord[] = clone(options.documents || []);
  let tasks: AnyRecord[] = clone(options.tasks || []);
  let conversations: AnyRecord[] = clone(options.conversations || []);
  const cloudMessages: Record<string, unknown[]> = clone(options.cloudMessages || {});
  const auditCloud: AnyRecord[] = clone(options.auditCloud || []);
  const auditLocal: string[] = options.auditLocal
    ? clone(options.auditLocal)
    : [
        '{"ts":"2026-01-01T10:00:00.000Z","event":"app_start","version":"0.1.0"}',
        '{"ts":"2026-01-01T10:01:00.000Z","event":"chat_send","provider":"nvidia"}',
        '{"ts":"2026-01-01T10:02:00.000Z","event":"mcp_start","server":"filesystem"}',
      ];

  let ragResult = options.rag || null;
  let providerTestResponse = options.providerTest || { ok: true, detail: "HTTP 200 — 2 models available" };
  let auditCloudError: string | null = null;
  let dbStatusError: string | null = options.dbStatusError ?? null;
  let pickFile = options.pickFile ?? { filePath: "C:/tmp/spec.md", name: "spec.md", mimeType: "text/markdown" };
  let seq = 0;

  // Recording + events
  const calls: Array<{ channel: string; args: unknown[] }> = [];
  const rec = (channel: string, ...args: unknown[]): void => {
    calls.push({ channel, args: args.length === 1 ? args[0] : args });
  };
  const listeners: Array<(event: DDApiEvent) => void> = [];
  const emitEvent = (event: DDApiEvent): void => {
    for (const cb of listeners.slice()) {
      try {
        cb(event);
      } catch (err) {
        console.error("Mock event listener failed", err);
      }
    }
  };

  const limitForModes = (): number => {
    if (settings.modes?.godmod) return 50;
    if (settings.modes?.["10x"]) return 30;
    return 10;
  };
  let failOnceCount = 0;

  const delayBase = options.runDelayMs ?? 0;
  const schedule = (fn: () => void, ms: number): void => {
    // runDelayMs stretches the tool/answer phase after the "Working…" status so busy-state tests stay deterministic.
    window.setTimeout(fn, ms <= 8 ? ms : ms + delayBase);
  };

  function runScenario(goal: string): void {
    const limit = limitForModes();
    const failOnceGoal = goal.includes("FAIL_ONCE");
    const failAlways = goal.includes("FAIL_TASK") || (failOnceGoal && failOnceCount === 0);
    if (failOnceGoal) failOnceCount += 1;
    const toolErrorGoal = goal.includes("TOOLERR");
    const xssGoal = goal.includes("XSS");

    schedule(() => emitEvent({ type: "assistant_text", role: "user", text: goal }), 0);
    schedule(() => emitEvent({ type: "status", message: "Working…" }), 4);
    schedule(() => emitEvent({ type: "step", step: 1, limit }), 8);

    if (failAlways) {
      schedule(() => emitEvent({ type: "assistant_text", role: "assistant", text: "Partial response…", delta: true }), 14);
      schedule(
        () =>
          emitEvent({
            type: "error",
            message: "Provider request failed: 401 Unauthorized",
            code: "PROVIDER_ERROR",
            retryable: true,
          }),
        24
      );
      return;
    }

    if (toolErrorGoal) {
      schedule(() => emitEvent({ type: "tool_call", name: "github__list_issues", args: { repo: "acme/widgets" } }), 13);
      schedule(
        () =>
          emitEvent({
            type: "tool_error",
            name: "github__list_issues",
            error: { message: "Permission denied" },
          }),
        22
      );
      schedule(() => emitEvent({ type: "assistant_text", role: "assistant", text: "The tool failed.", delta: true }), 32);
      schedule(() => emitEvent({ type: "done", steps: 1 }), 40);
      return;
    }

    if (xssGoal) {
      const payload = 'Hello <img src=x onerror=alert(1)> [bad](javascript:alert(1)) [good](https://example.com)';
      schedule(() => emitEvent({ type: "assistant_text", role: "assistant", text: payload, delta: true }), 14);
      schedule(() => emitEvent({ type: "done", steps: 1 }), 24);
      return;
    }

    // Default success: one tool call + streamed markdown.
    schedule(() => emitEvent({ type: "tool_call", name: "filesystem__read_file", args: { path: "README.md" } }), 13);
    schedule(
      () =>
        emitEvent({
          type: "tool_result",
          name: "filesystem__read_file",
          content: "# Project H\nStrict CSP.",
        }),
      22
    );
    schedule(() => emitEvent({ type: "assistant_text", role: "assistant", text: "Here is ", delta: true }), 30);
    schedule(() => emitEvent({ type: "assistant_text", role: "assistant", text: "**bold**", delta: true }), 38);
    schedule(() => emitEvent({ type: "assistant_text", role: "assistant", text: " answer.", delta: true }), 46);
    schedule(() => emitEvent({ type: "done", steps: 2 }), 54);
  }

  const ddApi: AnyRecord = {
    settingsGet: async () => {
      rec("settingsGet");
      return clone(settings);
    },
    settingsSet: async (patch: AnyRecord) => {
      rec("settingsSet", clone(patch));
      if (!patch || typeof patch !== "object") return clone(settings);
      if (patch.provider) settings.provider = patch.provider;
      if (patch.providers) settings.providers = { ...settings.providers, ...clone(patch.providers) };
      if (patch.modes) settings.modes = { ...settings.modes, ...clone(patch.modes) };
      if (typeof patch.systemPrompt === "string") settings.systemPrompt = patch.systemPrompt;
      if (patch.mcpServers) {
        settings.mcpServers = clone(patch.mcpServers);
        const names = new Set(Object.keys(settings.mcpServers || {}));
        for (const name of Object.keys(mcpStatuses)) {
          if (!names.has(name)) delete mcpStatuses[name];
        }
        for (const name of names) {
          if (!mcpStatuses[name]) mcpStatuses[name] = "stopped";
        }
        tools = tools.filter((tool) => names.has(tool.server));
      }
      if (patch.supabase) {
        settings.supabase = { ...settings.supabase, ...clone(patch.supabase) };
        configured = Boolean(settings.supabase.url && settings.supabase.anonKey);
        if (!configured) {
          signedIn = false;
          email = null;
        }
      }
      return clone(settings);
    },
    mcpStart: async (name: string) => {
      rec("mcpStart", name);
      if (name === "broken") {
        mcpStatuses[name] = "error";
        emitEvent({ type: "mcp", name, status: "error" });
        return { ok: false, error: "spawn broken ENOENT" };
      }
      mcpStatuses[name] = "running";
      if (!tools.some((t) => t.server === name)) tools.push(makeTool(name));
      emitEvent({ type: "mcp", name, status: "running" });
      return { ok: true };
    },
    mcpStop: async (name: string) => {
      rec("mcpStop", name);
      mcpStatuses[name] = "stopped";
      tools = tools.filter((t) => t.server !== name);
      emitEvent({ type: "mcp", name, status: "stopped", tools: [] });
      return { ok: true };
    },
    mcpRestart: async (name: string) => {
      rec("mcpRestart", name);
      mcpStatuses[name] = "running";
      if (!tools.some((t) => t.server === name)) tools.push(makeTool(name));
      emitEvent({ type: "mcp", name, status: "running" });
      return { ok: true };
    },
    mcpStartAll: async () => {
      rec("mcpStartAll");
      const results: Record<string, boolean | string> = {};
      for (const name of Object.keys(settings.mcpServers || {})) {
        if (name === "broken") {
          mcpStatuses[name] = "error";
          emitEvent({ type: "mcp", name, status: "error" });
          results[name] = "spawn broken ENOENT";
          continue;
        }
        mcpStatuses[name] = "running";
        if (!tools.some((t) => t.server === name)) tools.push(makeTool(name));
        emitEvent({ type: "mcp", name, status: "running" });
        results[name] = true;
      }
      return results;
    },
    mcpStatus: async () => {
      rec("mcpStatus");
      const out: Record<string, string> = {};
      for (const name of Object.keys(settings.mcpServers || {})) {
        out[name] = mcpStatuses[name] || "stopped";
      }
      for (const [name, status] of Object.entries(mcpStatuses)) {
        if (!(name in out)) out[name] = status;
      }
      return out;
    },
    taskRun: async (goal: string) => {
      rec("taskRun", goal);
      runScenario(goal);
      return { started: true };
    },
    taskReset: async () => {
      rec("taskReset");
      return { ok: true };
    },
    toolsList: async () => {
      rec("toolsList");
      return clone(tools);
    },
    providersCatalog: async () => {
      rec("providersCatalog");
      return clone(catalog);
    },
    providersTest: async (payload: AnyRecord) => {
      rec("providersTest", clone(payload));
      return clone(providerTestResponse);
    },
    dbStatus: async () => {
      rec("dbStatus");
      if (dbStatusError) return { ok: false, error: dbStatusError };
      const data: AnyRecord = { configured, signedIn };
      if (email) data.email = email;
      if (signedIn) data.userId = "user-1";
      return { ok: true, data };
    },
    authRequestOtp: async (otpEmail: string) => {
      rec("authRequestOtp", otpEmail);
      if (!configured) return { ok: false, error: "Supabase is not configured" };
      return { ok: true };
    },
    authVerifyOtp: async (payload: { email: string; code: string }) => {
      rec("authVerifyOtp", payload);
      if (!configured) return { ok: false, error: "Supabase is not configured" };
      if (payload.code !== "123456") return { ok: false, error: "Invalid OTP code" };
      signedIn = true;
      email = payload.email;
      return { ok: true, data: { signedIn: true, email } };
    },
    authSignOut: async () => {
      rec("authSignOut");
      signedIn = false;
      email = null;
      return { ok: true };
    },
    convList: async () => {
      rec("convList");
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud", data: [] };
      return { ok: true, data: clone(conversations) };
    },
    convCreate: async (title: string) => {
      rec("convCreate", title);
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      const now = nowIso();
      const conv = {
        id: `cloud-${++seq}`,
        title: title || "New conversation",
        updated_at: now,
        created_at: now,
      };
      conversations.unshift(conv);
      return { ok: true, data: clone(conv) };
    },
    convRename: async (payload: { id: string; title: string }) => {
      rec("convRename", clone(payload));
      const conv = conversations.find((c) => c.id === payload.id);
      if (!conv) return { ok: false, error: "Conversation not found" };
      conv.title = payload.title;
      conv.updated_at = nowIso();
      return { ok: true };
    },
    convDelete: async (id: string) => {
      rec("convDelete", id);
      conversations = conversations.filter((c) => c.id !== id);
      return { ok: true };
    },
    msgAppend: async (payload: AnyRecord) => {
      rec("msgAppend", clone(payload));
      const convId = payload?.conversationId;
      if (convId) {
        if (!cloudMessages[convId]) cloudMessages[convId] = [];
        cloudMessages[convId].push({ role: payload.payload?.role, text: payload.payload?.text });
      }
      return { ok: true };
    },
    msgList: async (conversationId: string) => {
      rec("msgList", conversationId);
      return { ok: true, data: clone(cloudMessages[conversationId] || []) };
    },
    tasksList: async () => {
      rec("tasksList");
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      return { ok: true, data: clone(tasks) };
    },
    tasksCreate: async (payload: { goal: string; intervalMinutes: number }) => {
      rec("tasksCreate", clone(payload));
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      const now = new Date();
      const next = new Date(now.getTime() + payload.intervalMinutes * 60000).toISOString();
      const task = {
        id: `task-${++seq}`,
        goal: payload.goal,
        interval_minutes: payload.intervalMinutes,
        next_run_at: next,
        enabled: true,
        created_at: now.toISOString(),
      };
      tasks.push(task);
      return { ok: true, data: clone(task) };
    },
    tasksUpdate: async (payload: AnyRecord) => {
      rec("tasksUpdate", clone(payload));
      const task = tasks.find((t) => t.id === payload.id);
      if (!task) return { ok: false, error: "Task not found" };
      if (typeof payload.enabled === "boolean") task.enabled = payload.enabled;
      if (typeof payload.goal === "string") task.goal = payload.goal;
      if (typeof payload.intervalMinutes === "number") task.interval_minutes = payload.intervalMinutes;
      return { ok: true };
    },
    tasksDelete: async (id: string) => {
      rec("tasksDelete", id);
      tasks = tasks.filter((t) => t.id !== id);
      return { ok: true };
    },
    auditCloudRead: async (limit: number) => {
      rec("auditCloudRead", limit);
      if (auditCloudError) return { ok: false, error: auditCloudError };
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      return { ok: true, data: clone(auditCloud.slice(0, limit || 200)) };
    },
    auditRead: async (limit: number) => {
      rec("auditRead", limit);
      return clone(auditLocal);
    },
    openData: async (target?: string) => {
      rec("openData", target);
      return { ok: true };
    },
    openExternal: async (url: string) => {
      rec("openExternal", url);
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: "Only http(s) links can be opened." };
      return { ok: true };
    },
    imageGenerate: async () => ({ ok: false, error: "Image generation is not configured." }),
    docUpload: async (payload: { filePath: string; mimeType: string }) => {
      rec("docUpload", clone(payload));
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      const name = pickFile && pickFile.filePath === payload.filePath
        ? pickFile.name
        : String(payload.filePath).split(/[\\/]/).pop() || "document";
      const now = nowIso();
      let id = `doc-${++seq}`;
      while (documents.some((d) => d.id === id)) id = `doc-${++seq}`;
      const doc = {
        id,
        user_id: "user-1",
        name,
        mime_type: payload.mimeType || "application/octet-stream",
        size_bytes: 2048,
        status: "ready",
        created_at: now,
        updated_at: now,
      };
      documents.push(doc);
      return { ok: true, data: clone(doc) };
    },
    docList: async () => {
      rec("docList");
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud", data: [] };
      return { ok: true, data: clone(documents) };
    },
    docDelete: async (id: string) => {
      rec("docDelete", id);
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      documents = documents.filter((d) => d.id !== id);
      return { ok: true };
    },
    docSearch: async (payload: AnyRecord) => {
      rec("docSearch", clone(payload));
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      if (!ragResult) return { ok: true, data: [] };
      const docId = ragResult.docId || (documents[0] && documents[0].id) || "doc-1";
      return {
        ok: true,
        data: [
          {
            chunk: {
              id: 1,
              document_id: docId,
              user_id: "user-1",
              chunk_index: typeof ragResult.chunkIndex === "number" ? ragResult.chunkIndex : 0,
              content: ragResult.content || "Relevant context from indexed documents.",
              embedding: null,
              metadata: {},
              created_at: nowIso(),
            },
            similarity: 0.92,
          },
        ],
      };
    },
    pickDocument: async () => {
      rec("pickDocument");
      return clone(pickFile);
    },
    convSearch: async (payload: { query: string; limit?: number }) => {
      rec("convSearch", clone(payload));
      if (!signedIn) return { ok: false, error: "Not signed in to Cloud" };
      const q = String(payload?.query || "").toLowerCase();
      const results = conversations
        .filter((c) => String(c.title || "").toLowerCase().includes(q))
        .map((c) => ({
          conversation: clone(c),
          matches: [{ messageIndex: 0, snippet: String(c.title || ""), score: 1 }],
          score: 1,
        }));
      return { ok: true, data: results };
    },
    onEvent: (callback: (event: DDApiEvent) => void) => {
      listeners.push(callback);
    },
  };

  w.ddApi = ddApi;
  w.__ddMock = {
    calls,
    emit(event: DDApiEvent) {
      emitEvent(event);
    },
    getState() {
      return clone({
        settings,
        configured,
        signedIn,
        email,
        mcpStatuses,
        tools,
        documents,
        tasks,
        conversations,
        cloudMessages,
        auditCloudError,
      });
    },
    setProviderTest(resp: { ok: boolean; detail: string }) {
      providerTestResponse = resp;
    },
    setAuditCloudError(message: string | null) {
      auditCloudError = message;
    },
    setDbStatusError(message: string | null) {
      dbStatusError = message;
    },
    setRag(rag: MockOptions["rag"]) {
      ragResult = rag || null;
    },
    setPickFile(file: MockOptions["pickFile"]) {
      pickFile = file ?? null;
    },
    lastCall(channel: string) {
      for (let i = calls.length - 1; i >= 0; i -= 1) {
        if (calls[i].channel === channel) return calls[i].args;
      }
      return null;
    },
    callsFor(channel: string) {
      return calls.filter((c) => c.channel === channel).map((c) => c.args);
    },
  };
}
