import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: "frontend",
  server: {
    proxy: {
      "/api": process.env.DAYMARK_API_URL || "http://127.0.0.1:8000",
    },
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});
