// Audit log modal: local device log or Cloud audit trail (when signed in).

import type { AuditEvent } from "../shared/types";
import { byId, ddApi, errorMessage, maybeById, on } from "./core";
import { closeLayer, isLayerOpen, openLayer } from "./dialogs";
import { isCloudMode } from "./state";

let auditInit = false;
let auditSeq = 0;

function setAuditRows(rows: string[]): void {
  const list = byId("audit-list");
  list.textContent = "";
  if (rows.length === 0) {
    const empty = document.createElement("p");
    empty.className = "side-hint";
    empty.textContent = "No audit events recorded yet.";
    list.appendChild(empty);
    return;
  }
  const frag = document.createDocumentFragment();
  for (const line of rows) {
    const row = document.createElement("div");
    row.className = "audit-row";
    row.textContent = line;
    frag.appendChild(row);
  }
  list.appendChild(frag);
}

function formatCloudEvent(ev: AuditEvent): string {
  const ts = typeof ev.ts === "string" ? ev.ts : "";
  const event = typeof ev.event === "string" ? ev.event : "event";
  let details = "";
  if (ev.details && typeof ev.details === "object") {
    const keys = Object.keys(ev.details);
    if (keys.length > 0) {
      try {
        details = ` ${JSON.stringify(ev.details)}`;
      } catch {
        details = "";
      }
    }
  }
  return `[${ts}] ${event}${details}`;
}

function setMeta(text: string): void {
  const meta = maybeById("audit-meta");
  if (meta) meta.textContent = text;
}

async function loadLocalAudit(seq: number, note: string): Promise<void> {
  setMeta("Loading local device log…");
  try {
    const lines = await ddApi.auditRead(200);
    if (seq !== auditSeq) return;
    const rows = Array.isArray(lines)
      ? lines
          .filter((line): line is string => typeof line === "string" && line.trim().length > 0)
          .slice()
          .reverse()
      : [];
    setAuditRows(rows);
    const suffix = note ? ` · ${note}` : "";
    setMeta(`Local device log · ${rows.length} event${rows.length === 1 ? "" : "s"}${suffix}`);
  } catch (err) {
    if (seq !== auditSeq) return;
    setAuditRows([]);
    setMeta(`Could not load local device log: ${errorMessage(err)}`);
  }
}

export async function refreshAudit(): Promise<void> {
  const sourceEl = maybeById<HTMLSelectElement>("audit-source");
  if (!sourceEl) return;
  const seq = ++auditSeq;
  let source = sourceEl.value === "cloud" ? "cloud" : "local";

  if (source === "cloud" && !isCloudMode()) {
    sourceEl.value = "local";
    await loadLocalAudit(
      seq,
      "Sign in to Cloud in Settings to view the Cloud audit log — showing the local device log."
    );
    return;
  }

  if (source === "local") {
    await loadLocalAudit(seq, "");
    return;
  }

  // Cloud audit requires an active Cloud session.
  setMeta("Loading Cloud audit log…");
  try {
    const resp = await ddApi.auditCloudRead(200);
    if (seq !== auditSeq) return;
    if (resp && resp.ok && Array.isArray(resp.data)) {
      const rows = resp.data.map(formatCloudEvent);
      setAuditRows(rows);
      setMeta(`Cloud audit log · ${rows.length} event${rows.length === 1 ? "" : "s"}`);
      return;
    }
    const reason = resp?.error || "unknown error";
    await loadLocalAudit(
      seq,
      `Could not load Cloud audit log (${reason}) — showing the local device log.`
    );
  } catch (err) {
    if (seq !== auditSeq) return;
    await loadLocalAudit(
      seq,
      `Could not load Cloud audit log (${errorMessage(err)}) — showing the local device log.`
    );
  }
}

export function openAudit(): void {
  const modal = byId("audit-modal");
  const sourceEl = byId<HTMLSelectElement>("audit-source");
  sourceEl.value = isCloudMode() ? "cloud" : "local";
  setMeta("");
  setAuditRows([]);
  if (!isLayerOpen(modal)) openLayer(modal);
  void refreshAudit();
}

export function initAudit(): void {
  if (auditInit) return;
  auditInit = true;

  const modal = byId("audit-modal");
  const close = (): void => {
    auditSeq += 1;
    closeLayer(modal);
  };
  byId("audit-close-btn").addEventListener("click", close);
  byId("audit-done-btn").addEventListener("click", close);
  byId("audit-refresh-btn").addEventListener("click", () => {
    void refreshAudit();
  });
  byId<HTMLSelectElement>("audit-source").addEventListener("change", () => {
    void refreshAudit();
  });
  on("audit:open", () => openAudit());
}
