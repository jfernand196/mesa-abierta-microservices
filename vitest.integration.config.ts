import { defineConfig } from "vitest/config";

// Tests de integración contra PostgreSQL real (TEST_DATABASE_URL): `npm run test:integration`.
export default defineConfig({
  test: {
    include: ["{packages,services}/*/test/integration/**/*.test.ts"],
  },
});
