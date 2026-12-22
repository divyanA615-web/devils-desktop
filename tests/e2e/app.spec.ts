import { test, expect } from "@playwright/test";

test.describe("Devil's Desktop E2E", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });

  test.describe("App Launch", () => {
    test("should load without errors", async ({ page }) => {
      // Check that the app loads
      await expect(page.locator(".app")).toBeVisible();
      
      // Check for console errors
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          errors.push(msg.text());
        }
      });
      
      // Wait a bit for any errors to appear
      await page.waitForTimeout(1000);
      
      // Filter out expected errors (like network errors from missing API keys)
      const criticalErrors = errors.filter(e => 
        !e.includes("Supabase is not configured") &&
        !e.includes("API key") &&
        !e.includes("fetch")
      );
      
      expect(criticalErrors).toHaveLength(0);
    });

    test("should show home screen by default", async ({ page }) => {
      await expect(page.locator("#screen-home")).toHaveClass(/active/);
      await expect(page.locator(".home-wrap h1")).toContainText("Hi, I'm Devils");
    });

    test("should show sidebar with navigation", async ({ page }) => {
      await expect(page.locator(".sidebar")).toBeVisible();
      await expect(page.locator("#btn-home")).toBeVisible();
      await expect(page.locator("#btn-settings")).toBeVisible();
      await expect(page.locator("#btn-history")).toBeVisible();
      await expect(page.locator("#btn-explore")).toBeVisible();
    });
  });

  test.describe("Navigation", () => {
    test("should navigate to chat screen", async ({ page }) => {
      await page.click("#btn-new-chat");
      await expect(page.locator("#screen-chat")).toHaveClass(/active/);
    });

    test("should navigate to history screen", async ({ page }) => {
      await page.click("#btn-history");
      await expect(page.locator("#screen-history")).toHaveClass(/active/);
    });

    test("should navigate to explore screen", async ({ page }) => {
      await page.click("#btn-explore");
      await expect(page.locator("#screen-explore")).toHaveClass(/active/);
    });

    test("should navigate to settings", async ({ page }) => {
      await page.click("#btn-settings");
      await expect(page.locator("#settings-modal")).toBeVisible();
      await expect(page.locator("#settings-modal h2")).toContainText("Settings");
    });
  });

  test.describe("Settings", () => {
    test("should open settings modal", async ({ page }) => {
      await page.click("#btn-settings");
      await expect(page.locator("#settings-modal")).toBeVisible();
      
      // Check provider select
      await expect(page.locator("#provider-select")).toBeVisible();
      
      // Check model tabs
      await expect(page.locator(".mtab[data-tab='tab-free']")).toBeVisible();
      await expect(page.locator(".mtab[data-tab='tab-hosted']")).toBeVisible();
      await expect(page.locator(".mtab[data-tab='tab-local']")).toBeVisible();
    });

    test("should switch model tabs", async ({ page }) => {
      await page.click("#btn-settings");
      
      await page.click(".mtab[data-tab='tab-hosted']");
      await expect(page.locator("#tab-hosted")).toHaveClass(/active/);
      
      await page.click(".mtab[data-tab='tab-local']");
      await expect(page.locator("#tab-local")).toHaveClass(/active/);
      
      await page.click(".mtab[data-tab='tab-free']");
      await expect(page.locator("#tab-free")).toHaveClass(/active/);
    });

    test("should have cloud sync section", async ({ page }) => {
      await page.click("#btn-settings");
      await expect(page.locator("#sb-url")).toBeVisible();
      await expect(page.locator("#sb-anon-key")).toBeVisible();
      await expect(page.locator("#btn-send-code")).toBeVisible();
      await expect(page.locator("#btn-verify-code")).toBeVisible();
    });

    test("should have MCP servers section", async ({ page }) => {
      await page.click("#btn-settings");
      await expect(page.locator("#mcp-json")).toBeVisible();
    });

    test("should close settings on cancel", async ({ page }) => {
      await page.click("#btn-settings");
      await page.click("#settings-cancel");
      await expect(page.locator("#settings-modal")).toBeHidden();
    });
  });

  test.describe("MCP Servers", () => {
    test("should show MCP servers panel in sidebar", async ({ page }) => {
      await expect(page.locator("#server-list")).toBeVisible();
      await expect(page.locator("#mcp-start-all")).toBeVisible();
      await expect(page.locator("#mcp-refresh")).toBeVisible();
    });

    test("should show no servers when none configured", async ({ page }) => {
      const serverList = page.locator("#server-list");
      await expect(serverList.locator(".server-empty")).toContainText("No MCP servers configured");
    });
  });

  test.describe("Tools Panel", () => {
    test("should show tools panel in sidebar", async ({ page }) => {
      await expect(page.locator("#tool-list")).toBeVisible();
    });

    test("should show no tools when no servers running", async ({ page }) => {
      const toolList = page.locator("#tool-list");
      await expect(toolList.locator(".tool-empty")).toContainText("No tools available");
    });
  });

  test.describe("Scheduled Tasks", () => {
    test("should show tasks panel in sidebar", async ({ page }) => {
      await expect(page.locator("#task-list-panel")).toBeVisible();
      await expect(page.locator("#task-goal-input")).toBeVisible();
      await expect(page.locator("#task-interval-select")).toBeVisible();
      await expect(page.locator("#task-add-btn")).toBeVisible();
    });

    test("should show sign-in required message", async ({ page }) => {
      await expect(page.locator(".tasks-note")).toContainText("Cloud sign-in required");
    });
  });

  test.describe("Chat Interface", () => {
    test("should send message and show in chat log", async ({ page }) => {
      await page.click("#btn-new-chat");
      
      await page.fill("#chat-input", "Hello, world!");
      await page.click("#chat-send");
      
      // Wait for message to appear
      await expect(page.locator(".chat-user")).toContainText("Hello, world!");
    });

    test("should show typing indicator during response", async ({ page }) => {
      await page.click("#btn-new-chat");
      await page.fill("#chat-input", "Test");
      await page.click("#chat-send");
      
      // Typing indicator should appear
      await expect(page.locator(".typing-indicator")).not.toHaveClass(/hidden/);
    });

    test("should allow new conversation", async ({ page }) => {
      await page.click("#btn-new-chat");
      await page.fill("#chat-input", "First message");
      await page.click("#chat-send");
      
      await page.click("#btn-new-chat");
      await expect(page.locator(".chat-user")).toHaveCount(1); // Only the new message
    });
  });

  test.describe("History Screen", () => {
    test("should show history screen", async ({ page }) => {
      await page.click("#btn-history");
      await expect(page.locator("#screen-history")).toHaveClass(/active/);
      await expect(page.locator(".history-header")).toBeVisible();
      await expect(page.locator(".hist-search")).toBeVisible();
    });

    test("should have search input", async ({ page }) => {
      await page.click("#btn-history");
      await expect(page.locator(".hist-search input")).toBeVisible();
    });
  });

  test.describe("Explore Screen", () => {
    test("should show explore screen with agents", async ({ page }) => {
      await page.click("#btn-explore");
      await expect(page.locator("#screen-explore")).toHaveClass(/active/);
      await expect(page.locator(".agent-grid")).toBeVisible();
      await expect(page.locator(".agent-card")).toHaveCount(9); // 9 agents defined
    });

    test("should filter agents by category", async ({ page }) => {
      await page.click("#btn-explore");
      
      await page.click(".cat-tab[data-cat='Coding']");
      await expect(page.locator(".cat-tab[data-cat='Coding']")).toHaveClass(/active/);
      
      // Should show only coding agents
      const cards = page.locator(".agent-card");
      await expect(cards).toHaveCount(1); // Only Code Reviewer
    });
  });

  test.describe("Command Menu (⌘K)", () => {
    test("should open with Ctrl+K", async ({ page }) => {
      await page.keyboard.press("Control+K");
      await expect(page.locator("#cmd-menu")).toBeVisible();
      await expect(page.locator("#cmd-input")).toBeFocused();
    });

    test("should show all commands", async ({ page }) => {
      await page.keyboard.press("Control+K");
      await expect(page.locator(".cmd-item")).toHaveCount(7); // 7 commands defined
    });

    test("should filter commands", async ({ page }) => {
      await page.keyboard.press("Control+K");
      await page.fill("#cmd-input", "new");
      await expect(page.locator(".cmd-item")).toHaveCount(1);
      await expect(page.locator(".cmd-item")).toContainText("New conversation");
    });

    test("should close on Escape", async ({ page }) => {
      await page.keyboard.press("Control+K");
      await page.keyboard.press("Escape");
      await expect(page.locator("#cmd-menu")).toBeHidden();
    });
  });

  test.describe("Theme Toggle", () => {
    test("should toggle theme", async ({ page }) => {
      const body = page.locator("body");
      const initialTheme = await body.getAttribute("class");
      
      await page.click("#theme-toggle");
      await page.waitForTimeout(100);
      
      const newTheme = await body.getAttribute("class");
      expect(newTheme).not.toBe(initialTheme);
      
      // Toggle back
      await page.click("#theme-toggle");
      await page.waitForTimeout(100);
      const finalTheme = await body.getAttribute("class");
      expect(finalTheme).toBe(initialTheme);
    });
  });

  test.describe("Sidebar Collapse", () => {
    test("should collapse sidebar", async ({ page }) => {
      await page.click("#btn-sidebar-toggle");
      await expect(page.locator(".sidebar")).toHaveClass(/collapsed/);
      
      // Brand name should be hidden
      await expect(page.locator(".brand-name")).toBeHidden();
      
      // Expand back
      await page.click("#btn-sidebar-toggle");
      await expect(page.locator(".sidebar")).not.toHaveClass(/collapsed/);
    });
  });
});