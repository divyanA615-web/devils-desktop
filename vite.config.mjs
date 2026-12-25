import { defineConfig } from "vite";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";
import electron from "vite-plugin-electron";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Vite's dev server injects CSS through inline <style> tags, which the production
// CSP forbids. Relax only style-src while serving so `npm run dev` renders correctly;
// production builds keep the strict CSP from index.html untouched.
function devServerCsp() {
  return {
    name: "dev-server-csp",
    apply: "serve",
    transformIndexHtml(html) {
      return html.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'");
    },
  };
}

export default defineConfig(({ mode }) => {
  const isWeb = process.env.VITE_WEB === "1" || mode === "web";
  return {
    root: resolve(__dirname, "src/renderer"),
    base: "./",
    publicDir: false,
    build: {
      outDir: resolve(__dirname, "dist/renderer"),
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      strictPort: true,
    },
    resolve: {
      alias: {
        "@shared": resolve(__dirname, "src/shared"),
        "@main": resolve(__dirname, "src/main"),
      },
    },
    plugins: isWeb
      ? []
      : [
          devServerCsp(),
          electron([
            {
              entry: resolve(__dirname, "src/main/index.ts"),
              vite: {
                build: {
                  outDir: resolve(__dirname, "dist/main"),
                  rollupOptions: {
                    external: [
                      "electron",
                      "@modelcontextprotocol/sdk/client/index.js",
                      "@modelcontextprotocol/sdk/client/stdio.js",
                    ],
                  },
                },
              },
            },
            {
              entry: resolve(__dirname, "src/preload/index.ts"),
              onstart: (args) => args.reload(),
              vite: {
                build: {
                  outDir: resolve(__dirname, "dist/preload"),
                  // Sandboxed Electron preload scripts are loaded as CommonJS, so emit CJS explicitly.
                  // `.cjs` keeps Node from treating it as ESM in this "type": "module" package.
                  lib: {
                    entry: resolve(__dirname, "src/preload/index.ts"),
                    formats: ["cjs"],
                    fileName: () => "index.cjs",
                  },
                  rolldownOptions: {
                    external: ["electron"],
                    output: {
                      format: "cjs",
                      entryFileNames: "index.cjs",
                      codeSplitting: false,
                    },
                  },
                },
              },
            },
          ]),
        ],
  };
});
