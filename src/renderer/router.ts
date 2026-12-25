// View routing between Home, Chat, History and Prompt Library screens.

import { byId, emit, type View } from "./core";
import { state } from "./state";

export function syncExportButton(): void {
  const exportBtn = byId<HTMLButtonElement>("export-btn");
  exportBtn.hidden = !(state.view === "chat" && Boolean(state.activeConvId));
}

export function navigate(view: View): void {
  state.view = view;
  for (const screen of Array.from(document.querySelectorAll<HTMLElement>(".screen"))) {
    screen.hidden = screen.dataset.screen !== view;
  }
  for (const btn of Array.from(document.querySelectorAll<HTMLElement>("[data-nav]"))) {
    if (btn.dataset.nav === view) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  }
  syncExportButton();
  if (view === "history") emit("history:refresh");
  if (view === "library") emit("library:refresh");
  emit("view:changed", view);
}
