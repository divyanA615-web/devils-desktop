// Sidebar data flows: MCP servers, tools, knowledge documents, scheduled tasks, Cloud state.

import type { Document, ScheduledTask, SupabaseStatus } from "../shared/types";
import { byId, ddApi, emit, errorMessage, maybeById, on, toast } from "./core";
import { confirmDialog, closeLayer, openLayer } from "./dialogs";
import { loadConversations } from "./conversations";
import { isCloudMode, state } from "./state";

// ───────────── Tools ─────────────

export async function refreshTools(): Promise<void> {
  try {
    const list = await ddApi.toolsList();
    state.tools = Array.isArray(list) ? list : [];
  } catch (err) {
    state.tools = [];
    toast(`Could not load active tools: ${errorMessage(err)}`, "error");
  }
  emit("tools:changed");
}

// ───────────── MCP servers ─────────────

export async function refreshMcpData(): Promise<string | null> {
  let error: string | null = null;
  try {
    const status = await ddApi.mcpStatus();
    const next: Record<string, string> = {};
    if (status && typeof status === "object") {
      for (const [name, value] of Object.entries(status)) {
        next[name] = typeof value === "string" && value ? value : "unknown";
      }
    }
    state.mcpStatus = next;
  } catch (err) {
    error = errorMessage(err);
  }
  emit("mcp:changed");
  await refreshTools();
  return error;
}

export async function startMcp(name: string): Promise<void> {
  try {
    const resp = await ddApi.mcpStart(name);
    if (resp && resp.ok) toast(`Started ${name}`, "ok");
    else toast(`Could not start ${name}: ${resp?.error || "unknown error"}`, "error");
  } catch (err) {
    toast(`Could not start ${name}: ${errorMessage(err)}`, "error");
  }
  const err = await refreshMcpData();
  if (err) toast(`Could not refresh MCP status: ${err}`, "error");
}

export async function stopMcp(name: string): Promise<void> {
  try {
    const resp = await ddApi.mcpStop(name);
    if (resp && resp.ok) toast(`Stopped ${name}`, "ok");
    else toast(`Could not stop ${name}: ${resp?.error || "unknown error"}`, "error");
  } catch (err) {
    toast(`Could not stop ${name}: ${errorMessage(err)}`, "error");
  }
  const err = await refreshMcpData();
  if (err) toast(`Could not refresh MCP status: ${err}`, "error");
}

export async function restartMcp(name: string): Promise<void> {
  try {
    const resp = await ddApi.mcpRestart(name);
    if (resp && resp.ok) toast(`Restarted ${name}`, "ok");
    else toast(`Could not restart ${name}: ${resp?.error || "unknown error"}`, "error");
  } catch (err) {
    toast(`Could not restart ${name}: ${errorMessage(err)}`, "error");
  }
  const err = await refreshMcpData();
  if (err) toast(`Could not refresh MCP status: ${err}`, "error");
}

export async function startAllMcp(): Promise<void> {
  try {
    const res = await ddApi.mcpStartAll();
    const entries = res && typeof res === "object" ? Object.entries(res) : [];
    if (entries.length === 0) {
      toast("No MCP servers configured.", "info");
    } else {
      const failed = entries.filter(([, value]) => value !== true);
      if (failed.length === 0) {
        toast(`Started ${entries.length} MCP server${entries.length === 1 ? "" : "s"}.`, "ok");
      } else {
        toast(
          `Started ${entries.length - failed.length}/${entries.length} MCP servers. Failed: ${failed
            .map(([name]) => name)
            .join(", ")}`,
          "error"
        );
      }
    }
  } catch (err) {
    toast(`Could not start MCP servers: ${errorMessage(err)}`, "error");
  }
  const err = await refreshMcpData();
  if (err) toast(`Could not refresh MCP status: ${err}`, "error");
}

export async function refreshMcpAction(): Promise<void> {
  const err = await refreshMcpData();
  if (err) toast(`Could not refresh MCP status: ${err}`, "error");
  else toast("MCP status refreshed.", "info");
}

// ───────────── Knowledge documents ─────────────

export async function refreshDocuments(): Promise<void> {
  if (!isCloudMode()) {
    state.documents = [];
    emit("knowledge:changed");
    return;
  }
  try {
    const resp = await ddApi.docList();
    if (resp && resp.ok && Array.isArray(resp.data)) {
      state.documents = resp.data;
    } else {
      state.documents = [];
      toast(`Could not load knowledge documents: ${resp?.error || "unknown error"}`, "error");
    }
  } catch (err) {
    state.documents = [];
    toast(`Could not load knowledge documents: ${errorMessage(err)}`, "error");
  }
  emit("knowledge:changed");
}

