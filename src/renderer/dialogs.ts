// Layer stack for modals / palette, plus confirm and prompt dialogs.

import { maybeById } from "./core";

interface LayerEntry {
  el: HTMLElement;
  onClose?: () => void;
  returnFocus: HTMLElement | null;
  onBackdrop: (ev: MouseEvent) => void;
}

const layers: LayerEntry[] = [];
let globalListenersAttached = false;

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

function isVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if (el.closest("[hidden]")) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return true;
}

function getFocusable(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isVisible);
}

function focusFirst(root: HTMLElement): void {
  const focusable = getFocusable(root);
  if (focusable.length > 0) {
    focusable[0].focus();
    return;
  }
  const dialog = root.querySelector<HTMLElement>(".modal, .palette");
  if (dialog) {
    if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
    dialog.focus();
  }
}

function topLayer(): LayerEntry | null {
  return layers.length > 0 ? layers[layers.length - 1] : null;
}

function dismissTop(): void {
  const top = topLayer();
  if (!top) return;
  const { onClose } = top;
  removeLayer(top.el);
  if (onClose) onClose();
}

function removeLayer(el: HTMLElement): void {
  const idx = layers.findIndex((entry) => entry.el === el);
  if (idx === -1) return;
  const [entry] = layers.splice(idx, 1);
  el.removeEventListener("click", entry.onBackdrop);
  el.hidden = true;
  if (entry.returnFocus && document.contains(entry.returnFocus) && isVisible(entry.returnFocus)) {
    entry.returnFocus.focus();
  }
}

function onGlobalKeydown(ev: KeyboardEvent): void {
  const top = topLayer();
  if (!top) return;
  if (ev.key === "Escape") {
    ev.preventDefault();
    ev.stopPropagation();
    dismissTop();
    return;
  }
  if (ev.key === "Tab") {
    const focusable = getFocusable(top.el);
    if (focusable.length === 0) {
      ev.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (ev.shiftKey) {
      if (!active || active === first || !top.el.contains(active)) {
        ev.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !top.el.contains(active)) {
      ev.preventDefault();
      first.focus();
    }
  }
}

function attachGlobalListeners(): void {
  if (globalListenersAttached) return;
  globalListenersAttached = true;
  document.addEventListener("keydown", onGlobalKeydown, true);
}

export function openLayer(el: HTMLElement, onClose?: () => void): void {
  attachGlobalListeners();
  if (layers.some((entry) => entry.el === el)) return;
  const active = document.activeElement;
  const returnFocus = active instanceof HTMLElement ? active : null;
  el.hidden = false;
  const onBackdrop = (ev: MouseEvent) => {
    if (ev.target === el && layers[layers.length - 1]?.el === el) {
      dismissTop();
    }
  };
  el.addEventListener("click", onBackdrop);
  layers.push({ el, onClose, returnFocus, onBackdrop });
  focusFirst(el);
}

export function closeLayer(el: HTMLElement): void {
  removeLayer(el);
}

export function isLayerOpen(el: HTMLElement): boolean {
  return layers.some((entry) => entry.el === el);
}

export function hasOpenLayer(): boolean {
  return layers.length > 0;
}

// ───────────── Confirm / prompt dialogs ─────────────

interface DialogElements {
  modal: HTMLElement;
  title: HTMLElement;
  message: HTMLElement;
  inputWrap: HTMLElement;
  inputLabel: HTMLElement;
  input: HTMLInputElement;
  error: HTMLElement;
  confirmBtn: HTMLButtonElement;
  cancelBtn: HTMLButtonElement;
}

let dialogEls: DialogElements | null = null;
let dialogInit = false;
let dialogSettle: ((value: unknown) => void) | null = null;

function getDialogEls(): DialogElements | null {
  const modal = maybeById("dialog-modal");
  if (!modal) return null;
  if (dialogEls && dialogEls.modal === modal) return dialogEls;
  const title = maybeById("dialog-title");
  const message = maybeById("dialog-message");
  const inputWrap = maybeById("dialog-input-wrap");
  const inputLabel = maybeById("dialog-input-label");
  const input = maybeById<HTMLInputElement>("dialog-input");
  const error = maybeById("dialog-error");
  const confirmBtn = maybeById<HTMLButtonElement>("dialog-confirm-btn");
  const cancelBtn = maybeById<HTMLButtonElement>("dialog-cancel-btn");
  if (!title || !message || !inputWrap || !inputLabel || !input || !error || !confirmBtn || !cancelBtn) {
    return null;
  }
  dialogEls = { modal, title, message, inputWrap, inputLabel, input, error, confirmBtn, cancelBtn };
  return dialogEls;
}

function settleDialog(value: unknown): void {
  const els = getDialogEls();
  const resolve = dialogSettle;
  dialogSettle = null;
  if (els) {
    els.error.textContent = "";
    els.input.classList.remove("is-invalid");
  }
  if (resolve) resolve(value);
}

export function initDialogs(): void {
  const els = getDialogEls();
  if (!els || dialogInit) return;
  dialogInit = true;
  els.confirmBtn.addEventListener("click", () => {
    if (!dialogEls || !dialogSettle) return;
    if (!dialogEls.inputWrap.hidden) {
      const value = dialogEls.input.value.trim();
      if (!value) {
        dialogEls.error.textContent = "A value is required.";
        dialogEls.input.classList.add("is-invalid");
        dialogEls.input.focus();
        return;
      }
      settleDialog(value);
      closeLayer(dialogEls.modal);
      return;
    }
    settleDialog(true);
    closeLayer(els.modal);
  });
  els.cancelBtn.addEventListener("click", () => {
    const isPrompt = !els.inputWrap.hidden;
    settleDialog(isPrompt ? null : false);
    closeLayer(els.modal);
  });
  els.input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      els.confirmBtn.click();
    }
  });
  els.input.addEventListener("input", () => {
    els.error.textContent = "";
    els.input.classList.remove("is-invalid");
  });
  // Dismiss via Escape / backdrop closes without a confirm click: resolve as cancel.
  // We do this by listening to clicks on the backdrop and checking after the layer closes.
}

