// Builds the web renderer and serves it on the preview port as a single Node process.
// Running Vite's JS API directly (instead of `npm run ...`) keeps Playwright's
// Windows webServer teardown reliable: if the parent shell is killed, this
// process notices the closed stdin/parent and shuts itself down.

import { build, preview } from "vite";

await build({ mode: "web" });
const server = await preview({
  mode: "web",
  preview: { port: 4173, strictPort: true },
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  try {
    await server.httpServer.close();
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.resume();
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);

// Watch the spawning shell (cmd.exe) in case Playwright's Windows tree kill
// terminates the shell without closing the inherited stdin handle.
const parentPid = process.ppid;
setInterval(() => {
  if (!parentPid || closing) return;
  try {
    process.kill(parentPid, 0);
  } catch {
    void shutdown();
  }
}, 500);
