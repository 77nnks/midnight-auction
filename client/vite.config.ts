import { defineConfig } from "vite";

// Tauri の推奨設定: 開発サーバーは固定ポート、ビルドは dist へ
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: { target: "es2022", outDir: "dist", chunkSizeWarningLimit: 1500 }, // Three.js を含むため
});
