import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Integration tests talk to a running backend, so they are kept out of `npm test`.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["integration/**/*.int.{ts,tsx}"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
