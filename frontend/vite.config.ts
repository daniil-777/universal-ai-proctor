import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "node:path";
import fs from "node:fs";
import type { Plugin } from "vite";

/**
 * Never publish local tool state: agent memory folders (.swarm, .claude-flow), vector stores (*.db, *.rvf) and macOS
 * AppleDouble files that tools may drop into public/ are removed from the build output (20261007f: they were downloadable).
 */
const PRIVATE_ARTIFACT = /^\.(?!well-known$)|\.(?:db|db-wal|db-shm|sqlite|rvf|lock)$/iu;
export function stripPrivateArtifacts(): Plugin {
  let outDir = "dist";
  return {
    name: "strip-private-artifacts", apply: "build",
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      const removed: string[] = [];
      const walk = (dir: string) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (PRIVATE_ARTIFACT.test(entry.name)) { fs.rmSync(full, { recursive: true, force: true }); removed.push(path.relative(outDir, full)); }
          else if (entry.isDirectory()) walk(full);
        }
      };
      if (fs.existsSync(outDir)) walk(outDir);
      if (removed.length) this.warn(`removed private artifacts from the build: ${removed.join(", ")}`);
    },
  };
}
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const apiTarget = process.env.VITE_API_URL || env.VITE_API_URL || "http://127.0.0.1:8101";
  return {
    base: env.VITE_BASE_PATH || "/",
    plugins: [react(), stripPrivateArtifacts()],
    server: {
      host: "127.0.0.1",
      port: 8180,
      strictPort: true,
      fs: { allow: [__dirname, path.resolve(__dirname, "../packages/document-intelligence")] },
      proxy: {
        "/api": { target: apiTarget, changeOrigin: false },
        "/models": { target: apiTarget, changeOrigin: false },
      },
    },
  resolve: {
    alias: { "@cueveris/document-intelligence": path.resolve(__dirname, "../packages/document-intelligence/src"), "@": path.resolve(__dirname, "src") },
    dedupe: ["react", "react-dom"],
  },
  // On-device visual reader: module worker, and keep transformers.js (with its ONNX Runtime Web wasm) out of dep pre-bundling.
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@huggingface/transformers"] },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          "react-vendor": ["react", "react-dom", "react-router-dom"],
          charts: ["recharts"],
        },
      },
    },
  },
  };
});
