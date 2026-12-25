// Prompt Library: local saved prompts with add/edit/use/copy/delete.

import {
  byId,
  copyText,
  errorMessage,
  maybeById,
  on,
  storageGet,
  storageSet,
  toast,
  uid,
} from "./core";
import { confirmDialog } from "./dialogs";
import { icon } from "./icons";
import { navigate } from "./router";

const PROMPTS_KEY = "devils-desktop.prompts";

interface SavedPrompt {
  id: string;
  title: string;
  body: string;
  updatedAt: string;
}

let prompts: SavedPrompt[] = [];
let editingId: string | null = null;
let libraryInit = false;

function loadPrompts(): SavedPrompt[] {
  const raw = storageGet(PROMPTS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: SavedPrompt[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const row = item as Partial<SavedPrompt>;
      if (typeof row.id !== "string" || !row.id) continue;
      if (typeof row.title !== "string" || typeof row.body !== "string") continue;
      out.push({
        id: row.id,
        title: row.title,
        body: row.body,
        updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : new Date().toISOString(),
      });
    }
    return out;
  } catch {
    return [];
  }
}

function persistPrompts(): boolean {
  const ok = storageSet(PROMPTS_KEY, JSON.stringify(prompts));
  if (!ok) toast("Could not save prompts to local storage.", "error");
  return ok;
}

function clearFormErrors(): void {
  byId("prompt-form-error").textContent = "";
  byId("prompt-title").classList.remove("is-invalid");
  byId("prompt-body").classList.remove("is-invalid");
}

function updateFormMode(): void {
  const editing = editingId !== null;
  byId("prompt-form-title").textContent = editing ? "Edit prompt" : "New prompt";
  byId("prompt-save-btn").textContent = editing ? "Update prompt" : "Save prompt";
  const cancel = byId<HTMLButtonElement>("prompt-cancel-btn");
  cancel.hidden = !editing;
}

function resetForm(): void {
  editingId = null;
  byId<HTMLInputElement>("prompt-title").value = "";
  byId<HTMLTextAreaElement>("prompt-body").value = "";
  clearFormErrors();
  updateFormMode();
}

function startEdit(prompt: SavedPrompt): void {
  editingId = prompt.id;
  byId<HTMLInputElement>("prompt-title").value = prompt.title;
  byId<HTMLTextAreaElement>("prompt-body").value = prompt.body;
  clearFormErrors();
  updateFormMode();
  const titleInput = byId<HTMLInputElement>("prompt-title");
  titleInput.focus();
  titleInput.setSelectionRange(titleInput.value.length, titleInput.value.length);
}

function sortedPrompts(): SavedPrompt[] {
  return [...prompts].sort((a, b) => {
    const ta = new Date(a.updatedAt || 0).getTime() || 0;
    const tb = new Date(b.updatedAt || 0).getTime() || 0;
    return tb - ta;
  });
}

function buildEmptyState(): HTMLElement {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  const iconEl = document.createElement("span");
  iconEl.className = "empty-state-icon";
  iconEl.innerHTML = icon("book", 20);
  const titleEl = document.createElement("div");
  titleEl.className = "empty-state-title";
  titleEl.textContent = "No saved prompts";
  const descEl = document.createElement("div");
  descEl.textContent = "Save a prompt on the left to reuse it from Home.";
  empty.append(iconEl, titleEl, descEl);
  return empty;
}

