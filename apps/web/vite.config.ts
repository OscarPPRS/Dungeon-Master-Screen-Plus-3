import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // reachable from the tablet on the home network
    port: 5173,
    proxy: { "/api": "http://localhost:4317" },
  },
});
