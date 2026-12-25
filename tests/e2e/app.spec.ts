import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { installMockDdApi, type MockOptions } from "./mock-ddapi";

const BASE_URL = "http://localhost:4173";
const MOCK_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2ln";
const SECTION_TITLES = ["Conversations", "MCP Servers", "Active tools", "Knowledge", "Scheduled tasks"];

interface MockHandle {
  getState: () => Record<string, any>;
  lastCall: (channel: string) => any;
  callsFor: (channel: string) => any[];
  emit: (event: Record<string, unknown>) => void;
  setProviderTest: (resp: { ok: boolean; detail: string }) => void;
  setAuditCloudError: (message: string | null) => void;
  setDbStatusError: (message: string | null) => void;
  setRag: (rag: { docId?: string; content?: string; chunkIndex?: number } | null) => void;
  setPickFile: (file: { filePath: string; name: string; mimeType: string } | null) => void;
}

async function boot(page: Page, options: MockOptions = {}): Promise<void> {
  await page.addInitScript(installMockDdApi, options);
  await page.goto("/");
  await expect(page.locator("#status-text")).toHaveText("Ready");
  await expect(page.locator("#status-pill")).toHaveClass(/is-ok/);
}

async function mockState(page: Page): Promise<Record<string, any>> {
  return page.evaluate(() => (window as unknown as { __ddMock: MockHandle }).__ddMock.getState());
}

async function lastCall(page: Page, channel: string): Promise<any> {
  return page.evaluate((ch) => (window as unknown as { __ddMock: MockHandle }).__ddMock.lastCall(ch), channel);
}

async function callCount(page: Page, channel: string): Promise<number> {
  return page.evaluate((ch) => (window as unknown as { __ddMock: MockHandle }).__ddMock.callsFor(ch).length, channel);
}

async function emitMock(page: Page, event: Record<string, unknown>): Promise<void> {
  await page.evaluate((ev) => (window as unknown as { __ddMock: MockHandle }).__ddMock.emit(ev), event);
}

async function setProviderTest(page: Page, resp: { ok: boolean; detail: string }): Promise<void> {
  await page.evaluate((r) => (window as unknown as { __ddMock: MockHandle }).__ddMock.setProviderTest(r), resp);
}

async function setAuditCloudError(page: Page, message: string | null): Promise<void> {
  await page.evaluate((m) => (window as unknown as { __ddMock: MockHandle }).__ddMock.setAuditCloudError(m), message);
}

async function setPickFile(
  page: Page,
  file: { filePath: string; name: string; mimeType: string } | null
): Promise<void> {
  await page.evaluate((f) => (window as unknown as { __ddMock: MockHandle }).__ddMock.setPickFile(f), file);
}

async function grantClipboard(page: Page): Promise<void> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL });
}

async function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

async function gotoView(page: Page, view: "home" | "history" | "library"): Promise<void> {
  await page.locator(`.sidebar-nav [data-nav="${view}"]`).click();
  await expect(page.locator(`#screen-${view}`)).toBeVisible();
}

async function openSettings(page: Page, tab?: "providers" | "general" | "cloud" | "mcp"): Promise<void> {
  await page.locator("#settings-btn").click();
  await expect(page.locator("#settings-modal")).toBeVisible();
  if (tab) await page.locator(`[data-settings-tab="${tab}"]`).click();
}

