import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

const SERVER_PORT = 3000;
const projectDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(projectDir, "src/client"),
  build: {
    outDir: path.join(projectDir, "dist/client"),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/socket.io": {
        target: `http://localhost:${SERVER_PORT}`,
        ws: true,
      },
    },
  },
});
