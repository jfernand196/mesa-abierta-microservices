// scripts/test-integration.mjs
// Uso: npm run test:integration
// Levanta un PostgreSQL desechable en Docker, corre los tests de integración contra él y lo
// borra. Con TEST_DATABASE_URL definida (la CI usa un servicio de PostgreSQL) no usa Docker.
import { spawnSync } from "node:child_process";

const IMAGE = "postgres:17-alpine";
const PORT = 55432;
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", ...opts });

let container;
if (!process.env.TEST_DATABASE_URL) {
  const started = run(
    "docker",
    ["run", "-d", "--rm", "-e", "POSTGRES_PASSWORD=test", "-p", `${PORT}:5432`, IMAGE],
    { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" },
  );
  if (started.status !== 0) process.exit(started.status ?? 1);
  container = started.stdout.trim();
  // pg_isready contra TCP: el socket local responde antes de que el servidor final arranque.
  for (let i = 0; i < 60; i++) {
    const ready = run(
      "docker",
      ["exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"],
      {
        stdio: "ignore",
      },
    );
    if (ready.status === 0) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  process.env.TEST_DATABASE_URL = `postgres://postgres:test@localhost:${PORT}/postgres`;
}

// Sin argumentos sueltos: npx es un .cmd en Windows y necesita shell.
const result = spawnSync("npx vitest run --config vitest.integration.config.ts", {
  stdio: "inherit",
  shell: true,
});
if (container) run("docker", ["stop", container], { stdio: "ignore" });
process.exit(result.status ?? 1);