function prepareDialog(): DialogElements | null {
  const els = getDialogEls();
  if (!els) return null;
  if (dialogSettle) {
    const prev = dialogSettle;
    dialogSettle = null;
    prev(els.inputWrap.hidden ? false : null);
    closeLayer(els.modal);
  }
  return els;
}

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export function confirmDialog(opts: ConfirmOptions): Promise<boolean> {
  const els = prepareDialog();
  if (!els) {
    // Last-resort fallback should never be hit in the real UI.
    try {
      return Promise.resolve(window.confirm(opts.message));
    } catch {
      return Promise.resolve(false);
    }
  }
  els.title.textContent = opts.title || "Confirm";
  els.message.hidden = false;
  els.message.textContent = opts.message;
  els.inputWrap.hidden = true;
  els.error.textContent = "";
  els.confirmBtn.textContent = opts.confirmLabel || "Confirm";
  els.cancelBtn.textContent = opts.cancelLabel || "Cancel";
  els.confirmBtn.className = opts.danger ? "btn btn-danger" : "btn btn-primary";
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    dialogSettle = (value) => finish(value === true);
    openLayer(els.modal, () => finish(false));
    window.setTimeout(() => els.cancelBtn.focus(), 0);
  });
}

export interface PromptOptions {
  title?: string;
  message?: string;
  label?: string;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  placeholder?: string;
}

export function promptDialog(opts: PromptOptions): Promise<string | null> {
  const els = prepareDialog();
  if (!els) {
    try {
      return Promise.resolve(window.prompt(opts.message || opts.title || "Enter a value", opts.initialValue || ""));
    } catch {
      return Promise.resolve(null);
    }
  }
  els.title.textContent = opts.title || "Edit";
  els.message.textContent = opts.message || "";
  els.message.hidden = !opts.message;
  els.inputWrap.hidden = false;
  els.inputLabel.textContent = opts.label || "Value";
  els.input.value = opts.initialValue || "";
  els.input.placeholder = opts.placeholder || "";
  els.error.textContent = "";
  els.input.classList.remove("is-invalid");
  els.confirmBtn.textContent = opts.confirmLabel || "Save";
  els.cancelBtn.textContent = opts.cancelLabel || "Cancel";
  els.confirmBtn.className = "btn btn-primary";
  return new Promise<string | null>((resolve) => {
    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    dialogSettle = (value) => finish(typeof value === "string" ? value : null);
    openLayer(els.modal, () => finish(null));
    window.setTimeout(() => {
      els.input.focus();
      els.input.select();
    }, 0);
  });
}
