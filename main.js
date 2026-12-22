const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
const cloud = require("./supabase.js");

const TOOL_RESULT_CAP = 8000;
const STEP_LIMITS = { standard: 10, "10x": 30, godmod: 50 };

const CONFIG_DIR = app.getPath("userData");
const CONFIG_PATH = path.join(CONFIG_DIR, "devils-desktop.json");
const AUDIT_PATH = path.join(CONFIG_DIR, "audit.jsonl");

let config = null;
let win = null;
let busy = false;
let history = [];

const mcpClients = new Map();

const FREE_PROVIDERS = {
  nvidia: {
    label: "NVIDIA (free tier)",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    authHeader: "x-api-key",
    authPrefix: "",
    format: "openai",
    models: [
      "meta/llama-3.1-8b-instruct",
      "meta/llama-3.1-70b-instruct",
      "meta/llama-3.3-70b-instruct",
      "nvidia/nemotron-4-340b-instruct",
      "z-ai/glm-5.3-flash",
      "mistralai/mistral-7b-instruct-v0.3",
      "google/gemma-2-9b-it",
    ],
    defaultModel: "meta/llama-3.1-8b-instruct",
  },
  anthropic: {
    label: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    authHeader: "x-api-key",
    authPrefix: "",
    format: "anthropic",
    models: ["claude-3-haiku-20240307", "claude-3-sonnet-20240229", "claude-3-opus-20240229"],
    defaultModel: "claude-3-haiku-20240307",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    authHeader: "authorization",
    authPrefix: "Bearer ",
    format: "openai",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-3.5-turbo"],
    defaultModel: "gpt-4o-mini",
  },
  openrouter: {
    label: "OpenRouter (free models)",
    baseUrl: "https://openrouter.ai/api/v1",
    authHeader: "authorization",
    authPrefix: "Bearer ",
    format: "openai",
    models: [
      "meta-llama/llama-3.1-8b-instruct:free",
      "meta-llama/llama-3.1-70b-instruct:free",
      "google/gemma-2-9b-it:free",
      "microsoft/phi-3-medium-128k-instruct:free",
      "nvidia/nemotron-4-340b-instruct:free",
    ],
    defaultModel: "meta-llama/llama-3.1-8b-instruct:free",
  },
  groq: {
    label: "Groq (free tier)",
    baseUrl: "https://api.groq.com/openai/v1",
    authHeader: "authorization",
    authPrefix: "Bearer ",
    format: "openai",
    models: ["llama-3.1-8b-instant", "llama-3.3-70b-versatile", "mixtral-8x7b-32768"],
    defaultModel: "llama-3.1-8b-instant",
  },
  together: {
    label: "Together (free tier)",
    baseUrl: "https://api.together.xyz/v1",
    authHeader: "authorization",
    authPrefix: "Bearer ",
    format: "openai",
    models: ["meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo", "mistralai/Mixtral-8x7B-Instruct-v0.1"],
    defaultModel: "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
  },
  ollama: {
    label: "Ollama (local, free)",
    baseUrl: "http://localhost:11434",
    authHeader: "authorization",
    authPrefix: "Bearer ",
    format: "ollama",
    models: ["llama3.1:8b", "llama3.2:3b", "phi3:mini", "gemma2:9b"],
    defaultModel: "llama3.1:8b",
  },
};

function defaultConfig() {
  return {
    modes: { "10x": false, accountable: false, godmod: false },
    provider: "nvidia",
    providers: {
      nvidia: {
        apiKey: "",
        model: FREE_PROVIDERS.nvidia.defaultModel,
        baseUrl: FREE_PROVIDERS.nvidia.baseUrl,
      },
    },
    systemPrompt: "You are Devil's Desktop, an agent with tool access. Use tools when the request needs them.",
    supabase: { url: "", anonKey: "", sessionStore: {} },
    mcpServers: {},
  };
}

function providerCatalog() {
  return Object.entries(FREE_PROVIDERS).map(([id, info]) => ({
    id,
    label: info.label,
    format: info.format,
    defaultModel: info.defaultModel,
    models: info.models,
  }));
}

