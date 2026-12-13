import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { developmentHeaders, productionHeaders } from "./security/headers.js";

export default defineConfig({
  plugins: [react()],
  root: "frontend",
  server: {
    headers: developmentHeaders,
    proxy: {
      "/api": process.env.DAYMARK_API_URL || "http://127.0.0.1:8000",
    },
  },
  preview: {
    headers: productionHeaders,
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
  },
});
