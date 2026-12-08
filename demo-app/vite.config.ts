import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The portfolio demo is a static build: sample data only, no API proxy and no backend.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
  },
  build: {
    target: "es2020",
  },
});