function localConversationSeed() {
  const now = new Date().toISOString();
  return {
    "devils-desktop.conversations": JSON.stringify([
      { id: "local-1", title: "Deploy pipeline review", updated_at: now, created_at: now },
      { id: "local-2", title: "Garden plans", updated_at: now, created_at: now },
    ]),
    "devils-desktop.conv.local-1": JSON.stringify([
      { role: "user", text: "How do we fix the deployment race condition?" },
      { role: "assistant", text: "Use a lock around the deploy step." },
    ]),
    "devils-desktop.conv.local-2": JSON.stringify([
      { role: "user", text: "What flowers?" },
      { role: "assistant", text: "Tomatoes." },
    ]),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// App shell + strict CSP
// ─────────────────────────────────────────────────────────────────────────────

test.describe("App shell and strict CSP", () => {
  test("loads home with persistent sidebar sections, open-source branding and no proprietary upsell", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));

    await boot(page);

    await expect(page.locator("#screen-home")).toBeVisible();
    await expect(page.locator(".home-title")).toHaveText("What are we working on?");
    await expect(page.locator(".brand-sub")).toHaveText("Open-Source Edition");

    for (const title of SECTION_TITLES) {
      await expect(page.locator(".side-section-title", { hasText: title })).toBeVisible();
    }
    await expect(page.locator(".side-section-title")).toHaveCount(5);

    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toMatch(/\b(Upgrade|Billing|Team)\b/i);
    expect(bodyText).not.toMatch(/\bPro\b/);
    expect(bodyText).not.toMatch(/coming soon/i);
    expect(bodyText).not.toMatch(/\bmock\b/i);

    expect(errors).toEqual([]);
  });

  test("enforces built HTML CSP, same-origin assets and self-hosted fonts", async ({ page }) => {
    const errors: string[] = [];
    const requests: string[] = [];
    const badResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("request", (req) => requests.push(req.url()));
    page.on("response", (res) => {
      if (res.status() >= 400) badResponses.push(`${res.status()} ${res.url()}`);
    });

    const htmlResp = await page.request.get("/");
    const html = await htmlResp.text();
    expect(html).toContain("Content-Security-Policy");
    expect(html).toMatch(/style-src 'self'/);
    expect(html).toMatch(/script-src 'self'/);
    expect(html).toMatch(/img-src 'self' data:/);
    expect(html).not.toMatch(/\sstyle=/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
    expect(html.toLowerCase()).not.toContain("fonts.googleapis");
    expect(html.toLowerCase()).not.toContain("cdn.");

    await boot(page);

    expect(requests.length).toBeGreaterThan(0);
    for (const url of requests) {
      expect(url.startsWith(`${BASE_URL}/`)).toBe(true);
    }
    expect(badResponses).toEqual([]);
    await expect(page.locator("script[src^='http'], link[href^='http']")).toHaveCount(0);

    const fontFamilies = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts).map((f) => f.family.replace(/["']/g, ""));
    });
    expect(fontFamilies).toEqual(expect.arrayContaining(["Instrument Sans", "Red Hat Display", "Source Code Pro"]));

    const bodyFont = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    expect(bodyFont).toContain("Instrument Sans");

    expect(errors).toEqual([]);
  });

  test("keeps all five sidebar sections on every view and supports new chat", async ({ page }) => {
    await boot(page);

    await gotoView(page, "history");
    await gotoView(page, "library");
    await gotoView(page, "home");
    for (const title of SECTION_TITLES) {
      await expect(page.locator(".side-section-title", { hasText: title })).toBeVisible();
    }

    await page.locator("#new-chat-btn").click();
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".chat-empty-title")).toHaveText("Start the conversation");
    await expect(page.locator(".sidebar-nav [data-nav='home']")).not.toHaveAttribute("aria-current", "page");

    for (const title of SECTION_TITLES) {
      await expect(page.locator(".side-section-title", { hasText: title })).toBeVisible();
    }
    await expect(page.locator("#conv-count")).toHaveText("1");
  });

  test("shows a bridge-unavailable error state when ddApi is missing", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#status-text")).toHaveText("Bridge unavailable");
    await expect(page.locator("#status-pill")).toHaveClass(/is-danger/);
    await expect(
      page.locator(".toast.is-error", { hasText: "Devil's Desktop bridge is unavailable" })
    ).toBeVisible();
    await expect(page.locator("#screen-home")).toBeVisible();
    await expect(page.locator(".side-section-title")).toHaveCount(5);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sidebar layout: collapse, resizer, mobile drawer
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Sidebar layout", () => {
  test("collapses to a rail and persists across reloads", async ({ page }) => {
    await boot(page);
    const collapse = page.locator("#sidebar-collapse");
    const app = page.locator("#app");

    await expect(collapse).toHaveAttribute("aria-expanded", "true");
    await collapse.click();
    await expect(app).toHaveClass(/sidebar-collapsed/);
    await expect(collapse).toHaveAttribute("aria-expanded", "false");
    await expect(collapse).toHaveAttribute("aria-label", "Expand sidebar");
    expect(await page.evaluate(() => localStorage.getItem("devils-sidebar-collapsed"))).toBe("1");

    const rail = page.locator(".sidebar-rail-nav");
    await expect(rail).toBeVisible();
    await rail.locator('[data-nav="history"]').click();
    await expect(page.locator("#screen-history")).toBeVisible();

    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
    await expect(app).toHaveClass(/sidebar-collapsed/);
    await expect(collapse).toHaveAttribute("aria-expanded", "false");

    await collapse.click();
    await expect(app).not.toHaveClass(/sidebar-collapsed/);
    expect(await page.evaluate(() => localStorage.getItem("devils-sidebar-collapsed"))).toBe("0");
    await expect(page.locator(".sidebar-nav")).toBeVisible();
  });

  test("resizes the sidebar with keyboard and pointer drag", async ({ page }) => {
    await boot(page);
    const resizer = page.locator("#sidebar-resizer");
    const html = page.locator("html");
    const widthVar = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sidebar-width").trim());

    await resizer.focus();
    await page.keyboard.press("ArrowRight");
    await expect(resizer).toHaveAttribute("aria-valuenow", "280");
    expect(await widthVar()).toBe("280px");
    expect(await page.evaluate(() => localStorage.getItem("devils-sidebar-width"))).toBe("280");

    await page.keyboard.press("Home");
    await expect(resizer).toHaveAttribute("aria-valuenow", "220");
    await page.keyboard.press("ArrowLeft");
    await expect(resizer).toHaveAttribute("aria-valuenow", "220");
    await page.keyboard.press("End");
    await expect(resizer).toHaveAttribute("aria-valuenow", "400");
    await page.keyboard.press("ArrowRight");
    await expect(resizer).toHaveAttribute("aria-valuenow", "400");
    await page.keyboard.press("Home");
    expect(await widthVar()).toBe("220px");

    await page.keyboard.press("End");
    // Reset to default from storage so drag coordinates are predictable.
    await page.evaluate(() => localStorage.removeItem("devils-sidebar-width"));
    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
    await expect(resizer).toHaveAttribute("aria-valuenow", "264");

    const box = await resizer.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(340, startY, { steps: 6 });
    await page.mouse.up();

    const afterDrag = Number(await resizer.getAttribute("aria-valuenow"));
    expect(afterDrag).toBeGreaterThanOrEqual(320);
    expect(afterDrag).toBeLessThanOrEqual(360);
    expect(await widthVar()).toBe(`${afterDrag}px`);
    expect(await page.evaluate(() => localStorage.getItem("devils-sidebar-width"))).toBe(String(afterDrag));
    await expect(html).not.toHaveClass(/is-resizing/);

    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
    await expect(page.locator("#sidebar-resizer")).toHaveAttribute("aria-valuenow", String(afterDrag));
  });

  test("mobile drawer opens, traps navigation, restores focus and closes on view/media change", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);

    const app = page.locator("#app");
    const menuBtn = page.locator("#mobile-menu-btn");
    const backdrop = page.locator("#sidebar-backdrop");
    await expect(menuBtn).toBeVisible();
    await expect(page.locator("#sidebar-collapse")).toBeHidden();
    await expect(page.locator("#sidebar-resizer")).toBeHidden();
    await expect(menuBtn).toHaveAttribute("aria-expanded", "false");

    await menuBtn.click();
    await expect(app).toHaveClass(/sidebar-open/);
    await expect(menuBtn).toHaveAttribute("aria-expanded", "true");
    await expect(backdrop).toHaveAttribute("aria-hidden", "false");
    await expect(page.locator("#new-chat-btn")).toBeFocused();
    for (const title of SECTION_TITLES) {
      await expect(page.locator(".side-section-title", { hasText: title })).toBeVisible();
    }

    await page.keyboard.press("Escape");
    await expect(app).not.toHaveClass(/sidebar-open/);
    await expect(menuBtn).toHaveAttribute("aria-expanded", "false");
    await expect(menuBtn).toBeFocused();
    await expect(backdrop).toHaveAttribute("aria-hidden", "true");

    await menuBtn.click();
    await expect(app).toHaveClass(/sidebar-open/);
    await page.locator('.sidebar-nav [data-nav="history"]').click();
    await expect(page.locator("#screen-history")).toBeVisible();
    await expect(app).not.toHaveClass(/sidebar-open/);

    await menuBtn.click();
    await expect(app).toHaveClass(/sidebar-open/);
    await page.setViewportSize({ width: 1200, height: 800 });
    await expect(app).not.toHaveClass(/sidebar-open/);
    await expect(page.locator("#sidebar-collapse")).toBeVisible();
    await expect(page.locator("#sidebar-resizer")).toBeVisible();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Chat workspace
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Chat workspace", () => {
  test("suggestions fill the composer, empty submits are ignored and Enter sends", async ({ page }) => {
    await boot(page);
    const firstSuggestion = page.locator(".suggestion-card").first();
    const suggestionText = (await firstSuggestion.getAttribute("data-suggestion")) || "";
    expect(suggestionText.length).toBeGreaterThan(10);
    await firstSuggestion.click();
    await expect(page.locator("#home-composer")).toHaveValue(suggestionText);
    await expect(page.locator("#home-composer")).toBeFocused();

    await page.locator("#home-composer").fill("   ");
    await page.keyboard.press("Enter");
    await expect(page.locator("#screen-home")).toBeVisible();
    expect(await callCount(page, "taskRun")).toBe(0);

    await page.locator("#home-composer").fill("line one");
    await page.locator("#home-composer").press("Shift+Enter");
    await page.locator("#home-composer").pressSequentially("line two");
    const multi = await page.locator("#home-composer").inputValue();
    expect(multi).toContain("line one");
    expect(multi).toContain("line two");
    expect(multi.split("\n").length).toBeGreaterThanOrEqual(2);
    await expect(page.locator("#screen-home")).toBeVisible();
  });

  test("streams a tool call and markdown answer, creates and persists the conversation", async ({ page }) => {
    await boot(page);
    await page.locator("#home-composer").fill("List files");
    await page.locator("#home-composer").press("Enter");

    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".msg-user-text")).toHaveText("List files");
    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)");
    await expect(page.locator("#status-pill")).toHaveClass(/is-ok/);

    const toolCard = page.locator(".tool-card");
    await expect(toolCard).toBeVisible();
    await expect(toolCard.locator(".tool-card-name")).toHaveText("filesystem__read_file");
    await expect(toolCard.locator(".badge")).toHaveClass(/badge-ok/);
    await expect(toolCard.locator(".badge")).toContainText("done");
    await expect(toolCard.locator(".tool-card-pre").last()).toContainText("# Project H");

    const md = page.locator(".msg-assistant .md");
    await expect(md.locator("strong")).toHaveText("bold");
    await expect(md).toContainText("Here is bold answer.");
    await expect(page.locator(".msg-assistant .msg-actions")).toBeVisible();
    await expect(page.locator("#export-btn")).toBeVisible();

    await expect(page.locator("#conv-count")).toHaveText("1");
    const activeRow = page.locator(".conv-row.is-active");
    await expect(activeRow).toContainText("List files");
    expect(await lastCall(page, "taskRun")).toBe("List files");

    const stored = await page.evaluate(() => {
      const list = JSON.parse(localStorage.getItem("devils-desktop.conversations") || "[]");
      const msgKey = Object.keys(localStorage).find((k) => k.startsWith("devils-desktop.conv."));
      return {
        conversations: list,
        messages: msgKey ? JSON.parse(localStorage.getItem(msgKey) || "[]") : [],
      };
    });
    expect(stored.conversations).toHaveLength(1);
    expect(stored.conversations[0].title).toBe("List files");
    expect(stored.messages.length).toBe(2);
  });

  test("renders tool errors inline without failing the run", async ({ page }) => {
    await boot(page);
    await page.locator("#home-composer").fill("TOOLERR check permissions");
    await page.locator("#home-composer").press("Enter");

    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator("#status-text")).toHaveText("Done (1 steps)");
    const toolCard = page.locator(".tool-card");
    await expect(toolCard.locator(".tool-card-name")).toHaveText("github__list_issues");
    await expect(toolCard.locator(".badge")).toHaveClass(/badge-danger/);
    await expect(toolCard.locator(".tool-card-body")).toContainText("Permission denied");
    await expect(page.locator(".msg-assistant .md")).toContainText("The tool failed.");
  });

  test("shows an error with Retry and recovers on retry without duplicating the user turn", async ({ page }) => {
    await boot(page);
    await page.locator("#home-composer").fill("FAIL_ONCE please");
    await page.locator("#home-composer").press("Enter");

    await expect(page.locator(".msg-assistant.is-error")).toContainText(
      "Provider request failed: 401 Unauthorized"
    );
    await expect(page.locator("#status-text")).toHaveText("Provider request failed: 401 Unauthorized");
    await expect(page.locator("#status-pill")).toHaveClass(/is-danger/);
    const retryBtn = page.locator(".msg-error-actions button", { hasText: "Retry" });
    await expect(retryBtn).toBeVisible();

    await retryBtn.click();
    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)");
    await expect(page.locator(".msg-assistant.is-error")).toHaveCount(0);
    await expect(page.locator(".msg-user-text")).toHaveCount(1);
    await expect(page.locator(".msg-assistant .md strong")).toHaveText("bold");
    await expect(page.locator("#status-pill")).toHaveClass(/is-ok/);
    expect(await callCount(page, "taskRun")).toBe(2);
  });

  test("locks the composer, mode and model while a run is busy", async ({ page }) => {
    await boot(page, { runDelayMs: 1500 });
    await page.locator("#home-composer").fill("Slow task");
    await page.locator("#home-composer").press("Enter");
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator("#status-text")).toHaveText("Working…");

    await expect(page.locator("#chat-send")).toBeDisabled();
    await expect(page.locator("#chat-attach")).toBeDisabled();
    await expect(page.locator("#mode-select")).toBeDisabled();
    await expect(page.locator("#model-chip")).toBeDisabled();

    await page.locator("#chat-composer").fill("Second task");
    await page.locator("#chat-composer").press("Enter");
    await expect(
      page.locator(".toast.is-warn", { hasText: "A task is already running" })
    ).toBeVisible();
    await expect(page.locator("#chat-composer")).toHaveValue("Second task");
    await expect(page.locator(".msg-user-text")).toHaveCount(1);

    await page.locator("#new-chat-btn").click();
    await expect(
      page.locator(".toast.is-warn", { hasText: "Wait for the current task to finish before starting a new conversation" })
    ).toBeVisible();

    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)", { timeout: 5000 });
    await expect(page.locator("#chat-send")).toBeEnabled();
    await expect(page.locator("#mode-select")).toBeEnabled();
    await expect(page.locator("#model-chip")).toBeEnabled();
    await expect(page.locator(".msg-user-text")).toHaveCount(1);
    await expect(page.locator("#step-counter")).toHaveText("1/10 steps");
  });

  test("honors execution mode step limits for runs", async ({ page }) => {
    await boot(page);
    await page.locator("#mode-select").selectOption("10x");
    await expect(page.locator("#step-counter")).toHaveText("0/30 steps");
    expect((await mockState(page)).settings.modes).toEqual({ "10x": true, accountable: false, godmod: false });

    await page.locator("#home-composer").fill("Ten x run");
    await page.locator("#home-composer").press("Enter");
    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)");
    await expect(page.locator("#step-counter")).toHaveText("1/30 steps");

    await page.locator("#mode-select").selectOption("godmod");
    await expect(page.locator("#step-counter")).toHaveText("0/50 steps");
    await page.locator("#chat-composer").fill("Godmod run");
    await page.locator("#chat-composer").press("Enter");
    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)");
    await expect(page.locator("#step-counter")).toHaveText("1/50 steps");
    expect((await mockState(page)).settings.modes).toEqual({ "10x": false, accountable: false, godmod: true });
  });

  test("background errors toast without mutating the open chat, and MCP events update status", async ({ page }) => {
    await boot(page);
    await page.locator("#home-composer").fill("Hello");
    await page.locator("#home-composer").press("Enter");
    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)");
    const before = await page.locator("#chat-log").innerText();
    const beforeCount = await page.locator("#chat-log > *").count();

    await emitMock(page, { type: "assistant_text", role: "assistant", text: "Ghost text", delta: true });
    await emitMock(page, { type: "error", message: "Nightly task exploded" });
    await expect(
      page.locator(".toast.is-error", { hasText: "Scheduled task failed: Nightly task exploded" })
    ).toBeVisible();
    await expect(page.locator("#status-text")).toHaveText("Nightly task exploded");
    await expect(page.locator("#status-pill")).toHaveClass(/is-danger/);

    await emitMock(page, { type: "done" });
    await expect(page.locator("#status-text")).toHaveText("Background task finished");
    await expect(page.locator("#status-pill")).toHaveClass(/is-ok/);

    await emitMock(page, { type: "mcp", name: "broken", status: "error" });
    await expect(page.locator(".toast.is-error", { hasText: "MCP server broken error" })).toBeVisible();
    await expect(page.locator('.mcp-row[data-server="broken"] .mcp-start-btn')).toHaveText("Retry");

    expect(await page.locator("#chat-log").innerText()).toBe(before);
    expect(await page.locator("#chat-log > *").count()).toBe(beforeCount);
  });

  test("sanitizes markdown, blocks javascript links and routes external links through ddApi", async ({ page }) => {
    let dialogSeen = false;
    page.on("dialog", async (dialog) => {
      dialogSeen = true;
      await dialog.dismiss();
    });
    await boot(page);
    await page.locator("#home-composer").fill("XSS payload");
    await page.locator("#home-composer").press("Enter");
    await expect(page.locator("#status-text")).toHaveText("Done (1 steps)");

    const md = page.locator(".msg-assistant .md");
    await expect(md).toContainText("Hello");
    await expect(md.locator("img")).toHaveCount(0);
    const html = await md.innerHTML();
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("javascript:");

    const blocked = md.locator("a[data-external-blocked]");
    await expect(blocked).toHaveText("bad");
    await expect(blocked).not.toHaveAttribute("href", /./);

    const good = md.locator("a[data-external]");
    await expect(good).toHaveText("good");
    await expect(good).toHaveAttribute("href", "https://example.com");
    await expect(good).toHaveAttribute("rel", /noopener/);
    await expect(good).toHaveAttribute("rel", /noreferrer/);

    await good.click();
    await expect.poll(async () => lastCall(page, "openExternal")).toBe("https://example.com");
    expect(dialogSeen).toBe(false);
  });

  test("renders fenced code blocks and tables from stored messages and copies code", async ({ page }) => {
    await grantClipboard(page);
    const md = [
      "Here is code:",
      "```js",
      'console.log("hi");',
      "```",
      "",
      "| A | B |",
      "| - | - |",
      "| 1 | 2 |",
    ].join("\n");
    const now = new Date().toISOString();
    await boot(page, {
      localStorage: {
        "devils-desktop.conversations": JSON.stringify([
          { id: "local-md", title: "Markdown demo", updated_at: now, created_at: now },
        ]),
        "devils-desktop.conv.local-md": JSON.stringify([
          { role: "user", text: "Show code and table" },
          { role: "assistant", text: md },
        ]),
      },
    });

    await gotoView(page, "history");
    await page.locator(".history-item-main", { hasText: "Markdown demo" }).click();
    await expect(page.locator(".msg-assistant .md .code-block")).toBeVisible();
    await expect(page.locator(".code-block-lang")).toHaveText("js");
    await expect(page.locator(".code-block pre code")).toContainText('console.log("hi");');
    await expect(page.locator(".md-table-wrap table")).toBeVisible();

    await page.locator(".code-copy-btn").click();
    await expect(page.locator(".code-copy-btn span")).toHaveText("Copied");
    await expect.poll(async () => (await readClipboard(page)).trim()).toBe('console.log("hi");');
  });

  test("injects RAG context, shows source chips with previews, and syncs Cloud messages", async ({ page }) => {
    await boot(page, {
      signedIn: true,
      email: "dev@example.com",
      documents: [
        {
          id: "doc-1",
          name: "spec.md",
          mime_type: "text/markdown",
          size_bytes: 2048,
          status: "ready",
          created_at: new Date().toISOString(),
        },
      ],
      rag: { docId: "doc-1", content: "IPC error handling uses toast notifications." },
    });

    await expect(page.locator("#cloud-row-text")).toHaveText("Signed in");
    await page.locator("#home-composer").fill("How should IPC errors be handled?");
    await page.locator("#home-composer").press("Enter");
    await expect(page.locator("#status-text")).toHaveText("Done (2 steps)");

    const chip = page.locator(".sources-row .source-chip");
    await expect(chip).toHaveText("spec.md · #1");
    const preview = page.locator(".source-preview");
    await expect(preview).toBeHidden();
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    await expect(preview).toBeVisible();
    await expect(preview).toContainText("IPC error handling uses toast notifications.");
    await chip.click();
    await expect(preview).toBeHidden();

    const search = await lastCall(page, "docSearch");
    expect(search).toEqual({ query: "How should IPC errors be handled?", limit: 3, threshold: 0.6 });
    const taskGoal = await lastCall(page, "taskRun");
    expect(taskGoal).toContain("Retrieved context from the user's indexed documents");
    expect(taskGoal).toContain("IPC error handling uses toast notifications.");
    expect(taskGoal).toContain("[1] spec.md · #1");

    await expect.poll(async () => callCount(page, "convCreate")).toBe(1);
    await expect.poll(async () => callCount(page, "msgAppend")).toBeGreaterThanOrEqual(2);
    await expect(page.locator(".conv-row.is-active")).toContainText("How should IPC errors be handled?");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Settings modal
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Settings", () => {
  test("provider tab: drafts, test connection, validation, format rules and save", async ({ page }) => {
    await boot(page);
    await openSettings(page);

    const provider = page.locator("#provider-select");
    await expect(provider).toHaveValue("nvidia");
    await expect(page.locator("#provider-apikey")).toHaveValue("nvapi-test-key-123");
    await expect(page.locator("#provider-model")).toHaveValue("meta/llama-3.1-8b-instruct");
    await expect(page.locator("#provider-baseurl")).toHaveValue("https://integrate.api.nvidia.com/v1");
    await expect(page.locator("#model-options option")).toHaveCount(2);

    await provider.selectOption("openai");
    await expect(page.locator("#provider-apikey")).toHaveValue("");
    await expect(page.locator("#provider-model")).toHaveValue("gpt-4o-mini");
    await expect(page.locator("#provider-baseurl")).toHaveValue("https://api.openai.com/v1");
    await page.locator("#provider-apikey").fill("sk-keep-123");
    await provider.selectOption("anthropic");
    await expect(page.locator("#provider-model")).toHaveValue("claude-3-haiku-20240307");
    await provider.selectOption("openai");
    await expect(page.locator("#provider-apikey")).toHaveValue("sk-keep-123");

    // Client validation blocks the test call.
    await page.locator("#provider-apikey").fill("bad-key");
    await page.locator("#provider-model").fill("");
    await page.locator("#provider-test-btn").click();
    await expect(page.locator("#err-provider-apikey")).toContainText("Invalid openai API key format");
    await expect(page.locator("#err-provider-model")).toHaveText("Model is required.");
    await expect(page.locator("#provider-test-result")).toContainText("Fix the highlighted fields");
    await expect(page.locator("#provider-test-result")).toHaveClass(/is-error/);
    await expect(page.locator("#provider-apikey")).toBeFocused();
    expect(await callCount(page, "providersTest")).toBe(0);

    await page.locator("#provider-apikey").fill("sk-valid-123");
    await page.locator("#provider-model").fill("gpt-4o-mini");
    await page.locator("#provider-baseurl").fill("ftp://invalid.example");
    await page.locator("#provider-test-btn").click();
    await expect(page.locator("#err-provider-baseurl")).toHaveText("URL must use http:// or https://");
    await expect(page.locator("#provider-baseurl")).toBeFocused();
    expect(await callCount(page, "providersTest")).toBe(0);

    await page.locator("#provider-baseurl").fill("https://api.openai.com/v1");
    await page.locator("#provider-test-btn").click();
    await expect(page.locator("#provider-test-result")).toContainText("OK — HTTP 200 — 2 models available");
    await expect(page.locator("#provider-test-result")).toHaveClass(/is-ok/);
    expect(await lastCall(page, "providersTest")).toEqual({
      provider: "openai",
      apiKey: "sk-valid-123",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o-mini",
    });

    await setProviderTest(page, { ok: false, detail: "HTTP 401 — invalid key" });
    await page.locator("#provider-test-btn").click();
    await expect(page.locator("#provider-test-result")).toContainText("Failed — HTTP 401 — invalid key");
    await expect(page.locator("#provider-test-result")).toHaveClass(/is-error/);
    await setProviderTest(page, { ok: true, detail: "HTTP 200 — 2 models available" });

    // Save valid settings.
    await page.locator("#provider-model").fill("gpt-4o");
    await page.locator("#system-prompt").fill("Be concise.");
    await page.locator("#settings-save-btn").click();
    await expect(page.locator("#settings-modal")).toBeHidden();
    await expect(page.locator(".toast.is-ok", { hasText: "Settings saved." })).toBeVisible();
    const patch = await lastCall(page, "settingsSet");
    expect(patch.provider).toBe("openai");
    expect(patch.providers.openai).toEqual({
      apiKey: "sk-valid-123",
      model: "gpt-4o",
      baseUrl: "https://api.openai.com/v1",
    });
    expect(patch.providers.nvidia.apiKey).toBe("nvapi-test-key-123");
    expect(patch.systemPrompt).toBe("Be concise.");
    expect(patch.mcpServers.filesystem.command).toBe("npx");
    await expect(page.locator("#model-chip-text")).toHaveText("openai:gpt-4o");
    const state = await mockState(page);
    expect(state.settings.provider).toBe("openai");
    expect(state.settings.providers.openai.apiKey).toBe("sk-valid-123");
  });

  test("settings save rejects an invalid API key format and Escape returns focus", async ({ page }) => {
    await boot(page);
    await openSettings(page);
    await page.locator("#provider-select").selectOption("openai");
    await page.locator("#provider-apikey").fill("not-a-valid-key");
    await page.locator("#settings-save-btn").click();
    await expect(page.locator("#settings-error")).toBeVisible();
    await expect(page.locator("#settings-error")).toContainText("Fix the highlighted provider fields before saving.");
    await expect(page.locator("#err-provider-apikey")).toContainText("Invalid openai API key format");
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(page.locator("#provider-apikey")).toBeFocused();
    expect(await callCount(page, "settingsSet")).toBe(0);

    await page.keyboard.press("Escape");
    await expect(page.locator("#settings-modal")).toBeHidden();
    await expect(page.locator("#settings-btn")).toBeFocused();
  });

  test("general tab: exclusive execution modes, step limits and data folder", async ({ page }) => {
    await boot(page);
    await openSettings(page, "general");
    await expect(page.locator("#settings-panel-general")).toBeVisible();
    await expect(page.locator("#settings-save-btn")).toBeHidden();
    await expect(page.locator("#mode-10x")).not.toBeChecked();

    await page.locator("#mode-10x").check();
    await expect(page.locator("#mode-10x")).toBeChecked();
    await expect(page.locator("#mode-accountable")).not.toBeChecked();
    await expect(page.locator("#mode-godmod")).not.toBeChecked();
    await expect(page.locator("#mode-select")).toHaveValue("10x");
    await expect(page.locator("#step-counter")).toHaveText("0/30 steps");
    expect((await lastCall(page, "settingsSet")).modes).toEqual({
      "10x": true,
      accountable: false,
      godmod: false,
    });

    await page.locator("#mode-godmod").check();
    await expect(page.locator("#mode-10x")).not.toBeChecked();
    await expect(page.locator("#mode-godmod")).toBeChecked();
    await expect(page.locator("#mode-select")).toHaveValue("godmod");
    await expect(page.locator("#step-counter")).toHaveText("0/50 steps");
    expect((await lastCall(page, "settingsSet")).modes).toEqual({
      "10x": false,
      accountable: false,
      godmod: true,
    });

    await page.locator("#mode-accountable").check();
    await expect(page.locator("#mode-godmod")).not.toBeChecked();
    await expect(page.locator("#mode-select")).toHaveValue("accountable");
    await expect(page.locator("#step-counter")).toHaveText("0/10 steps");

    await page.locator("#mode-accountable").uncheck();
    await expect(page.locator("#mode-select")).toHaveValue("standard");
    await expect(page.locator("#step-counter")).toHaveText("0/10 steps");
    expect((await lastCall(page, "settingsSet")).modes).toEqual({
      "10x": false,
      accountable: false,
      godmod: false,
    });

    await page.locator("#open-data-btn").click();
    await expect.poll(async () => callCount(page, "openData")).toBe(1);

    // Header changes flow back into the checkboxes.
    await page.keyboard.press("Escape");
    await page.locator("#mode-select").selectOption("10x");
    await expect(page.locator("#step-counter")).toHaveText("0/30 steps");
    await openSettings(page, "general");
    await expect(page.locator("#mode-10x")).toBeChecked();
  });

  test("MCP tab: format JSON, validate missing command, save servers and run server actions", async ({ page }) => {
    await boot(page);
    await openSettings(page, "mcp");

    const textarea = page.locator("#mcp-json");
    const initial = JSON.parse(await textarea.inputValue());
    expect(Object.keys(initial).sort()).toEqual(["filesystem", "github"]);

    const fsRow = page.locator("#mcp-servers-list .server-row", { hasText: "filesystem" });
    const ghRow = page.locator("#mcp-servers-list .server-row", { hasText: "github" });
    await expect(fsRow.locator(".badge")).toContainText("running");
    await expect(fsRow.locator("button", { hasText: "Stop" })).toBeVisible();
    await expect(fsRow.locator("button", { hasText: "Restart" })).toBeVisible();
    await expect(ghRow.locator(".badge")).toContainText("stopped");
    await expect(ghRow.locator("button", { hasText: "Start" })).toBeVisible();

    await textarea.fill('{"alpha":{"command":"npx","args":["-y","pkg"]}}');
    await page.locator("#mcp-format-btn").click();
    expect(await textarea.inputValue()).toBe(
      JSON.stringify({ alpha: { command: "npx", args: ["-y", "pkg"] } }, null, 2)
    );
    await expect(page.locator("#err-mcp-json")).toHaveText("");

    await textarea.fill("{bad");
    await page.locator("#mcp-format-btn").click();
    await expect(page.locator("#err-mcp-json")).toContainText("Invalid JSON");
    await expect(textarea).toHaveValue("{bad");

    await textarea.fill('{"bad":{"args":[]}}');
    await page.locator("#settings-save-btn").click();
    await expect(page.locator("#err-mcp-json")).toContainText("bad.command: Command is required");
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(textarea).toBeFocused();
    expect(await callCount(page, "settingsSet")).toBe(0);

    const nextServers = {
      filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] },
      broken: { command: "npx", args: ["-y", "broken-server"] },
    };
    await textarea.fill(JSON.stringify(nextServers));
    await page.locator("#settings-save-btn").click();
    await expect(page.locator("#settings-modal")).toBeHidden();
    await expect(page.locator(".toast.is-ok", { hasText: "Settings saved." })).toBeVisible();
    const patch = await lastCall(page, "settingsSet");
    expect(patch.mcpServers).toEqual(nextServers);
    await expect(page.locator('#mcp-list .mcp-row[data-server="broken"]')).toBeVisible();
    await expect(page.locator('#mcp-list .mcp-row[data-server="github"]')).toHaveCount(0);

    await openSettings(page, "mcp");
    await page.locator("#mcp-start-all-btn").click();
    await expect(
      page.locator(".toast.is-error", { hasText: "Started 1/2 MCP servers. Failed: broken" })
    ).toBeVisible();
    const brokenRow = page.locator("#mcp-servers-list .server-row", { hasText: "broken" });
    await expect(brokenRow.locator(".badge")).toContainText("error");
    await expect(brokenRow.locator("button", { hasText: "Retry" })).toBeVisible();

    await page.locator("#mcp-refresh-btn").click();
    await expect(page.locator(".toast.is-info", { hasText: "MCP status refreshed." })).toBeVisible();

    await fsRowOr(page, "filesystem").locator("button", { hasText: "Stop" }).click();
    await expect(page.locator(".toast.is-ok", { hasText: "Stopped filesystem" })).toBeVisible();
    await expect(page.locator("#mcp-servers-list .server-row", { hasText: "filesystem" }).locator(".badge")).toContainText(
      "stopped"
    );
  });

  test("Cloud tab: validates connection, saves, signs in with OTP and signs out", async ({ page }) => {
    await boot(page);
    await expect(page.locator("#cloud-row-text")).toHaveText("Not configured");

    await page.locator("#cloud-row-btn").click();
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(page.locator("#settings-panel-cloud")).toBeVisible();
    await expect(page.locator("#cloud-status-banner")).toContainText("Connect a Supabase project");
    await expect(page.locator("#cloud-config-section")).toBeVisible();
    await expect(page.locator("#cloud-auth-section")).toBeVisible();
    await expect(page.locator("#cloud-signed-in-section")).toBeHidden();

    // Partial connection.
    await page.locator("#cloud-anon-key").fill(MOCK_JWT);
    await page.locator("#cloud-save-config-btn").click();
    await expect(page.locator("#err-cloud-url")).toHaveText("Project URL is required when an anon key is provided.");
    await expect(page.locator("#cloud-config-status")).toContainText("Fix the highlighted fields");
    await expect(page.locator("#cloud-url")).toBeFocused();
    expect(await callCount(page, "settingsSet")).toBe(0);

    // Bad values.
    await page.locator("#cloud-url").fill("https://example.com");
    await page.locator("#cloud-anon-key").fill("bad");
    await page.locator("#cloud-save-config-btn").click();
    await expect(page.locator("#err-cloud-url")).toHaveText("Supabase URL must end with .supabase.co");
    await expect(page.locator("#err-cloud-anon-key")).toContainText("Anon key must be a valid JWT");
    expect(await callCount(page, "settingsSet")).toBe(0);

    // Valid save.
    await page.locator("#cloud-url").fill("https://demo-project.supabase.co");
    await page.locator("#cloud-anon-key").fill(MOCK_JWT);
    await page.locator("#cloud-save-config-btn").click();
    await expect(page.locator("#cloud-config-status")).toHaveText("Connection saved.");
    await expect(page.locator(".toast.is-ok", { hasText: "Cloud connection saved." })).toBeVisible();
    await expect(page.locator("#cloud-row-text")).toHaveText("Not signed in");
    await expect(page.locator("#cloud-status-banner")).toContainText("Cloud is configured but not signed in");
    const savedPatch = await lastCall(page, "settingsSet");
    expect(savedPatch.supabase.url).toBe("https://demo-project.supabase.co");
    expect(savedPatch.supabase.anonKey).toBe(MOCK_JWT);
    expect(savedPatch.supabase.sessionStore).toEqual({});

    // OTP validation + send.
    await page.locator("#cloud-otp-email").fill("not-an-email");
    await page.locator("#cloud-otp-send-btn").click();
    await expect(page.locator("#err-cloud-email")).toHaveText("Enter a valid email address.");
    expect(await callCount(page, "authRequestOtp")).toBe(0);

    await page.locator("#cloud-otp-email").fill("dev@example.com");
    await page.locator("#cloud-otp-send-btn").click();
    await expect(page.locator("#cloud-otp-status")).toHaveText("Code sent. Check your email.");
    expect(await lastCall(page, "authRequestOtp")).toBe("dev@example.com");

    await page.locator("#cloud-otp-verify-btn").click();
    await expect(page.locator("#cloud-otp-status")).toHaveText("Enter the one-time code from your email.");
    await page.locator("#cloud-otp-code").fill("000000");
    await page.locator("#cloud-otp-verify-btn").click();
    await expect(page.locator("#cloud-otp-status")).toHaveText("Invalid OTP code");
    await page.locator("#cloud-otp-code").fill("123456");
    await page.locator("#cloud-otp-verify-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Signed in as dev@example.com." })).toBeVisible();
    await expect(page.locator("#cloud-row-text")).toHaveText("Signed in");
    await expect(page.locator("#cloud-dot")).toHaveClass(/is-signed-in/);
    await expect(page.locator("#cloud-signed-in-section")).toBeVisible();
    await expect(page.locator("#cloud-signed-in-email")).toHaveText("Signed in as dev@example.com");
    await expect(page.locator("#cloud-config-section")).toBeHidden();
    await expect(page.locator("#cloud-auth-section")).toBeHidden();
    await expect(page.locator("#knowledge-list")).toContainText("No documents indexed yet.");
    await expect(page.locator("#task-list")).toContainText("No scheduled tasks.");

    // Sign out.
    await page.locator("#cloud-signout-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Signed out of Cloud." })).toBeVisible();
    await expect(page.locator("#cloud-row-text")).toHaveText("Not signed in");
    await expect(page.locator("#cloud-config-section")).toBeVisible();
    await expect(page.locator("#cloud-signed-in-section")).toBeHidden();
    await expect(page.locator("#cloud-dot")).not.toHaveClass(/is-signed-in/);
    await expect(page.locator("#knowledge-list")).toContainText("Sign in to Cloud to attach and index documents.");
    await expect(page.locator("#task-list")).toContainText("Sign in to Cloud to schedule tasks.");
    expect(await callCount(page, "authSignOut")).toBe(1);

    // Clearing the connection is allowed by saving both fields empty.
    await page.locator("#cloud-url").fill("");
    await page.locator("#cloud-anon-key").fill("");
    await page.locator("#cloud-save-config-btn").click();
    await expect(page.locator("#cloud-row-text")).toHaveText("Not configured");
    expect((await mockState(page)).configured).toBe(false);
  });

  test("Cloud status failures are surfaced in the sidebar and settings", async ({ page }) => {
    await boot(page, { dbStatusError: "Supabase unreachable" });
    await expect(page.locator("#cloud-row-text")).toHaveText("Cloud error");
    await expect(page.locator("#cloud-dot")).toHaveClass(/is-error/);
    await expect(page.locator("#cloud-row-btn")).toHaveAttribute("title", "Cloud error: Supabase unreachable");

    await openSettings(page, "cloud");
    await expect(page.locator("#cloud-error")).toHaveText("Supabase unreachable");
    await expect(page.locator("#cloud-config-section")).toBeVisible();
  });
});

