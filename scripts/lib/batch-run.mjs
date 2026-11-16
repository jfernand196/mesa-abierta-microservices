// Pide un lote de platos a la API desplegada, espera a que lleguen a DELIVERED y verifica
// el sistema al terminar. Lo usan scripts/e2e.mjs y scripts/load-test.mjs.
// Solo lee: la URL de la API sale de CloudFormation, la de la base de SSM y las DLQ de SQS.
import { execFileSync } from "node:child_process";
import { GetQueueAttributesCommand, ListQueuesCommand, SQSClient } from "@aws-sdk/client-sqs";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import pg from "pg";

const REGION = "us-east-1";
const DIRECT_URL_PARAMETER = "/alegra-free-lunch/db/direct-url";
const OUTBOX_SCHEMAS = ["orders", "kitchen", "warehouse", "market"];
const POLL_MS = 2000;

function apiUrl() {
  if (process.env.API_URL) return process.env.API_URL.replace(/\/$/, "");
  // Con la CLI de AWS para no sumar @aws-sdk/client-cloudformation solo por esto.
  const url = execFileSync(
    "aws",
    [
      "cloudformation",
      "describe-stacks",
      "--region",
      REGION,
      "--stack-name",
      "FreeLunchApi",
      "--query",
      "Stacks[0].Outputs[?OutputKey=='ApiUrl'].OutputValue",
      "--output",
      "text",
    ],
    { encoding: "utf8" },
  ).trim();
  if (!url.startsWith("https://")) throw new Error("FreeLunchApi no tiene el output ApiUrl");
  return url.replace(/\/$/, "");
}

/** URL directa de Neon: de DATABASE_URL_DIRECT si está en la terminal, si no de SSM. */
async function openDb() {
  let url = process.env.DATABASE_URL_DIRECT;
  if (!url) {
    const ssm = new SSMClient({ region: REGION });
    const { Parameter } = await ssm.send(
      new GetParameterCommand({ Name: DIRECT_URL_PARAMETER, WithDecryption: true }),
    );
    url = Parameter?.Value;
  }
  if (!url) throw new Error(`No se encontró la URL de la base (${DIRECT_URL_PARAMETER})`);
  // verify-full explícito: es lo que pg ya hace con require y evita su aviso de deprecación.
  const client = new pg.Client({
    connectionString: url.replace("sslmode=require", "sslmode=verify-full"),
  });
  await client.connect();
  // Las consultas de verificación nunca escriben.
  await client.query("SET default_transaction_read_only = on");
  return client;
}

