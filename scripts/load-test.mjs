// scripts/load-test.mjs
// Uso: npm run load-test [-- 200]
// Prueba de carga (PLANNING §9): pide N platos de golpe (200 por defecto), mide cuánto tardan
// en llegar a DELIVERED (total, p50 y p95 por plato), cuenta compras e intentos fallidos en la
// plaza y verifica el sistema al terminar.
import { runBatch } from "./lib/batch-run.mjs";

const quantity = Number(process.argv[2] ?? 200);
if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
  console.error("La cantidad debe ser un entero entre 1 y 500.");
  process.exit(1);
}

process.exitCode = await runBatch({ quantity, timeoutMs: 20 * 60_000 });
