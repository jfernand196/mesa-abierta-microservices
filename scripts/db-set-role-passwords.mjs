// scripts/db-set-role-passwords.mjs
// Uso: npm run db:set-passwords
// Da LOGIN y contraseña a los roles de servicio creados NOLOGIN por la migración
// inicial. Las contraseñas llegan por variables de entorno (p. ej. leídas de SSM
// en la misma terminal) y nunca se imprimen ni se escriben en archivos.
// Neon exige la contraseña en texto plano (no acepta hashes SCRAM) con al menos
// 60 bits de entropía; viaja por TLS y Neon la guarda como SCRAM-SHA-256.
import pg from "pg";
import { readDirectDbUrl } from "./lib/direct-db-url.mjs";

const ROLES = {
  orders_service: "ORDERS_DB_PASSWORD",
  kitchen_service: "KITCHEN_DB_PASSWORD",
  warehouse_service: "WAREHOUSE_DB_PASSWORD",
  market_service: "MARKET_DB_PASSWORD",
  dashboard_service: "DASHBOARD_DB_PASSWORD",
};
const MIN_LENGTH = 24;

const updates = Object.entries(ROLES)
  .map(([role, env]) => ({ role, env, password: process.env[env] }))
  .filter(({ password }) => password !== undefined);

if (updates.length === 0) {
  console.error(`Define al menos una de: ${Object.values(ROLES).join(", ")}.`);
  process.exit(1);
}
for (const { env, password } of updates) {
  if (password.length < MIN_LENGTH) {
    console.error(`${env} debe tener al menos ${MIN_LENGTH} caracteres.`);
    process.exit(1);
  }
}

let db;
try {
  db = readDirectDbUrl();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const client = new pg.Client({ connectionString: db.url });
await client.connect();
try {
  await client.query("BEGIN");
  for (const { role, password } of updates) {
    // ALTER ROLE no acepta parámetros: format() escapa el nombre (%I) y la contraseña (%L).
    const { rows } = await client.query(
      "SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', $1::text, $2::text) AS sql",
      [role, password],
    );
    await client.query(rows[0].sql);
    console.log(`✓ ${role}`);
  }
  await client.query("COMMIT");
  console.log(`Contraseñas actualizadas en ${db.target}.`);
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  // El mensaje de Postgres no incluye la contraseña; el SQL generado no se imprime.
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
