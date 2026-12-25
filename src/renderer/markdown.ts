// Sanitized Markdown rendering with code-block / table wrappers and delegated handlers.

import { marked } from "marked";
import DOMPurify from "dompurify";
import { copyText, ddApi, errorMessage, toast } from "./core";
import { icon } from "./icons";

marked.setOptions({ gfm: true, breaks: true });

const FORBID_TAGS = [
  "style",
  "form",
  "input",
  "iframe",
  "object",
  "embed",
  "button",
  "select",
  "textarea",
  "meta",
  "link",
  "script",
  "base",
  "noscript",
  "template",
];

const FORBID_ATTR = [
  "style",
  "formaction",
  "srcdoc",
  "action",
  "target",
  "ping",
  "srcset",
  "autofocus",
  "contenteditable",
  "draggable",
];

const SAFE_URL = /^https?:\/\//i;

export function renderMarkdown(text: string): string {
  let raw = "";
  try {
    raw = marked.parse(text || "", { gfm: true, breaks: true, async: false }) as string;
  } catch {
    raw = "";
  }
  const clean = DOMPurify.sanitize(raw, {
    FORBID_TAGS,
    FORBID_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    USE_PROFILES: { html: true },
  });

  const template = document.createElement("template");
  template.innerHTML = clean;
  const root = template.content;

  // Strip any lingering inline handlers / styles and restrict links to http(s).
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "style") el.removeAttribute(attr.name);
    }
  }
  for (const anchor of Array.from(root.querySelectorAll("a"))) {
    const href = (anchor.getAttribute("href") || "").trim();
    if (SAFE_URL.test(href)) {
      anchor.setAttribute("href", href);
      anchor.setAttribute("rel", "noopener noreferrer");
      anchor.setAttribute("data-external", "1");
    } else {
      anchor.removeAttribute("href");
      anchor.setAttribute("data-external-blocked", "1");
    }
  }
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const src = (img.getAttribute("src") || "").trim();
    if (!/^(https?:\/\/|data:image\/)/i.test(src)) {
      img.remove();
    }
  }

  // Wrap fenced / indented code blocks with a header + copy button.
  for (const pre of Array.from(root.querySelectorAll("pre"))) {
    if (pre.closest(".code-block")) continue;
    const code = pre.querySelector("code");
    let lang = "text";
    if (code) {
      const langClass = Array.from(code.classList).find((cls) => cls.startsWith("language-"));
      if (langClass) lang = langClass.slice("language-".length) || "text";
    }
    const wrap = document.createElement("div");
    wrap.className = "code-block";
    const head = document.createElement("div");
    head.className = "code-block-head";
    const langEl = document.createElement("span");
    langEl.className = "code-block-lang";
    langEl.textContent = lang;
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "code-copy-btn";
    copyBtn.setAttribute("aria-label", "Copy code");
    copyBtn.innerHTML = `${icon("copy", 13)}<span>Copy</span>`;
    head.append(langEl, copyBtn);
    pre.classList.add("code-pre");
    pre.replaceWith(wrap);
    wrap.append(head, pre);
  }

  // Wrap tables for horizontal scrolling.
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.parentElement && table.parentElement.classList.contains("md-table-wrap")) continue;
    const wrap = document.createElement("div");
    wrap.className = "md-table-wrap";
    table.replaceWith(wrap);
    wrap.appendChild(table);
  }

  const holder = document.createElement("div");
  holder.appendChild(root);
  return holder.innerHTML;
}

let markdownInit = false;

export function initMarkdown(): void {
  if (markdownInit) return;
  markdownInit = true;
  document.addEventListener("click", (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;

    const copyBtn = target.closest<HTMLElement>(".code-copy-btn");
    if (copyBtn) {
      const block = copyBtn.closest(".code-block");
      const code = block?.querySelector("pre code") ?? block?.querySelector("pre");
      if (!code) return;
      const label = copyBtn.querySelector("span");
      void copyText(code.textContent || "").then((ok) => {
        if (!ok) {
          toast("Could not copy code to clipboard.", "error");
          return;
        }
        if (label) {
          const original = label.textContent || "Copy";
          label.textContent = "Copied";
          window.setTimeout(() => {
            label.textContent = original;
          }, 1500);
        }
      });
      return;
    }

    const anchor = target.closest<HTMLAnchorElement>("a[data-external]");
    if (anchor) {
      ev.preventDefault();
      const href = anchor.getAttribute("href") || "";
      if (!/^https?:\/\//i.test(href)) return;
      ddApi.openExternal(href).then((resp) => {
        if (!resp || !resp.ok) toast("Could not open link in your browser.", "error");
      }).catch((err) => {
        toast(`Could not open link: ${errorMessage(err)}`, "error");
      });
      return;
    }

    const blocked = target.closest<HTMLAnchorElement>("a[data-external-blocked]");
    if (blocked) {
      ev.preventDefault();
    }
  });
}