function loadConfig() {
  cloud.init(() => config, saveConfig);
  try {
    const raw = fs.readFileSync(CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    config = Object.assign(defaultConfig(), parsed);
    config.modes = Object.assign(
      defaultConfig().modes,
      parsed.modes || {}
    );
    config.providers = Object.assign(
      defaultConfig().providers,
      parsed.providers || {}
    );
    if (typeof parsed.systemPrompt === "string") config.systemPrompt = parsed.systemPrompt;
    if (!config.providers[config.provider || "nvidia"]) {
      config.provider = "nvidia";
      config.providers.nvidia = Object.assign({}, defaultConfig().providers.nvidia);
    }
    config.supabase = Object.assign(defaultConfig().supabase, parsed.supabase || {});
    config.supabase.sessionStore = config.supabase.sessionStore || {};
  } catch (e) {
    config = defaultConfig();
    saveConfig();
  }
}

function saveConfig() {
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), "utf8");
  } catch (e) {
    audit("config_save_error", { error: String(e && e.message) });
  }
}

function audit(event, details) {
  const line = JSON.stringify(
    Object.assign({ ts: new Date().toISOString(), event }, details || {})
  );
  try {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.appendFileSync(AUDIT_PATH, line + "\n", "utf8");
  } catch (e) {
    // best effort
  }
  // Cloud dual-write (fire-and-forget; no-op when not signed in)
  cloud.auditAppend(event, details).catch(() => {});
  send("audit", { ts: line });
}

function send(type, payload) {
  if (win && !win.isDestroyed()) {
    win.webContents.send("dd:event", Object.assign({ type }, payload));
  }
}

function modeKey() {
  if (config.modes.godmod) return "godmod";
  if (config.modes["10x"]) return "10x";
  return "standard";
}

function stepLimit() {
  return STEP_LIMITS[modeKey()];
}

function sanitize(name) {
  return String(name).replace(/[^A-Za-z0-9_-]/g, "_");
}

function serializeToolResult(result) {
  if (!result) return "";
  let text = "";
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (block && block.type === "text" && typeof block.text === "string") {
        text += block.text + "\n";
      } else {
        text += "[" + ((block && block.type) || "unknown") + " block]\n";
      }
    }
  }
  if (result.isError) text = "[tool error] " + text;
  text = text.trim();
  if (text.length > TOOL_RESULT_CAP) {
    text = text.slice(0, TOOL_RESULT_CAP) + "\n[truncated]";
  }
  return text;
}

async function startServer(name) {
  const spec = config.mcpServers && config.mcpServers[name];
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
  const tools = (toolsResp.tools || []).map((t) => ({
    exposedName: sanitize(name) + "__" + sanitize(t.name),
    methodName: t.name,
    description: t.description || "",
    schema: t.inputSchema || { type: "object" },
  }));
  audit("mcp_started", { server: name, tools: tools.length });
  send("mcp", { name, status: "running", tools });
  return tools;
}

async function stopServer(name) {
  const client = mcpClients.get(name);
  if (!client) return;
  mcpClients.delete(name);
  try {
    await client.close();
  } catch (e) {
    // ignore
  }
  audit("mcp_stopped", { server: name });
  send("mcp", { name, status: "stopped", tools: [] });
}



async function listFlattenedTools() {
  const out = [];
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
        error: String(e && e.message),
      });
    }
  }
  return out;
}

function toNvidiaMessages(history) {
  const out = [];
  for (const m of history) {
    if (m.role === "user" || m.role === "assistant") {
      if (m.text) out.push({ role: m.role, content: m.text });
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        tool_call_id: m.toolId,
        content: m.content,
      });
    }
  }
  for (const m of history) {
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length) {
      out.push({
        role: "assistant",
        content: m.text || null,
        tool_calls: m.toolCalls.map((t) => ({
          id: t.id,
          type: "function",
          function: { name: t.name, arguments: JSON.stringify(t.args) },
        })),
      });
    }
  }
  return out;
}

async function confirmToolCall(name, args) {
  if (config.modes.godmod) return true;
  const detail = JSON.stringify(args || {}, null, 2);
  const r = await dialog.showMessageBox(win, {
    type: "question",
    buttons: ["Deny", "Allow"],
    defaultId: 1,
    cancelId: 0,
    title: "Tool execution",
    message: "Allow tool: " + name + "?",
    detail: detail.length > 4000 ? detail.slice(0, 4000) + "…" : detail,
  });
  return r.response === 1;
}

