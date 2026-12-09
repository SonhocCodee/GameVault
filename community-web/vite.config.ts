import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
export default defineConfig({
  root: path.resolve(__dirname),
  base: "/community/",
  publicDir: path.resolve(__dirname, "../public"),
  plugins: [react()],
  server: {
    port: 5175,
    strictPort: true,
    proxy: { "/api": { target: "http://127.0.0.1:8787", changeOrigin: true, ws: true } },
  },
  build: {
    outDir: path.resolve(__dirname, "../worker/admin-assets/community"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, "/");
          if (normalized.includes("/node_modules/")) {
            if (
              normalized.includes("/node_modules/react/") ||
              normalized.includes("/node_modules/react-dom/") ||
              normalized.includes("/node_modules/scheduler/")
            ) {
              return "react-vendor";
            }
            if (normalized.includes("/node_modules/lucide-react/")) {
              return "icons";
            }
            return "vendor";
          }
          if (
            normalized.includes("/src/renderer/community/GameHub.tsx") ||
            normalized.includes("/src/renderer/community/ShopView.tsx") ||
            normalized.includes("/src/renderer/community/MonthlyRankings.tsx") ||
            normalized.includes("/src/renderer/community/PlayerBoard.tsx")
          ) {
            return "community-views";
          }
        },
      },
    },
  },
});