export async function pickAndUploadDocument(): Promise<void> {
  if (state.uploading) return;
  if (!isCloudMode()) {
    toast("Sign in to Cloud in Settings to attach and index documents.", "warn");
    return;
  }
  let picked: { filePath: string; name: string; mimeType: string } | null = null;
  try {
    picked = await ddApi.pickDocument();
  } catch (err) {
    toast(`Could not open the file picker: ${errorMessage(err)}`, "error");
    return;
  }
  if (!picked || !picked.filePath) return;

  state.uploading = true;
  emit("uploading:changed", true);
  emit("knowledge:changed");
  try {
    const resp = await ddApi.docUpload({ filePath: picked.filePath, mimeType: picked.mimeType });
    if (resp && resp.ok) {
      toast(`Indexed ${resp.data?.name || picked.name}`, "ok");
    } else {
      toast(`Upload failed: ${resp?.error || "unknown error"}`, "error");
    }
  } catch (err) {
    toast(`Upload failed: ${errorMessage(err)}`, "error");
  } finally {
    state.uploading = false;
    emit("uploading:changed", false);
  }
  await refreshDocuments();
}

export async function deleteDocument(doc: Document): Promise<void> {
  const ok = await confirmDialog({
    title: "Delete document",
    message: `Delete “${doc.name}”? It will be removed from your knowledge base.`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  try {
    const resp = await ddApi.docDelete(doc.id);
    if (!resp || !resp.ok) {
      toast(`Could not delete document: ${resp?.error || "unknown error"}`, "error");
      return;
    }
    toast(`Deleted ${doc.name}`, "ok");
  } catch (err) {
    toast(`Could not delete document: ${errorMessage(err)}`, "error");
    return;
  }
  await refreshDocuments();
}

// ───────────── Scheduled tasks ─────────────

export async function refreshTasks(): Promise<void> {
  if (!isCloudMode()) {
    state.tasks = [];
    emit("tasks:changed");
    return;
  }
  try {
    const resp = await ddApi.tasksList();
    if (resp && resp.ok && Array.isArray(resp.data)) {
      state.tasks = resp.data;
    } else {
      state.tasks = [];
      toast(`Could not load scheduled tasks: ${resp?.error || "unknown error"}`, "error");
    }
  } catch (err) {
    state.tasks = [];
    toast(`Could not load scheduled tasks: ${errorMessage(err)}`, "error");
  }
  emit("tasks:changed");
}

export function openTaskModal(): void {
  const modal = byId("task-modal");
  const form = byId<HTMLFormElement>("task-form");
  const goal = byId<HTMLTextAreaElement>("task-goal");
  const interval = byId<HTMLInputElement>("task-interval");
  const errGoal = byId("err-task-goal");
  const errInterval = byId("err-task-interval");
  const formError = byId("task-form-error");
  const note = byId("task-cloud-note");
  const openCloud = byId<HTMLButtonElement>("task-open-cloud-btn");
  const submit = byId<HTMLButtonElement>("task-submit-btn");

  form.reset();
  goal.value = "";
  interval.value = "60";
  errGoal.textContent = "";
  errInterval.textContent = "";
  formError.textContent = "";
  goal.classList.remove("is-invalid");
  interval.classList.remove("is-invalid");
  submit.textContent = "Create task";
  submit.disabled = !isCloudMode();
  note.hidden = isCloudMode();
  openCloud.hidden = isCloudMode();

  openLayer(modal);
  window.setTimeout(() => goal.focus(), 0);
}

export async function toggleTask(task: ScheduledTask): Promise<void> {
  try {
    const resp = await ddApi.tasksUpdate({ id: task.id, enabled: !task.enabled });
    if (!resp || !resp.ok) {
      toast(`Could not update task: ${resp?.error || "unknown error"}`, "error");
      return;
    }
    toast(task.enabled ? "Scheduled task paused." : "Scheduled task resumed.", "ok");
  } catch (err) {
    toast(`Could not update task: ${errorMessage(err)}`, "error");
    return;
  }
  await refreshTasks();
}

export async function deleteTask(task: ScheduledTask): Promise<void> {
  const goalText = task.goal.length > 80 ? `${task.goal.slice(0, 77)}…` : task.goal;
  const ok = await confirmDialog({
    title: "Delete scheduled task",
    message: `Delete scheduled task “${goalText}”?`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  try {
    const resp = await ddApi.tasksDelete(task.id);
    if (!resp || !resp.ok) {
      toast(`Could not delete task: ${resp?.error || "unknown error"}`, "error");
      return;
    }
    toast("Scheduled task deleted.", "ok");
  } catch (err) {
    toast(`Could not delete task: ${errorMessage(err)}`, "error");
    return;
  }
  await refreshTasks();
}

async function submitTaskForm(): Promise<void> {
  const modal = byId("task-modal");
  const goalInput = byId<HTMLTextAreaElement>("task-goal");
  const intervalInput = byId<HTMLInputElement>("task-interval");
  const errGoal = byId("err-task-goal");
  const errInterval = byId("err-task-interval");
  const formError = byId("task-form-error");
  const submit = byId<HTMLButtonElement>("task-submit-btn");

  const goal = goalInput.value.trim();
  const intervalRaw = intervalInput.value.trim();
  const interval = Number(intervalRaw);

  errGoal.textContent = "";
  errInterval.textContent = "";
  formError.textContent = "";
  goalInput.classList.remove("is-invalid");
  intervalInput.classList.remove("is-invalid");

  let firstInvalid: HTMLElement | null = null;
  if (!goal) {
    errGoal.textContent = "Goal is required.";
    goalInput.classList.add("is-invalid");
    firstInvalid = goalInput;
  }
  if (!/^\d+$/.test(intervalRaw) || !Number.isInteger(interval) || interval < 1 || interval > 10080) {
    errInterval.textContent = "Enter a whole number of minutes between 1 and 10080.";
    intervalInput.classList.add("is-invalid");
    if (!firstInvalid) firstInvalid = intervalInput;
  }
  if (firstInvalid) {
    formError.textContent = "Fix the highlighted fields before creating the task.";
    firstInvalid.focus();
    return;
  }
  if (!isCloudMode()) {
    formError.textContent = "Sign in to Cloud in Settings to create scheduled tasks.";
    return;
  }

  submit.disabled = true;
  submit.textContent = "Creating…";
  try {
    const resp = await ddApi.tasksCreate({ goal, intervalMinutes: interval });
    if (!resp || !resp.ok) {
      formError.textContent = resp?.error || "Could not create the scheduled task.";
      return;
    }
    toast("Scheduled task created.", "ok");
    closeLayer(modal);
    await refreshTasks();
  } catch (err) {
    formError.textContent = errorMessage(err);
  } finally {
    submit.disabled = !isCloudMode();
    submit.textContent = "Create task";
  }
}

// ───────────── Cloud status ─────────────

export async function refreshCloudState(): Promise<SupabaseStatus> {
  let configured = false;
  let signedIn = false;
  let email: string | null = null;
  let userId: string | null = null;
  let error: string | null = null;
  try {
    const resp = await ddApi.dbStatus();
    if (resp && resp.ok && resp.data) {
      configured = Boolean(resp.data.configured);
      signedIn = Boolean(resp.data.signedIn);
      email = resp.data.email ?? null;
      userId = resp.data.userId ?? null;
      error = resp.data.error ?? null;
    } else {
      error = resp?.error || "Could not read Cloud status.";
    }
  } catch (err) {
    error = errorMessage(err);
  }
  state.cloud = {
    configured,
    signedIn: configured && signedIn,
    email,
    userId,
    error,
    loaded: true,
  };
  emit("cloud:changed");
  await loadConversations();
  await Promise.all([refreshTasks(), refreshDocuments()]);

  const status: SupabaseStatus = { configured, signedIn: state.cloud.signedIn };
  if (state.cloud.email) status.email = state.cloud.email;
  if (state.cloud.userId) status.userId = state.cloud.userId;
  if (state.cloud.error) status.error = state.cloud.error;
  return status;
}

// ───────────── Task modal wiring ─────────────

let panelsInit = false;

export function initPanels(): void {
  if (panelsInit) return;
  panelsInit = true;

  const modal = byId("task-modal");
  const form = byId<HTMLFormElement>("task-form");

  const close = (): void => {
    closeLayer(modal);
  };

  byId("task-close-btn").addEventListener("click", close);
  byId("task-cancel-btn").addEventListener("click", close);
  byId("task-open-cloud-btn").addEventListener("click", () => {
    close();
    emit("settings:open", "cloud");
  });
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    void submitTaskForm();
  });

  on("task:open", () => openTaskModal());
}
