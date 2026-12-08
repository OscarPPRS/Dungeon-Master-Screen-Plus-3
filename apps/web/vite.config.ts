import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { tableShell } from "./src/table-mode/shell-build.js";

export default defineConfig({
  plugins: [react(), tableShell()],
  server: {
    host: true, // reachable from the tablet on the home network
    port: 5173,
    proxy: { "/api": "http://localhost:4317" },
  },
});