async function runTool(entry) {
  const idx = entry.name.indexOf("__");
  const serverName = entry.name.slice(0, idx);
  const methodName = entry.name.slice(idx + 2);
  const client = mcpClients.get(serverName);
  if (!client) {
    return "[tool error] MCP server not running: " + serverName;
  }
  const args = entry.args || {};
  let allowed = true;
  if (config.modes.accountable && !config.modes.godmod) {
    allowed = await confirmToolCall(entry.name, args);
  }
  if (!allowed) {
    audit("tool_denied", { name: entry.name, args });
    return "User denied tool execution.";
  }
  audit("tool_call", { name: entry.name, args });
  send("tool_call", { name: entry.name, args });
  try {
    const result = await client.callTool({
      name: methodName,
      arguments: args,
    });
    const content = serializeToolResult(result);
    audit("tool_result", { name: entry.name, content });
    send("tool_result", { name: entry.name, content });
    return content;
  } catch (e) {
    const content = "[tool error] " + String(e && e.message);
    audit("tool_result", { name: entry.name, content, error: true });
    send("tool_result", { name: entry.name, content });
    return content;
  }
}

async function callProvider(messages, tools, onChunk) {
  const pId = config.provider || "nvidia";
  const info = FREE_PROVIDERS[pId];
  const p = config.providers[pId] || {};
  if (!info) throw new Error("Unknown provider: " + pId);
  const apiKey = p.apiKey || "";
  const baseUrl = p.baseUrl || info.baseUrl;
  const model = p.model || info.defaultModel;
  const systemPrompt = config.systemPrompt || "";

  if (info.format === "anthropic") {
    const anthMessages = [];
    for (const m of messages) {
      if (m.role === "user") {
        anthMessages.push({ role: "user", content: m.text || "" });
      } else if (m.role === "assistant") {
        if (m.tool_calls && m.tool_calls.length) {
          const blocks = [];
          if (m.text) blocks.push({ type: "text", text: m.text });
          for (const t of m.tool_calls) {
            blocks.push({ type: "tool_use", id: t.id, name: t.name, input: t.args || {} });
          }
          anthMessages.push({ role: "assistant", content: blocks });
        } else if (m.text) {
          anthMessages.push({ role: "assistant", content: m.text });
        }
      } else if (m.role === "tool") {
        const last = anthMessages[anthMessages.length - 1];
        const block = { type: "tool_result", tool_use_id: m.toolId, content: m.content || "" };
        if (last && last.role === "user" && Array.isArray(last.content)) {
          last.content.push(block);
        } else {
          anthMessages.push({ role: "user", content: [block] });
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
      body.tools = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.schema,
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
      throw new Error("Anthropic API error " + res.status + ": " + JSON.stringify(data));
    }
    const toolCalls = [];
    let text = "";
    for (const block of data.content || []) {
      if (block.type === "text") text += block.text;
      if (block.type === "tool_use") {
        toolCalls.push({ id: block.id, name: block.name, args: block.input });
      }
    }
    return { text, toolCalls };
  }

  if (info.format === "ollama") {
    const ollamaMessages = messages.map((m) => {
      if (m.role === "tool") {
        return { role: "tool", content: m.content, tool_call_id: m.toolId };
      }
      return { role: m.role, content: m.text || "" };
    });
    const body = {
      model,
      system: systemPrompt,
      messages: ollamaMessages,
      stream: false,
    };
    if (tools.length) {
      body.tools = tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.schema },
      }));
    }
    const res = await fetch(baseUrl + "/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error("Ollama API error " + res.status + ": " + await res.text().catch(() => ""));
    }
    const msg = data.message || {};
    const toolCalls = [];
    for (const tc of (msg.tool_calls || [])) {
      toolCalls.push({ id: tc.id || "tc_" + Math.random().toString(36).slice(2), name: tc.function.name, args: tc.function.arguments || {} });
    }
    return { text: msg.content || "", toolCalls };
  }

  // OpenAI-compatible format (nvidia, openai, openrouter, groq, together)
  const oaMessages = [];
  if (systemPrompt) oaMessages.push({ role: "system", content: systemPrompt });
  for (const m of messages) {
    if (m.role === "user" || m.role === "assistant") {
      oaMessages.push({ role: m.role, content: m.text || "" });
    } else if (m.role === "tool") {
      oaMessages.push({ role: "tool", tool_call_id: m.toolId, content: m.content });
    }
  }
  const body = {
    model,
    messages: oaMessages,
    temperature: 0.7,
    stream: false,
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.schema },
    }));
  }
  const headers = {
    "content-type": "application/json",
  };
  if (apiKey) {
    headers[info.authHeader] = info.authPrefix + apiKey;
  }
  const res = await fetch(baseUrl + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(pId + " API error " + res.status + ": " + JSON.stringify(data));
  }
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  const toolCalls = [];
  for (const tc of (msg && msg.tool_calls) || []) {
    let args = {};
    try {
      args = JSON.parse(tc.function.arguments || "{}");
    } catch (e) {
      args = {};
    }
    toolCalls.push({ id: tc.id, name: tc.function.name, args });
  }
  return { text: (msg && msg.content) || "", toolCalls };
}

