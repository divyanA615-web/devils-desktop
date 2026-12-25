// Conversation export modal: Markdown / JSON copy + download.

import { byId, copyText, errorMessage, setInlineResult, toast } from "./core";
import { closeLayer, openLayer } from "./dialogs";
import { state, type UiMessage } from "./state";

let exportInit = false;

function currentTitle(): string {
  const conv = state.conversations.find((c) => c.id === state.activeConvId);
  return conv?.title || "Conversation";
}

function buildMarkdown(messages: UiMessage[], title: string): string {
  const lines: string[] = [`# ${title}`, "", `_Exported ${new Date().toISOString()}_`, ""];
  for (const msg of messages) {
    if (msg.role === "user") {
      lines.push("## User", "", msg.text || "", "");
      continue;
    }
    lines.push("## Assistant", "");
    if (msg.tools && msg.tools.length > 0) {
      for (const tool of msg.tools) {
        lines.push(`### Tool: ${tool.name} (${tool.status})`, "");
        if (tool.args) lines.push("Arguments:", "```json", tool.args, "```", "");
        if (tool.status === "error") {
          lines.push("Error:", "```text", tool.error || tool.content || "Tool failed", "```", "");
        } else if (tool.content) {
          lines.push("Result:", "```text", tool.content, "```", "");
        }
      }
    }
    lines.push(msg.text || "", "");
    if (msg.sources && msg.sources.length > 0) {
      lines.push("Sources:", ...msg.sources.map((src) => `- ${src.name}`), "");
    }
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function buildJson(messages: UiMessage[], title: string): string {
  return JSON.stringify(
    {
      title,
      conversationId: state.activeConvId,
      exportedAt: new Date().toISOString(),
      messages,
    },
    null,
    2
  );
}

function slugify(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "conversation";
}

function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportContent(): { title: string; markdown: string; json: string } {
  const title = currentTitle();
  return {
    title,
    markdown: buildMarkdown(state.messages, title),
    json: buildJson(state.messages, title),
  };
}

export function openExportModal(): void {
  if (!state.activeConvId || state.messages.length === 0) {
    toast("Open a conversation with messages to export.", "warn");
    return;
  }
  const title = currentTitle();
  byId("export-summary").textContent = `${title} · ${state.messages.length} message${
    state.messages.length === 1 ? "" : "s"
  } · Choose Markdown or JSON to copy or download.`;
  setInlineResult(byId("export-status"), "", "info");
  openLayer(byId("export-modal"));
}

export function initExport(): void {
  if (exportInit) return;
  exportInit = true;
  const modal = byId("export-modal");
  const close = (): void => closeLayer(modal);
  byId("export-close-btn").addEventListener("click", close);
  byId("export-done-btn").addEventListener("click", close);

  const statusEl = byId("export-status");

  byId("export-copy-md-btn").addEventListener("click", () => {
    const { markdown } = exportContent();
    void copyText(markdown).then((ok) => {
      if (ok) setInlineResult(statusEl, "Copied Markdown to clipboard.", "ok");
      else setInlineResult(statusEl, "Could not copy to clipboard.", "error");
    });
  });

  byId("export-copy-json-btn").addEventListener("click", () => {
    const { json } = exportContent();
    void copyText(json).then((ok) => {
      if (ok) setInlineResult(statusEl, "Copied JSON to clipboard.", "ok");
      else setInlineResult(statusEl, "Could not copy to clipboard.", "error");
    });
  });

  byId("export-download-md-btn").addEventListener("click", () => {
    try {
      const { title, markdown } = exportContent();
      downloadText(`${slugify(title)}.md`, markdown, "text/markdown;charset=utf-8");
      setInlineResult(statusEl, "Markdown download started.", "ok");
    } catch (err) {
      setInlineResult(statusEl, `Could not download: ${errorMessage(err)}`, "error");
    }
  });

  byId("export-download-json-btn").addEventListener("click", () => {
    try {
      const { title, json } = exportContent();
      downloadText(`${slugify(title)}.json`, json, "application/json;charset=utf-8");
      setInlineResult(statusEl, "JSON download started.", "ok");
    } catch (err) {
      setInlineResult(statusEl, `Could not download: ${errorMessage(err)}`, "error");
    }
  });
}