function fsRowOr(page: Page, name: string) {
  return page.locator("#mcp-servers-list .server-row", { hasText: name });
}

// ─────────────────────────────────────────────────────────────────────────────
// Sidebar data sections
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Sidebar data sections", () => {
  test("MCP servers start/stop/restart/start-all, tool chips and refresh", async ({ page }) => {
    await boot(page);
    const fsRow = page.locator('#mcp-list .mcp-row[data-server="filesystem"]');
    const ghRow = page.locator('#mcp-list .mcp-row[data-server="github"]');

    await expect(fsRow).toHaveClass(/is-running/);
    await expect(fsRow.locator(".mcp-tool-count")).toHaveText("1");
    await expect(fsRow.locator('[aria-label="Stop filesystem"]')).toBeVisible();
    await expect(fsRow.locator('[aria-label="Restart filesystem"]')).toBeVisible();
    await expect(ghRow).not.toHaveClass(/is-running/);
    await expect(ghRow.locator(".mcp-tool-count")).toHaveText("0");
    await expect(ghRow.locator(".mcp-start-btn")).toHaveText("Start");
    await expect(page.locator("#tool-count")).toHaveText("1");
    const chip = page.locator("#tool-list .mono-chip");
    await expect(chip).toHaveText("filesystem__read_file");
    await expect(chip).toHaveAttribute("title", /Read a file from the workspace/);

    await ghRow.locator(".mcp-start-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Started github" })).toBeVisible();
    await expect(ghRow).toHaveClass(/is-running/);
    await expect(ghRow.locator(".mcp-tool-count")).toHaveText("1");
    await expect(page.locator("#tool-count")).toHaveText("2");
    await expect(page.locator("#tool-list")).toContainText("github__list_issues");

    await fsRow.locator('[aria-label="Stop filesystem"]').click();
    await expect(page.locator(".toast.is-ok", { hasText: "Stopped filesystem" })).toBeVisible();
    await expect(fsRow).not.toHaveClass(/is-running/);
    await expect(fsRow.locator(".mcp-start-btn")).toHaveText("Start");
    await expect(page.locator("#tool-count")).toHaveText("1");
    await expect(page.locator("#tool-list")).not.toContainText("filesystem__read_file");

    await ghRow.locator('[aria-label="Restart github"]').click();
    await expect(page.locator(".toast.is-ok", { hasText: "Restarted github" })).toBeVisible();
    await expect(ghRow).toHaveClass(/is-running/);

    await page.locator("#side-mcp-start-all").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Started 2 MCP servers." })).toBeVisible();
    await expect(fsRow).toHaveClass(/is-running/);
    await expect(ghRow).toHaveClass(/is-running/);
    await expect(page.locator("#tool-count")).toHaveText("2");

    const before = await callCount(page, "mcpStatus");
    await page.locator("#side-mcp-refresh").click();
    await expect(page.locator(".toast.is-info", { hasText: "MCP status refreshed." })).toBeVisible();
    await expect.poll(async () => callCount(page, "mcpStatus")).toBeGreaterThan(before);
  });

  test("MCP failures show error state with Retry and empty config links to settings", async ({ page }) => {
    await boot(page, {
      mcpServers: {
        filesystem: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] },
        broken: { command: "npx", args: ["-y", "broken-server"] },
      },
      mcpStatus: { filesystem: "running", broken: "stopped" },
    });

    const brokenRow = page.locator('#mcp-list .mcp-row[data-server="broken"]');
    await brokenRow.locator(".mcp-start-btn").click();
    await expect(
      page.locator(".toast.is-error", { hasText: "Could not start broken: spawn broken ENOENT" })
    ).toBeVisible();
    await expect(page.locator(".toast.is-error", { hasText: "MCP server broken error" })).toBeVisible();
    await expect(brokenRow.locator(".mcp-start-btn")).toHaveText("Retry");
    await expect(brokenRow.locator(".mcp-dot")).toHaveClass(/is-error/);

    await page.locator("#side-mcp-start-all").click();
    await expect(
      page.locator(".toast.is-error", { hasText: "Started 1/2 MCP servers. Failed: broken" })
    ).toBeVisible();

    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
  });

  test("MCP empty state points to Configure MCP", async ({ page }) => {
    await boot(page, { mcpServers: {}, mcpStatus: {}, tools: [] });
    await expect(page.locator("#mcp-list")).toContainText("No MCP servers configured.");
    await expect(page.locator("#tool-list")).toContainText("No active tools.");
    await expect(page.locator("#tool-count")).toHaveText("0");
    await page.locator("#mcp-list .side-link-btn", { hasText: "Configure MCP" }).click();
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(page.locator('[data-settings-panel="mcp"]')).toBeVisible();
    await expect(page.locator("#mcp-json")).toHaveValue("{}");
    await expect(page.locator("#mcp-servers-list")).toContainText("No MCP servers configured yet.");
  });

  test("knowledge is gated on Cloud sign-in with hint and toast", async ({ page }) => {
    await boot(page);
    await expect(page.locator("#knowledge-list")).toContainText("Sign in to Cloud to attach and index documents.");
    await page.locator("#side-upload-doc").click();
    await expect(
      page.locator(".toast.is-warn", { hasText: "Sign in to Cloud in Settings to attach and index documents." })
    ).toBeVisible();
    expect(await callCount(page, "pickDocument")).toBe(0);

    await page.locator("#knowledge-list .side-link-btn", { hasText: "Cloud settings" }).click();
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(page.locator("#settings-panel-cloud")).toBeVisible();
  });

  test("signed-in knowledge lists statuses, uploads via picker and deletes with confirmation", async ({ page }) => {
    const created = (day: number) => `2026-01-0${day}T10:00:00.000Z`;
    await boot(page, {
      signedIn: true,
      documents: [
        {
          id: "doc-1",
          name: "spec.md",
          mime_type: "text/markdown",
          size_bytes: 2048,
          status: "processing",
          created_at: created(1),
        },
        {
          id: "doc-2",
          name: "broken.pdf",
          mime_type: "application/pdf",
          size_bytes: 1048576,
          status: "error",
          error_message: "Password protected",
          created_at: created(2),
        },
        {
          id: "doc-3",
          name: "notes.txt",
          mime_type: "text/plain",
          size_bytes: 512,
          status: "ready",
          created_at: created(3),
        },
      ],
    });

    const spec = page.locator('#knowledge-list .knowledge-row[data-doc-id="doc-1"]');
    const broken = page.locator('#knowledge-list .knowledge-row[data-doc-id="doc-2"]');
    const notes = page.locator('#knowledge-list .knowledge-row[data-doc-id="doc-3"]');
    await expect(spec).toContainText("spec.md");
    await expect(spec).toContainText("2.0 KB · Processing…");
    await expect(broken).toContainText("broken.pdf");
    await expect(broken).toContainText("1.0 MB · Error");
    await expect(broken).toHaveAttribute("title", "Password protected");
    await expect(notes).toContainText("512 B · Ready");

    await setPickFile(page, { filePath: "C:/tmp/new.md", name: "new.md", mimeType: "text/markdown" });
    await page.locator("#side-upload-doc").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Indexed new.md" })).toBeVisible();
    await expect(page.locator("#knowledge-list")).toContainText("new.md");
    expect(await lastCall(page, "docUpload")).toEqual({
      filePath: "C:/tmp/new.md",
      mimeType: "text/markdown",
    });

    await setPickFile(page, { filePath: "C:/tmp/report.txt", name: "report.txt", mimeType: "text/plain" });
    await page.locator("#home-attach").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Indexed report.txt" })).toBeVisible();
    await expect(page.locator("#knowledge-list")).toContainText("report.txt");
    expect(await callCount(page, "pickDocument")).toBe(2);

    // Delete: cancel first, then confirm.
    await broken.locator("button").click();
    await expect(page.locator("#dialog-modal")).toBeVisible();
    await expect(page.locator("#dialog-title")).toHaveText("Delete document");
    await expect(page.locator("#dialog-message")).toContainText("broken.pdf");
    await page.locator("#dialog-cancel-btn").click();
    await expect(page.locator("#dialog-modal")).toBeHidden();
    await expect(broken).toBeVisible();
    expect(await callCount(page, "docDelete")).toBe(0);

    await broken.locator("button").click();
    await page.locator("#dialog-confirm-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Deleted broken.pdf" })).toBeVisible();
    await expect(broken).toHaveCount(0);
    expect(await lastCall(page, "docDelete")).toBe("doc-2");
    await expect(page.locator("#cloud-row-text")).toHaveText("Signed in");
  });

  test("scheduled tasks are gated on Cloud and modal links to Cloud settings", async ({ page }) => {
    await boot(page);
    await expect(page.locator("#task-list")).toContainText("Sign in to Cloud to schedule tasks.");
    await page.locator("#task-add-btn").click();
    await expect(page.locator("#task-modal")).toBeVisible();
    await expect(page.locator("#task-cloud-note")).toBeVisible();
    await expect(page.locator("#task-submit-btn")).toBeDisabled();
    await expect(page.locator("#task-open-cloud-btn")).toBeVisible();

    await page.locator("#task-open-cloud-btn").click();
    await expect(page.locator("#task-modal")).toBeHidden();
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(page.locator("#settings-panel-cloud")).toBeVisible();

    await page.keyboard.press("Escape");
    await page.locator("#task-list .side-link-btn", { hasText: "Cloud settings" }).click();
    await expect(page.locator("#settings-panel-cloud")).toBeVisible();
  });

  test("signed-in scheduled tasks validate, create, toggle and delete", async ({ page }) => {
    const nextRun = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    await boot(page, {
      signedIn: true,
      tasks: [
        {
          id: "task-1",
          goal: "Daily summary",
          interval_minutes: 60,
          next_run_at: nextRun,
          enabled: true,
          created_at: new Date().toISOString(),
        },
        {
          id: "task-2",
          goal: "Paused job",
          interval_minutes: 15,
          next_run_at: nextRun,
          enabled: false,
          created_at: new Date().toISOString(),
        },
      ],
    });

    const row1 = page.locator('#task-list .task-row[data-task-id="task-1"]');
    const row2 = page.locator('#task-list .task-row[data-task-id="task-2"]');
    await expect(row1).toContainText("Daily summary");
    await expect(row1).toContainText("Every 60m");
    await expect(row2).toContainText("Paused · Every 15m");
    await expect(row2).toHaveClass(/is-disabled/);

    await row1.locator('[aria-label="Pause task Daily summary"]').click();
    await expect(page.locator(".toast.is-ok", { hasText: "Scheduled task paused." })).toBeVisible();
    await expect(row1).toHaveClass(/is-disabled/);
    await expect(row1.locator('[aria-label="Resume task Daily summary"]')).toBeVisible();
    expect(await lastCall(page, "tasksUpdate")).toEqual({ id: "task-1", enabled: false });

    await row2.locator('[aria-label="Resume task Paused job"]').click();
    await expect(page.locator(".toast.is-ok", { hasText: "Scheduled task resumed." })).toBeVisible();
    await expect(row2).not.toHaveClass(/is-disabled/);
    expect(await lastCall(page, "tasksUpdate")).toEqual({ id: "task-2", enabled: true });

    // Create validation.
    await page.locator("#task-add-btn").click();
    await expect(page.locator("#task-modal")).toBeVisible();
    await expect(page.locator("#task-cloud-note")).toBeHidden();
    await expect(page.locator("#task-submit-btn")).toBeEnabled();
    await page.locator("#task-submit-btn").click();
    await expect(page.locator("#err-task-goal")).toHaveText("Goal is required.");
    await expect(page.locator("#task-form-error")).toContainText("Fix the highlighted fields");
    expect(await callCount(page, "tasksCreate")).toBe(0);

    await page.locator("#task-goal").fill("Weekly report");
    await page.locator("#task-interval").fill("0");
    await page.locator("#task-submit-btn").click();
    await expect(page.locator("#err-task-goal")).toHaveText("");
    await expect(page.locator("#err-task-interval")).toContainText("between 1 and 10080");
    expect(await callCount(page, "tasksCreate")).toBe(0);

    await page.locator("#task-interval").fill("1440");
    await page.locator("#task-submit-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Scheduled task created." })).toBeVisible();
    await expect(page.locator("#task-modal")).toBeHidden();
    expect(await lastCall(page, "tasksCreate")).toEqual({ goal: "Weekly report", intervalMinutes: 1440 });
    const newRow = page.locator("#task-list .task-row", { hasText: "Weekly report" });
    await expect(newRow).toBeVisible();
    await expect(newRow).toContainText("Every 1440m");

    // Delete with confirm.
    await page.locator('#task-list [aria-label="Delete task Paused job"]').click();
    await expect(page.locator("#dialog-title")).toHaveText("Delete scheduled task");
    await expect(page.locator("#dialog-message")).toContainText("Paused job");
    await page.locator("#dialog-confirm-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Scheduled task deleted." })).toBeVisible();
    await expect(row2).toHaveCount(0);
    expect(await lastCall(page, "tasksDelete")).toBe("task-2");
    await expect(page.locator("#task-list")).toContainText("Weekly report");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// History
