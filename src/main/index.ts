import { app, BrowserWindow } from "electron";
import * as path from "path";
import { fileURLToPath } from "url";
import { loadConfig } from "./config.js";
import { registerIpc, setWindow, startTaskScheduler, audit } from "./ipc.js";
import { stopAllServers } from "./mcp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let win: BrowserWindow | null = null;

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: "#1a0d10",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  setWindow(win);

  win.webContents.on("preload-error", (_event, preloadPath, error) => {
    console.error(`Failed to load preload script ${preloadPath}:`, error);
  });

  // In development, load from Vite dev server. VITE_DEV_SERVER_URL is set by vite-plugin-electron.
  const devServerUrl =
    process.env.VITE_DEV_SERVER_URL ??
    (process.env.NODE_ENV === "development" || process.argv.includes("--dev")
      ? "http://localhost:5173"
      : null);
  if (devServerUrl) {
    win.loadURL(devServerUrl);
    win.webContents.openDevTools();
  } else {
    win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
}

app.whenReady().then(() => {
  loadConfig();
  audit("app_start", {});
  registerIpc();
  createWindow();
  startTaskScheduler();
});

app.on("before-quit", async () => {
  await stopAllServers();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Handle unhandled promise rejections
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled Rejection:", reason);
  audit("unhandled_rejection", { reason: String(reason) });
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception:", error);
  audit("uncaught_exception", { error: error.message, stack: error.stack });
});