function renderPrompts(): void {
  const list = byId("prompt-list");
  list.textContent = "";
  const rows = sortedPrompts();
  if (rows.length === 0) {
    list.appendChild(buildEmptyState());
    return;
  }
  const frag = document.createDocumentFragment();
  for (const prompt of rows) {
    const item = document.createElement("div");
    item.className = "prompt-item";
    item.dataset.promptId = prompt.id;

    const head = document.createElement("div");
    head.className = "prompt-item-head";
    const titleEl = document.createElement("span");
    titleEl.className = "prompt-item-title";
    titleEl.textContent = prompt.title;
    head.appendChild(titleEl);

    const bodyEl = document.createElement("p");
    bodyEl.className = "prompt-item-body";
    bodyEl.textContent = prompt.body;

    const actions = document.createElement("div");
    actions.className = "prompt-item-actions";

    const useBtn = document.createElement("button");
    useBtn.type = "button";
    useBtn.className = "btn btn-primary btn-sm";
    useBtn.textContent = "Use";
    useBtn.title = `Use “${prompt.title}” in Home`;
    useBtn.setAttribute("aria-label", `Use prompt ${prompt.title}`);
    useBtn.addEventListener("click", () => {
      const composer = maybeById<HTMLTextAreaElement>("home-composer");
      navigate("home");
      if (!composer) return;
      composer.value = prompt.body;
      composer.focus();
      composer.setSelectionRange(composer.value.length, composer.value.length);
    });

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "btn btn-secondary btn-sm";
    copyBtn.textContent = "Copy";
    copyBtn.setAttribute("aria-label", `Copy prompt ${prompt.title}`);
    copyBtn.addEventListener("click", () => {
      void copyText(prompt.body).then((ok) => {
        if (ok) toast("Prompt copied to clipboard.", "ok");
        else toast("Could not copy prompt to clipboard.", "error");
      });
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-ghost btn-sm";
    editBtn.textContent = "Edit";
    editBtn.setAttribute("aria-label", `Edit prompt ${prompt.title}`);
    editBtn.addEventListener("click", () => startEdit(prompt));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "btn btn-ghost btn-sm";
    deleteBtn.textContent = "Delete";
    deleteBtn.setAttribute("aria-label", `Delete prompt ${prompt.title}`);
    deleteBtn.addEventListener("click", () => {
      void deletePrompt(prompt);
    });

    actions.append(useBtn, copyBtn, editBtn, deleteBtn);
    item.append(head, bodyEl, actions);
    frag.appendChild(item);
  }
  list.appendChild(frag);
}

async function deletePrompt(prompt: SavedPrompt): Promise<void> {
  const shortTitle = prompt.title.length > 80 ? `${prompt.title.slice(0, 77)}…` : prompt.title;
  const ok = await confirmDialog({
    title: "Delete prompt",
    message: `Delete “${shortTitle}”?`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  prompts = prompts.filter((p) => p.id !== prompt.id);
  persistPrompts();
  if (editingId === prompt.id) resetForm();
  renderPrompts();
  toast("Prompt deleted.", "ok");
}

function submitPromptForm(): void {
  const titleInput = byId<HTMLInputElement>("prompt-title");
  const bodyInput = byId<HTMLTextAreaElement>("prompt-body");
  const formError = byId("prompt-form-error");
  const title = titleInput.value.trim();
  const body = bodyInput.value.trim();

  clearFormErrors();
  let firstInvalid: HTMLElement | null = null;
  if (!title) {
    titleInput.classList.add("is-invalid");
    firstInvalid = titleInput;
  }
  if (!body) {
    bodyInput.classList.add("is-invalid");
    if (!firstInvalid) firstInvalid = bodyInput;
  }
  if (firstInvalid) {
    const missing: string[] = [];
    if (!title) missing.push("title");
    if (!body) missing.push("prompt text");
    formError.textContent = `Enter a ${missing.join(" and ")} before saving.`;
    firstInvalid.focus();
    return;
  }

  const now = new Date().toISOString();
  if (editingId) {
    const existing = prompts.find((p) => p.id === editingId);
    if (existing) {
      existing.title = title;
      existing.body = body;
      existing.updatedAt = now;
      if (!persistPrompts()) return;
      toast("Prompt updated.", "ok");
    } else {
      prompts.push({ id: uid("prompt"), title, body, updatedAt: now });
      if (!persistPrompts()) return;
      toast("Prompt saved.", "ok");
    }
  } else {
    prompts.push({ id: uid("prompt"), title, body, updatedAt: now });
    if (!persistPrompts()) return;
    toast("Prompt saved.", "ok");
  }
  resetForm();
  renderPrompts();
}

function syncFromStorage(): void {
  prompts = loadPrompts();
  if (editingId && !prompts.some((p) => p.id === editingId)) resetForm();
  renderPrompts();
}

export function initLibrary(): void {
  if (libraryInit) return;
  libraryInit = true;

  prompts = loadPrompts();
  updateFormMode();
  renderPrompts();

  const form = byId<HTMLFormElement>("prompt-form");
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    try {
      submitPromptForm();
    } catch (err) {
      byId("prompt-form-error").textContent = `Could not save prompt: ${errorMessage(err)}`;
    }
  });

  byId("prompt-cancel-btn").addEventListener("click", () => {
    resetForm();
    byId<HTMLInputElement>("prompt-title").focus();
  });

  const titleInput = byId<HTMLInputElement>("prompt-title");
  titleInput.addEventListener("input", () => {
    titleInput.classList.remove("is-invalid");
    if (byId("prompt-body").classList.contains("is-invalid") === false) byId("prompt-form-error").textContent = "";
  });
  const bodyInput = byId<HTMLTextAreaElement>("prompt-body");
  bodyInput.addEventListener("input", () => {
    bodyInput.classList.remove("is-invalid");
    if (!titleInput.classList.contains("is-invalid")) byId("prompt-form-error").textContent = "";
  });

  on("library:refresh", () => syncFromStorage());
  on("view:changed", (view) => {
    if (view === "library") renderPrompts();
  });
}
