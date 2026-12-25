import { defineConfig, devices } from "@playwright/test";

// Playwright's Windows teardown calls `taskkill` through cmd.exe. Some shells
// launch Node with a PATH that omits System32, which leaves web servers alive.
if (process.platform === "win32") {
  const system32 = `${process.env.SystemRoot || "C:\\Windows"}\\System32`;
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") || "Path";
  const current = process.env[pathKey] || "";
  if (!current.toLowerCase().split(";").includes(system32.toLowerCase())) {
    process.env[pathKey] = current ? `${current};${system32}` : system32;
  }
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "node tests/e2e/web-server.mjs",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 180000,
    env: {
      NODE_ENV: "production",
    },
  },
  timeout: 60000,
  expect: {
    timeout: 10000,
  },
});
