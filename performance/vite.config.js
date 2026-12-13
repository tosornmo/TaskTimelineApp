import { defineConfig } from "vite";
import config from "../vite.config.js";

export default defineConfig({
  ...config,
  preview: { ...config.preview, proxy: { "/api": "http://127.0.0.1:8102" } },
  plugins: [
    ...config.plugins,
    {
      name: "performance-calibration",
      configurePreviewServer(server) {
        server.middlewares.use("/__performance", (request, response) => {
          response.setHeader("Cache-Control", "no-store");
          if (request.method === "GET" && request.url === "/page") {
            response.setHeader("Content-Type", "text/html");
            response.end("<!doctype html><title>Network calibration</title>");
          } else if (request.method === "GET" && request.url === "/download") {
            const body = Buffer.alloc(256 * 1024, 65);
            response.setHeader("Content-Type", "application/octet-stream");
            response.setHeader("Content-Length", body.length);
            response.end(body);
          } else if (request.method === "GET" && request.url === "/ping") {
            response.end("ping");
          } else if (request.method === "POST" && request.url === "/upload") {
            let bytes = 0;
            request.on("data", (data) => { bytes += data.length; });
            request.on("end", () => {
              response.setHeader("Content-Type", "application/json");
              response.end(JSON.stringify({ bytes }));
            });
          } else {
            response.statusCode = 404;
            response.end("Unknown calibration endpoint");
          }
        });
      },
    },
  ],
});
