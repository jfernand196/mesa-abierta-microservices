// scripts/db-migrate.mjs
// Uso: npm run db:migrate -- <status|migrate|rollback>
// Envuelve dbmate: valida la URL directa y no permite create/drop/up (crearían o
// borrarían la base completa) ni el volcado de schema.sql.
import { spawnSync } from "node:child_process";
import { resolveBinary } from "dbmate";
import { DIRECT_URL_ENV, readDirectDbUrl } from "./lib/direct-db-url.mjs";

const ALLOWED = new Set(["status", "migrate", "rollback"]);
const [command, ...rest] = process.argv.slice(2);

if (!ALLOWED.has(command)) {
  console.error(`Comando no permitido: ${command ?? "(vacío)"}. Usa: ${[...ALLOWED].join(", ")}.`);
  process.exit(1);
}

let target;
try {
  ({ target } = readDirectDbUrl());
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

console.log(`dbmate ${command} → ${target}`);

const result = spawnSync(
  resolveBinary(),
  [
    "--env",
    DIRECT_URL_ENV,
    "--migrations-dir",
    "db/migrations",
    "--no-dump-schema",
    "--migration-lock",
    command,
    ...rest,
  ],
  { stdio: "inherit" },
);

process.exit(result.status ?? 1);
