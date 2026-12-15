/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Fixed port so the Tauri shell can point at it later.
  server: { port: 5173, strictPort: true },
  test: { environment: "node" },
});
