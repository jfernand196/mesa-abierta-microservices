import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "{packages,services}/*/test/**/*.test.ts",
      "infra/test/**/*.test.ts",
      "web/test/**/*.test.ts",
    ],
  },
});