// ─────────────────────────────────────────────────────────────────────────────

test.describe("History", () => {
  test("empty history state and new chat button", async ({ page }) => {
    await boot(page);
    await gotoView(page, "history");
    await expect(page.locator("#history-meta")).toHaveText("0 conversations · Stored on this device");
    await expect(page.locator("#screen-history .empty-state-title")).toHaveText("No conversations yet");
    await page.locator("#history-new-chat").click();
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".chat-empty-title")).toHaveText("Start the conversation");
    await expect(page.locator("#conv-count")).toHaveText("1");
  });

  test("searches local conversations with highlights, opens, renames and deletes", async ({ page }) => {
    await boot(page, { localStorage: localConversationSeed() });
    await gotoView(page, "history");
    await expect(page.locator("#history-meta")).toHaveText("2 conversations · Stored on this device");
    await expect(page.locator(".history-group-title")).toHaveText("Today");
    await expect(page.locator(".history-item-title")).toHaveCount(2);

    const search = page.locator("#history-search");
    await search.fill("deployment");
    await expect(page.locator("#history-meta")).toHaveText("1 result for “deployment”");
    await expect(page.locator(".history-item-title")).toHaveText("Deploy pipeline review");
    await expect(page.locator(".history-item-snippet mark")).toHaveText("deployment");

    await search.fill("garden");
    await expect(page.locator("#history-meta")).toHaveText("1 result for “garden”");
    await expect(page.locator(".history-item-snippet mark")).toHaveText("Garden");

    await search.fill("zzzz");
    await expect(page.locator("#history-meta")).toHaveText("0 results for “zzzz”");
    await expect(page.locator("#screen-history .empty-state-title")).toHaveText("No matching conversations");

    await search.fill("");
    await expect(page.locator("#history-meta")).toHaveText("2 conversations · Stored on this device");
    await expect(page.locator(".history-item-title")).toHaveCount(2);

    // Open the first conversation.
    await page.locator(".history-item-main", { hasText: "Deploy pipeline review" }).click();
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".msg-user-text")).toHaveText("How do we fix the deployment race condition?");
    await expect(page.locator(".msg-assistant")).toContainText("Use a lock around the deploy step.");
    await expect(page.locator(".conv-row.is-active")).toContainText("Deploy pipeline review");
    await expect(page.locator("#export-btn")).toBeVisible();

    // Rename via prompt dialog with validation.
    const activeRow = page.locator(".conv-row.is-active");
    await activeRow.hover();
    await activeRow.locator('[aria-label="Rename Deploy pipeline review"]').click();
    await expect(page.locator("#dialog-modal")).toBeVisible();
    await expect(page.locator("#dialog-title")).toHaveText("Rename conversation");
    await expect(page.locator("#dialog-input")).toHaveValue("Deploy pipeline review");
    await page.locator("#dialog-input").fill("");
    await page.locator("#dialog-confirm-btn").click();
    await expect(page.locator("#dialog-error")).toHaveText("A value is required.");
    await expect(page.locator("#dialog-modal")).toBeVisible();
    await page.locator("#dialog-input").fill("Renamed deploy");
    await page.locator("#dialog-input").press("Enter");
    await expect(page.locator("#dialog-modal")).toBeHidden();
    await expect(page.locator(".conv-row.is-active")).toContainText("Renamed deploy");
    await expect
      .poll(async () => {
        const list = await page.evaluate(() => JSON.parse(localStorage.getItem("devils-desktop.conversations") || "[]"));
        return list.find((c: { id: string }) => c.id === "local-1")?.title;
      })
      .toBe("Renamed deploy");

    await gotoView(page, "history");
    await expect(page.locator(".history-item-title")).toContainText(["Renamed deploy", "Garden plans"]);

    // Delete: cancel then confirm (active conversation deleted -> opens next).
    await activeRow.hover();
    await activeRow.locator('[aria-label="Delete Renamed deploy"]').click();
    await expect(page.locator("#dialog-title")).toHaveText("Delete conversation");
    await expect(page.locator("#dialog-message")).toContainText("Renamed deploy");
    await page.locator("#dialog-cancel-btn").click();
    await expect(page.locator("#dialog-modal")).toBeHidden();
    await expect(page.locator(".history-item-title")).toHaveCount(2);

    await activeRow.hover();
    await activeRow.locator('[aria-label="Delete Renamed deploy"]').click();
    await page.locator("#dialog-confirm-btn").click();
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".conv-row.is-active")).toContainText("Garden plans");
    await expect(page.locator("#conv-count")).toHaveText("1");

    await activeRow.hover();
    await activeRow.locator('[aria-label="Delete Garden plans"]').click();
    await page.locator("#dialog-confirm-btn").click();
    await expect(page.locator("#screen-home")).toBeVisible();
    await expect(page.locator("#conv-count")).toHaveText("0");
    await expect(page.locator("#conv-list")).toContainText("No conversations yet.");
    const remaining = await page.evaluate(() => ({
      list: JSON.parse(localStorage.getItem("devils-desktop.conversations") || "[]"),
      keys: Object.keys(localStorage).filter((k) => k.startsWith("devils-desktop.conv.")),
    }));
    expect(remaining.list).toEqual([]);
    expect(remaining.keys).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Prompt Library
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Prompt Library", () => {
  test("adds, validates, edits, uses, copies, deletes and persists prompts", async ({ page }) => {
    await grantClipboard(page);
    await boot(page);
    await gotoView(page, "library");
    await expect(page.locator("#prompt-list .empty-state-title")).toHaveText("No saved prompts");

    // Validation.
    await page.locator("#prompt-save-btn").click();
    await expect(page.locator("#prompt-form-error")).toHaveText("Enter a title and prompt text before saving.");
    await expect(page.locator("#prompt-title")).toHaveClass(/is-invalid/);
    await expect(page.locator("#prompt-body")).toHaveClass(/is-invalid/);
    await expect(page.locator("#prompt-title")).toBeFocused();

    await page.locator("#prompt-title").fill("Code review");
    await page.locator("#prompt-body").fill("Review this diff for bugs.");
    await page.locator("#prompt-save-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Prompt saved." })).toBeVisible();
    await expect(page.locator(".prompt-item")).toHaveCount(1);
    await expect(page.locator(".prompt-item-title")).toHaveText("Code review");
    await expect(page.locator(".prompt-item-body")).toHaveText("Review this diff for bugs.");
    await expect(page.locator("#prompt-title")).toHaveValue("");
    await expect(page.locator("#prompt-body")).toHaveValue("");

    await page.locator("#prompt-title").fill("Standup");
    await page.locator("#prompt-body").fill("Summarize yesterday.");
    await page.locator("#prompt-save-btn").click();
    await expect(page.locator(".prompt-item")).toHaveCount(2);

    const storedAfterAdd = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("devils-desktop.prompts") || "[]")
    );
    expect(storedAfterAdd).toHaveLength(2);

    // Edit + update.
    const reviewItem = page.locator(".prompt-item", { hasText: "Code review" });
    await reviewItem.locator("button", { hasText: "Edit" }).click();
    await expect(page.locator("#prompt-form-title")).toHaveText("Edit prompt");
    await expect(page.locator("#prompt-save-btn")).toHaveText("Update prompt");
    await expect(page.locator("#prompt-cancel-btn")).toBeVisible();
    await expect(page.locator("#prompt-title")).toHaveValue("Code review");
    await expect(page.locator("#prompt-body")).toHaveValue("Review this diff for bugs.");
    await page.locator("#prompt-title").fill("Code review v2");
    await page.locator("#prompt-body").fill("Review this diff carefully.");
    await page.locator("#prompt-save-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Prompt updated." })).toBeVisible();
    await expect(page.locator(".prompt-item")).toHaveCount(2);
    await expect(page.locator(".prompt-item-title")).toContainText(["Code review v2", "Standup"]);
    await expect(page.locator("#prompt-form-title")).toHaveText("New prompt");

    // Edit + cancel leaves data untouched.
    await page.locator(".prompt-item", { hasText: "Code review v2" }).locator("button", { hasText: "Edit" }).click();
    await page.locator("#prompt-title").fill("Temp title");
    await page.locator("#prompt-cancel-btn").click();
    await expect(page.locator("#prompt-form-title")).toHaveText("New prompt");
    await expect(page.locator("#prompt-title")).toHaveValue("");
    await expect(page.locator("#prompt-save-btn")).toHaveText("Save prompt");
    await expect(page.locator(".prompt-item-title")).toContainText(["Code review v2", "Standup"]);

    // Copy.
    await page
      .locator(".prompt-item", { hasText: "Code review v2" })
      .locator("button", { hasText: "Copy" })
      .click();
    await expect(page.locator(".toast.is-ok", { hasText: "Prompt copied to clipboard." })).toBeVisible();
    await expect.poll(() => readClipboard(page)).toBe("Review this diff carefully.");

    // Use -> navigates Home with the prompt loaded.
    await page
      .locator(".prompt-item", { hasText: "Code review v2" })
      .locator("button", { hasText: "Use" })
      .click();
    await expect(page.locator("#screen-home")).toBeVisible();
    await expect(page.locator("#home-composer")).toHaveValue("Review this diff carefully.");
    await expect(page.locator("#home-composer")).toBeFocused();

    // External storage changes appear on next view visit.
    await gotoView(page, "library");
    await page.evaluate(() => {
      const current = JSON.parse(localStorage.getItem("devils-desktop.prompts") || "[]");
      current.push({
        id: "prompt-external",
        title: "External prompt",
        body: "From storage",
        updatedAt: new Date().toISOString(),
      });
      localStorage.setItem("devils-desktop.prompts", JSON.stringify(current));
    });
    await gotoView(page, "home");
    await gotoView(page, "library");
    await expect(page.locator(".prompt-item")).toHaveCount(3);
    await expect(page.locator(".prompt-item", { hasText: "External prompt" })).toBeVisible();

    // Delete with confirm (cancel then confirm).
    const external = page.locator(".prompt-item", { hasText: "External prompt" });
    await external.locator("button", { hasText: "Delete" }).click();
    await expect(page.locator("#dialog-title")).toHaveText("Delete prompt");
    await expect(page.locator("#dialog-message")).toContainText("External prompt");
    await page.locator("#dialog-cancel-btn").click();
    await expect(external).toBeVisible();

    await external.locator("button", { hasText: "Delete" }).click();
    await page.locator("#dialog-confirm-btn").click();
    await expect(page.locator(".toast.is-ok", { hasText: "Prompt deleted." })).toBeVisible();
    await expect(external).toHaveCount(0);
    await expect(page.locator(".prompt-item")).toHaveCount(2);

    // Persist across reload.
    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
    await gotoView(page, "library");
    await expect(page.locator(".prompt-item")).toHaveCount(2);
    await expect(page.locator(".prompt-item-title")).toContainText(["Code review v2", "Standup"]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Command palette
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Command palette", () => {
  test("opens with Ctrl+K, filters, navigates with arrows/Enter and is ignored over modals", async ({ page }) => {
    await boot(page, { localStorage: localConversationSeed() });
    const backdrop = page.locator("#palette-backdrop");
    const input = page.locator("#palette-input");
    const items = page.locator("#palette-list .palette-item");

    await page.keyboard.press("Control+k");
    await expect(backdrop).toBeVisible();
    await expect(input).toBeFocused();
    await expect(items.first()).toContainText("New chat");
    await expect(items.first()).toHaveClass(/is-active/);
    await expect(page.locator("#palette-list")).toContainText("Go to History");
    await expect(page.locator("#palette-list")).toContainText("Settings: Cloud");
    await expect(page.locator("#palette-list")).toContainText("Deploy pipeline review");

    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toHaveClass(/is-active/);
    await page.keyboard.press("ArrowUp");
    await expect(items.first()).toHaveClass(/is-active/);

    await input.fill("cloud");
    await expect(items).toHaveCount(1);
    await expect(items.first()).toContainText("Settings: Cloud");
    await page.keyboard.press("Enter");
    await expect(backdrop).toBeHidden();
    await expect(page.locator("#settings-modal")).toBeVisible();
    await expect(page.locator("#settings-panel-cloud")).toBeVisible();

    // Palette shortcut is ignored while a modal is open.
    await page.keyboard.press("Control+k");
    await expect(backdrop).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(page.locator("#settings-modal")).toBeHidden();

    // No results.
    await page.keyboard.press("Control+k");
    await input.fill("zzzz");
    await expect(page.locator(".palette-empty")).toHaveText("No matching commands.");
    await page.keyboard.press("Enter");
    await expect(backdrop).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(backdrop).toBeHidden();

    // Navigate to History with keyboard.
    await page.keyboard.press("Control+k");
    await input.fill("history");
    await expect(items.first()).toContainText("Go to History");
    await page.keyboard.press("Enter");
    await expect(backdrop).toBeHidden();
    await expect(page.locator("#screen-history")).toBeVisible();

    // Click a command to navigate.
    await page.keyboard.press("Control+k");
    await input.fill("Prompt Library");
    await page.locator("#palette-list .palette-item", { hasText: "Go to Prompt Library" }).click();
    await expect(backdrop).toBeHidden();
    await expect(page.locator("#screen-library")).toBeVisible();

    // Recent conversation command opens it.
    await page.keyboard.press("Control+k");
    await input.fill("Rocket");
    await expect(page.locator("#palette-list .palette-item", { hasText: "Rocket launch notes" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.keyboard.press("Control+k");
    await input.fill("Deploy pipeline");
    const convCmd = items.first();
    await expect(convCmd).toContainText("Deploy pipeline review");
    await expect(convCmd.locator(".palette-item-group")).toHaveText("Conversation");
    await page.keyboard.press("Enter");
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".msg-user-text")).toHaveText("How do we fix the deployment race condition?");

    // First command (New chat) from the keyboard.
    await page.keyboard.press("Control+k");
    await page.keyboard.press("Enter");
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator(".chat-empty-title")).toHaveText("Start the conversation");
    await expect(page.locator("#conv-count")).toHaveText("3");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Export
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Conversation export", () => {
  test("copies and downloads Markdown and JSON", async ({ page }) => {
    await grantClipboard(page);
    const now = new Date().toISOString();
    await boot(page, {
      localStorage: {
        "devils-desktop.conversations": JSON.stringify([
          { id: "local-exp", title: "Deployment notes", updated_at: now, created_at: now },
        ]),
        "devils-desktop.conv.local-exp": JSON.stringify([
          { role: "user", text: "Deploy failed" },
          { role: "assistant", text: "Check the logs." },
        ]),
      },
    });

    await page.locator(".conv-open-btn", { hasText: "Deployment notes" }).click();
    await expect(page.locator("#screen-chat")).toBeVisible();
    await expect(page.locator("#export-btn")).toBeVisible();
    await page.locator("#export-btn").click();
    await expect(page.locator("#export-modal")).toBeVisible();
    await expect(page.locator("#export-summary")).toContainText("Deployment notes · 2 messages");

    await page.locator("#export-copy-md-btn").click();
    await expect(page.locator("#export-status")).toHaveText("Copied Markdown to clipboard.");
    const mdClip = await readClipboard(page);
    expect(mdClip).toContain("# Deployment notes");
    expect(mdClip).toContain("## User");
    expect(mdClip).toContain("Deploy failed");
    expect(mdClip).toContain("Check the logs.");

    await page.locator("#export-copy-json-btn").click();
    await expect(page.locator("#export-status")).toHaveText("Copied JSON to clipboard.");
    const jsonClip = JSON.parse(await readClipboard(page));
    expect(jsonClip.title).toBe("Deployment notes");
    expect(jsonClip.conversationId).toBe("local-exp");
    expect(jsonClip.messages).toHaveLength(2);

    const [mdDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-download-md-btn").click(),
    ]);
    expect(mdDownload.suggestedFilename()).toBe("deployment-notes.md");
    const mdPath = await mdDownload.path();
    expect(mdPath).not.toBeNull();
    const mdFile = await readFile(mdPath!, "utf8");
    expect(mdFile).toContain("# Deployment notes");
    expect(mdFile).toContain("Check the logs.");
    await expect(page.locator("#export-status")).toHaveText("Markdown download started.");

    const [jsonDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-download-json-btn").click(),
    ]);
    expect(jsonDownload.suggestedFilename()).toBe("deployment-notes.json");
    const jsonPath = await jsonDownload.path();
    expect(jsonPath).not.toBeNull();
    const jsonFile = JSON.parse(await readFile(jsonPath!, "utf8"));
    expect(jsonFile.title).toBe("Deployment notes");
    expect(jsonFile.messages).toHaveLength(2);
    await expect(page.locator("#export-status")).toHaveText("JSON download started.");

    await page.locator("#export-done-btn").click();
    await expect(page.locator("#export-modal")).toBeHidden();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Audit log
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Audit log", () => {
  test("signed-out fallback from Cloud to local log with a note", async ({ page }) => {
    await boot(page);
    await page.locator("#audit-btn").click();
    await expect(page.locator("#audit-modal")).toBeVisible();
    await expect(page.locator("#audit-source")).toHaveValue("local");
    await expect(page.locator("#audit-meta")).toHaveText("Local device log · 3 events");
    const rows = page.locator("#audit-list .audit-row");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText('"event":"mcp_start"');
    await expect(rows.last()).toContainText('"event":"app_start"');

    const beforeReads = await callCount(page, "auditRead");
    await page.locator("#audit-source").selectOption("cloud");
    await expect(page.locator("#audit-source")).toHaveValue("local");
    await expect(page.locator("#audit-meta")).toContainText(
      "Sign in to Cloud in Settings to view the Cloud audit log — showing the local device log."
    );
    await expect(rows).toHaveCount(3);
    expect(await callCount(page, "auditCloudRead")).toBe(0);
    await expect.poll(async () => callCount(page, "auditRead")).toBeGreaterThan(beforeReads);

    await page.locator("#audit-refresh-btn").click();
    const afterRefresh = await callCount(page, "auditRead");
    await expect.poll(async () => callCount(page, "auditRead")).toBeGreaterThan(beforeReads);
    expect(afterRefresh).toBeGreaterThan(beforeReads);

    await page.locator("#audit-done-btn").click();
    await expect(page.locator("#audit-modal")).toBeHidden();
    await expect(page.locator("#audit-btn")).toBeFocused();
  });

  test("signed-in Cloud log, local switch and Cloud failure fallback", async ({ page }) => {
    await boot(page, {
      signedIn: true,
      auditCloud: [
        { ts: "2026-01-02T10:00:00.000Z", event: "chat_send", details: { provider: "openai" } },
        { ts: "2026-01-02T10:01:00.000Z", event: "mcp_start" },
      ],
    });
    await page.locator("#audit-btn").click();
    await expect(page.locator("#audit-source")).toHaveValue("cloud");
    const rows = page.locator("#audit-list .audit-row");
    await expect(rows).toHaveCount(2);
    await expect(page.locator("#audit-meta")).toHaveText("Cloud audit log · 2 events");
    await expect(rows.nth(0)).toHaveText('[2026-01-02T10:00:00.000Z] chat_send {"provider":"openai"}');
    await expect(rows.nth(1)).toHaveText("[2026-01-02T10:01:00.000Z] mcp_start");

    await page.locator("#audit-source").selectOption("local");
    await expect(page.locator("#audit-meta")).toHaveText("Local device log · 3 events");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("mcp_start");
    await expect(rows.last()).toContainText("app_start");

    await setAuditCloudError(page, "network down");
    await page.locator("#audit-source").selectOption("cloud");
    await expect(page.locator("#audit-meta")).toContainText("Could not load Cloud audit log (network down)");
    await expect(page.locator("#audit-meta")).toContainText("showing the local device log");
    await expect(rows).toHaveCount(3);
    await expect(rows.first()).toContainText("mcp_start");
    expect(await callCount(page, "auditCloudRead")).toBe(2);

    await page.keyboard.press("Escape");
    await expect(page.locator("#audit-modal")).toBeHidden();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Theme
// ─────────────────────────────────────────────────────────────────────────────

test.describe("Theme", () => {
  test("toggles dark/light and persists across reloads", async ({ page }) => {
    await boot(page);
    await expect(page.locator("html")).toHaveClass(/dark/);

    await page.locator("#theme-toggle-btn").click();
    await expect(page.locator("html")).not.toHaveClass(/dark/);
    expect(await page.evaluate(() => localStorage.getItem("devils-theme"))).toBe("light");
    await expect(page.locator(".toast", { hasText: "Light theme" })).toBeVisible();

    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
    await expect(page.locator("html")).not.toHaveClass(/dark/);

    await page.locator("#theme-toggle-btn").click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    expect(await page.evaluate(() => localStorage.getItem("devils-theme"))).toBe("dark");
    await expect(page.locator(".toast", { hasText: "Dark theme" })).toBeVisible();

    await page.reload();
    await expect(page.locator("#status-text")).toHaveText("Ready");
    await expect(page.locator("html")).toHaveClass(/dark/);
  });
});
