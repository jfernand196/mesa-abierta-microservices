import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "{packages,services}/*/test/**/*.test.ts",
      "infra/test/**/*.test.ts",
      "web/test/**/*.test.ts",
    ],
    // Necesitan PostgreSQL real: `npm run test:integration` (vitest.integration.config.ts).
    exclude: ["**/node_modules/**", "**/test/integration/**"],
  },
});