async function callProviderStream(messages, tools, onChunk) {
  const pId = config.provider || "nvidia";
  const info = FREE_PROVIDERS[pId];
  const p = config.providers[pId] || {};
  if (!info) throw new Error("Unknown provider: " + pId);
  if (info.format !== "openai") {
    return callProvider(messages, tools, onChunk);
  }
  const apiKey = p.apiKey || "";
  const baseUrl = p.baseUrl || info.baseUrl;
  const model = p.model || info.defaultModel;
  const systemPrompt = config.systemPrompt || "";

  const oaMessages = [];
  if (systemPrompt) oaMessages.push({ role: "system", content: systemPrompt });
  for (const m of messages) {
    if (m.role === "user" || m.role === "assistant") {
      oaMessages.push({ role: m.role, content: m.text || "" });
    } else if (m.role === "tool") {
      oaMessages.push({ role: "tool", tool_call_id: m.toolId, content: m.content });
    }
  }
  const body = {
    model,
    messages: oaMessages,
    temperature: 0.7,
    stream: true,
  };
  if (tools.length) {
    body.tools = tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.schema },
    }));
  }
  const headers = {
    "content-type": "application/json",
    accept: "text/event-stream",
    "cache-control": "no-cache",
  };
  if (apiKey) {
    headers[info.authHeader] = info.authPrefix + apiKey;
  }
  const res = await fetch(baseUrl + "/chat/completions", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(pId + " API error " + res.status + ": " + errText);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  const toolCalls = [];
  const toolCallIndex = {};
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx;
      while ((newlineIdx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        let chunk;
        try {
          chunk = JSON.parse(payload);
        } catch (_e) {
          continue;
        }
        const choice = chunk.choices && chunk.choices[0];
        if (!choice) continue;
        const delta = choice.delta || {};
        if (delta.content) {
          fullText += delta.content;
          onChunk(delta.content);
        }
        if (delta.tool_calls) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index != null ? tc.index : 0;
            if (!toolCallIndex[idx]) {
              toolCallIndex[idx] = { id: tc.id, name: tc.function && tc.function.name, args: "" };
              toolCalls.push(toolCallIndex[idx]);
            }
            const entry = toolCallIndex[idx];
            if (tc.function && tc.function.arguments) entry.args += tc.function.arguments;
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  for (const tc of toolCalls) {
    let args = {};
    try {
      args = JSON.parse(tc.args || "{}");
    } catch (e) {
      args = {};
    }
    tc.args = args;
  }
  return { text: fullText, toolCalls };
}

async function runTask(text) {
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
    !text;
    let step = 0;
    while (step < limit) {
      step += 1;
      send("step", { step, limit });
      send("status", { message: "Thinking (step " + step + "/" + limit + ")" });
      const tools = await listFlattenedTools();
      let resp;
      resp = await callProviderStream(toNvidiaMessages(history), tools, (chunk) => {
        send("assistant_text", { role: "assistant", text: chunk });
      });
      if (resp.text) {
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
        const content = await runTool(tc);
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
    audit("task_error", { error: String(e && e.message) });
    send("error", { message: String(e && e.message) });
  } finally {
    busy = false;
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: "#1a0d10",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

async function registerIpc() {
  ipcMain.handle("dd:settings:get", () => config);
  ipcMain.handle("dd:settings:set", (_e, patch) => {
    if (patch && typeof patch === "object") {
      if (patch.modes)
        config.modes = Object.assign(config.modes, patch.modes);
      if (patch.provider) config.provider = patch.provider;
      if (patch.providers)
        config.providers = Object.assign(config.providers, patch.providers);
      if (patch.mcpServers) config.mcpServers = patch.mcpServers;
      saveConfig();
      audit("settings_changed", {
        keys: Object.keys(patch),
      });
    }
    return config;
  });

  ipcMain.handle("dd:mcp:start", async (_e, name) => {
    try {
      await startServer(name);
      return { ok: true };
    } catch (e) {
      audit("mcp_error", { server: name, error: String(e && e.message) });
      send("mcp", { name, status: "error" });
      return { ok: false, error: String(e && e.message) };
    }
  });
  ipcMain.handle("dd:mcp:stop", async (_e, name) => {
    await stopServer(name);
    return { ok: true };
  });
  ipcMain.handle("dd:mcp:restart", async (_e, name) => {
    try {
      await stopServer(name);
      await startServer(name);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e && e.message) };
    }
  });
  ipcMain.handle("dd:mcp:startAll", async () => {
    const results = {};
    for (const name of Object.keys(config.mcpServers || {})) {
      try {
        await startServer(name);
        results[name] = true;
      } catch (e) {
        results[name] = String(e && e.message);
      }
    }
    return results;
  });
  ipcMain.handle("dd:mcp:status", () => {
    const status = {};
    for (const name of Object.keys(config.mcpServers || {})) {
      status[name] = mcpClients.has(name) ? "running" : "stopped";
    }
    return status;
  });

  ipcMain.handle("dd:task:run", async (_e, text) => {
    runTask(text);
    return { started: true };
  });
  ipcMain.handle("dd:task:reset", () => {
    history = [];
    audit("task_reset", {});
    return { ok: true };
  });

  ipcMain.handle("dd:tools:list", () => listFlattenedTools());

  ipcMain.handle("dd:providers:catalog", () => providerCatalog());

  ipcMain.handle("dd:providers:test", async (_e, testReq) => {
    const req = testReq && typeof testReq === "object" ? testReq : {};
    const pId = typeof req.provider === "string" && req.provider ? req.provider : config.provider || "nvidia";
    const info = FREE_PROVIDERS[pId];
    if (!info) return { ok: false, detail: "Unknown provider: " + pId };
    const apiKey = typeof req.apiKey === "string" ? req.apiKey : "";
    const baseUrl = (typeof req.baseUrl === "string" && req.baseUrl ? req.baseUrl : info.baseUrl).replace(/\/+$/, "");
    const model = typeof req.model === "string" ? req.model : "";
    try {
      let url;
      const headers = { accept: "application/json" };
      if (info.format === "anthropic") {
        url = baseUrl + "/v1/models";
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
      } else if (info.format === "ollama") {
        url = baseUrl + "/api/tags";
      } else {
        url = baseUrl + "/models";
        if (apiKey) headers[info.authHeader] = info.authPrefix + apiKey;
      }
      const res = await fetch(url, { method: "GET", headers });
      let data = null;
      try {
        data = await res.json();
      } catch (_e) {
        data = null;
      }
      if (!res.ok) {
        return { ok: false, detail: "HTTP " + res.status + (data ? " — " + JSON.stringify(data).slice(0, 300) : "") };
      }
      let count = null;
      let modelKnown = null;
      const list = data && Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : Array.isArray(data) ? data : null;
      if (list) {
        count = list.length;
        if (model && list.some((x) => x && (x.id === model || x.name === model))) modelKnown = true;
        else if (model) modelKnown = false;
      }
      const detail =
        "HTTP " + res.status +
        (count !== null ? " — " + count + " models available" : "") +
        (modelKnown === true ? " — model \"" + model + "\" found in catalog" : modelKnown === false ? " — model \"" + model + "\" NOT in catalog (you can still try it)" : "");
      return { ok: true, detail };
    } catch (e) {
      return { ok: false, detail: String(e && e.message ? e.message : e) };
    }
  });

  ipcMain.handle("dd:audit:read", (_e, limit) => {
    try {
      const raw = fs.readFileSync(AUDIT_PATH, "utf8");
      const lines = raw.trim().split("\n").filter(Boolean);
      return lines.slice(-(limit || 200));
    } catch (e) {
      return [];
    }
  });

  ipcMain.handle("dd:open:data", () => {
    shell.openPath(CONFIG_DIR);
    return { ok: true };
  });

  // ---------- cloud sync (Supabase) ----------
  const cloudGuard = async (fn) => {
    try {
      return { ok: true, data: await fn() };
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  };

  ipcMain.handle("dd:db:status", () => cloudGuard(() => cloud.authStatus()));
  ipcMain.handle("dd:auth:requestOtp", (_e, email) =>
    cloudGuard(() => cloud.authRequestOtp(String(email || "").trim()))
  );
  ipcMain.handle("dd:auth:verifyOtp", (_e, req) =>
    cloudGuard(() =>
      cloud.authVerifyOtp(String((req && req.email) || ""), String((req && req.code) || ""))
    )
  );
  ipcMain.handle("dd:auth:signOut", () => cloudGuard(() => cloud.authSignOut()));

  ipcMain.handle("dd:conv:list", () => cloudGuard(() => cloud.convList()));
  ipcMain.handle("dd:conv:create", (_e, title) => cloudGuard(() => cloud.convCreate(title)));
  ipcMain.handle("dd:conv:rename", (_e, req) =>
    cloudGuard(() => cloud.convRename(req && req.id, req && req.title))
  );
  ipcMain.handle("dd:conv:delete", (_e, id) => cloudGuard(() => cloud.convDelete(id)));

  ipcMain.handle("dd:msg:append", (_e, req) =>
    cloudGuard(() =>
      cloud.msgAppend(req && req.conversationId, req && req.kind, req && req.payload)
    )
  );
  ipcMain.handle("dd:msg:list", (_e, conversationId) => cloudGuard(() => cloud.msgList(conversationId)));

  ipcMain.handle("dd:tasks:list", () => cloudGuard(() => cloud.tasksList()));
  ipcMain.handle("dd:tasks:create", (_e, req) =>
    cloudGuard(() => cloud.taskCreate(req && req.goal, req && req.intervalMinutes))
  );
  ipcMain.handle("dd:tasks:update", (_e, req) =>
    cloudGuard(() => cloud.taskUpdate(req && req.id, req))
  );
  ipcMain.handle("dd:tasks:delete", (_e, id) => cloudGuard(() => cloud.taskDelete(id)));
  ipcMain.handle("dd:audit:cloud", (_e, limit) => cloudGuard(() => cloud.auditList(limit)));

  // ---------- Image generation (NVIDIA NIM, OpenAI DALL-E, etc.) ----------
  async function imageGenerate(payload) {
    const req = payload && typeof payload === "object" ? payload : {};
    const pId = typeof req.provider === "string" && req.provider ? req.provider : config.provider || "nvidia";
    const info = FREE_PROVIDERS[pId];
    if (!info) return { ok: false, error: "Unknown provider: " + pId };
    const apiKey = p.apiKey || "";
    const baseUrl = (typeof req.baseUrl === "string" && req.baseUrl ? req.baseUrl : info.baseUrl).replace(/\/+$/, "");
    const model = typeof req.model === "string" ? req.model : info.defaultModel;
    const prompt = typeof req.prompt === "string" ? req.prompt : "";
    const size = typeof req.size === "string" ? req.size : "1024x1024";

    if (!prompt) throw new Error("Prompt is required");

    const headers = {
      "content-type": "application/json",
    };
    if (apiKey) headers[info.authHeader] = info.authPrefix + apiKey;

    let url, body;
    if (info.format === "anthropic") {
      // Anthropic doesn't support image generation via this path
      throw new Error("Image generation not supported for Anthropic provider");
    } else if (info.format === "ollama") {
      throw new Error("Image generation not supported for Ollama provider");
    } else {
      // OpenAI-compatible format (nvidia, openai, openrouter, groq, together)
      url = baseUrl + "/images/generations";
      body = {
        model,
        prompt,
        n: 1,
        size,
      };
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(pId + " image generation error " + res.status + ": " + JSON.stringify(data));
    }

    const images = [];
    const dataArray = data.data || [];
    for (const item of dataArray) {
      if (item.b64_json) {
        images.push({ kind: "b64", data: item.b64_json });
      } else if (item.url) {
        images.push({ kind: "url", url: item.url });
      }
    }
    return { images };
  }

  ipcMain.handle("dd:image:generate", async (_e, payload) => cloudGuard(() => imageGenerate(payload)));
}

// Scheduled agent tasks: check every 60s while the app is open (v1 scope).
function startTaskScheduler() {
  setInterval(async () => {
    try {
      const due = await cloud.dueTasks();
      for (const t of due) {
        if (busy) break; // one task at a time; re-checked next tick
        await cloud.markTaskRun(t.id, t.interval_minutes);
        audit("scheduled_task_start", { id: t.id, goal: String(t.goal).slice(0, 200) });
        runTask(t.goal);
      }
    } catch (_e) {
      // best effort
    }
  }, 60000);
}

app.whenReady().then(() => {
  loadConfig();
  audit("app_start", {});
  registerIpc();
  createWindow();
  startTaskScheduler();
});

app.on("before-quit", async () => {
  for (const name of Array.from(mcpClients.keys())) {
    try {
      await stopServer(name);
    } catch (e) {
      // ignore
    }
  }
});

app.on("window-all-closed", () => {
  app.quit();
});
