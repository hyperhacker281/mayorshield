import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Same-origin /api → backend (avoids browser CORS on the demo laptop).
    proxy: {
      "/api": {
        // 127.0.0.1 (not localhost): Node may resolve localhost to ::1 while uvicorn binds IPv4 only.
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
      },
    },
  },
});
