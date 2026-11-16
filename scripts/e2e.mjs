// scripts/e2e.mjs
// Uso: npm run e2e
// Pide 3 platos al entorno desplegado, espera a que lleguen a DELIVERED (máx. 3 min) y
// verifica inventario, DLQ y outbox. Sale con 1 si algo falla: se corre antes de la entrega.
import { runBatch } from "./lib/batch-run.mjs";

process.exitCode = await runBatch({ quantity: 3, timeoutMs: 3 * 60_000 });