async function createBatch(api, quantity) {
  const res = await fetch(`${api}/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ quantity }),
  });
  const body = await res.json().catch(() => null);
  if (res.status !== 202 || !body?.batchId) {
    throw new Error(`POST /orders respondió ${res.status}: ${JSON.stringify(body)}`);
  }
  return body.batchId;
}

async function statusCounts(db, batchId) {
  const { rows } = await db.query(
    `SELECT status, count(*)::int AS n FROM orders.orders WHERE batch_id = $1 GROUP BY status`,
    [batchId],
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

async function waitForDelivery(db, batchId, quantity, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  for (;;) {
    const counts = await statusCounts(db, batchId);
    const line = Object.entries(counts)
      .map(([s, n]) => `${s}=${n}`)
      .join(" ");
    if (line !== last) console.log(`  [${new Date().toISOString().slice(11, 19)}] ${line}`);
    last = line;
    if ((counts.DELIVERED ?? 0) === quantity) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}

function percentile(sorted, p) {
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

async function batchMetrics(db, batchId) {
  const { rows } = await db.query(
    `SELECT extract(epoch FROM delivered_at - created_at) * 1000 AS ms
       FROM orders.orders WHERE batch_id = $1 AND delivered_at IS NOT NULL ORDER BY 1`,
    [batchId],
  );
  const perPlate = rows.map((r) => Number(r.ms));
  const { rows: span } = await db.query(
    `SELECT extract(epoch FROM max(delivered_at) - min(created_at)) * 1000 AS ms
       FROM orders.orders WHERE batch_id = $1`,
    [batchId],
  );
  const { rows: buys } = await db.query(
    `SELECT count(*)::int AS attempts,
            count(*) FILTER (WHERE p.quantity_sold > 0)::int AS purchases,
            count(*) FILTER (WHERE p.quantity_sold = 0)::int AS failed,
            coalesce(sum(p.quantity_sold), 0)::int AS units
       FROM market.purchases p JOIN orders.orders o ON o.id = p.order_id
      WHERE o.batch_id = $1`,
    [batchId],
  );
  return {
    totalMs: Number(span[0].ms),
    p50Ms: percentile(perPlate, 50),
    p95Ms: percentile(perPlate, 95),
    maxMs: perPlate.at(-1),
    ...buys[0],
  };
}

async function dlqDepths() {
  const sqs = new SQSClient({ region: REGION });
  const { QueueUrls = [] } = await sqs.send(
    new ListQueuesCommand({ QueueNamePrefix: "FreeLunch" }),
  );
  const depths = {};
  for (const url of QueueUrls.filter((u) => u.includes("Dlq"))) {
    const { Attributes } = await sqs.send(
      new GetQueueAttributesCommand({
        QueueUrl: url,
        AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
      }),
    );
    depths[url.split("/").pop().split("-")[0]] =
      Number(Attributes.ApproximateNumberOfMessages) +
      Number(Attributes.ApproximateNumberOfMessagesNotVisible);
  }
  return depths;
}

/** Verificaciones del cierre: devuelve [{ name, ok, detail }]. */
async function systemChecks(db, batchId) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok, detail });

  const counts = await statusCounts(db, batchId);
  const stuck = Object.entries(counts).filter(([s]) => s !== "DELIVERED");
  add("ninguna orden del lote atascada", stuck.length === 0, JSON.stringify(counts));

  const { rows: waiting } = await db.query(
    `SELECT count(*)::int AS n FROM warehouse.reservation_requests r
       JOIN orders.orders o ON o.id = r.order_id
      WHERE o.batch_id = $1 AND r.status <> 'RESERVED'`,
    [batchId],
  );
  add("reservas del lote cerradas", waiting[0].n === 0, `${waiting[0].n} sin RESERVED`);

  const { rows: negative } = await db.query(
    `SELECT ingredient, quantity FROM warehouse.inventory WHERE quantity < 0`,
  );
  add("ningún ingrediente negativo", negative.length === 0, JSON.stringify(negative));

  const { rows: mismatch } = await db.query(
    `SELECT i.ingredient, i.quantity, coalesce(m.net, 0)::int AS movements
       FROM warehouse.inventory i
       LEFT JOIN (SELECT warehouse_id, ingredient,
                         sum(CASE WHEN type = 'CONSUMPTION' THEN -quantity ELSE quantity END) AS net
                    FROM warehouse.movements GROUP BY 1, 2) m
         ON m.warehouse_id = i.warehouse_id AND m.ingredient = i.ingredient
      WHERE i.quantity <> coalesce(m.net, 0)`,
  );
  add("inventario cuadrado con los movimientos", mismatch.length === 0, JSON.stringify(mismatch));

  const dlq = await dlqDepths();
  add(
    "DLQ vacías",
    Object.values(dlq).every((n) => n === 0),
    JSON.stringify(dlq),
  );

  const pending = {};
  for (const schema of OUTBOX_SCHEMAS) {
    const { rows } = await db.query(
      `SELECT count(*)::int AS n FROM ${schema}.outbox WHERE published_at IS NULL`,
    );
    pending[schema] = rows[0].n;
  }
  add(
    "outbox sin pendientes",
    Object.values(pending).every((n) => n === 0),
    JSON.stringify(pending),
  );
  return checks;
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

/** Corre el lote y devuelve el código de salida del proceso: 0 si todo pasó. */
export async function runBatch({ quantity, timeoutMs }) {
  const api = apiUrl();
  const db = await openDb();
  try {
    console.log(`POST ${api}/orders { quantity: ${quantity} }`);
    const startedAt = Date.now();
    const batchId = await createBatch(api, quantity);
    console.log(`lote ${batchId}`);

    const delivered = await waitForDelivery(db, batchId, quantity, timeoutMs);
    const wallMs = Date.now() - startedAt;
    console.log(delivered ? "todos DELIVERED" : `tiempo agotado (${seconds(timeoutMs)})`);

    const m = await batchMetrics(db, batchId);
    console.log("\nResultado");
    console.log(`  platos:                ${quantity}`);
    console.log(
      `  tiempo total (DB):     ${seconds(m.totalMs)}  (reloj del script: ${seconds(wallMs)})`,
    );
    console.log(
      `  por plato p50 / p95:   ${seconds(m.p50Ms)} / ${seconds(m.p95Ms)} (máx ${seconds(m.maxMs)})`,
    );
    console.log(
      `  intentos en la plaza:  ${m.attempts} (${m.purchases} con compra, ${m.failed} en 0)`,
    );
    console.log(`  unidades compradas:    ${m.units}`);

    console.log("\nVerificaciones");
    const checks = await systemChecks(db, batchId);
    for (const c of checks) console.log(`  ${c.ok ? "OK  " : "FALLA"} ${c.name}: ${c.detail}`);
    return delivered && checks.every((c) => c.ok) ? 0 : 1;
  } finally {
    await db.end();
  }
}
