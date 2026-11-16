// scripts/db-reset-data.mjs
// Uso: npm run db:reset-data -- --yes
// Corre scripts/sql/reset-demo-data.sql contra Neon (URL directa en DATABASE_URL_DIRECT).
// Antes comprueba que las colas y sus DLQ estén vacías y sin mensajes en vuelo: un mensaje a
// medio procesar escribiría después de la limpieza.
import fs from "node:fs";
import { GetQueueAttributesCommand, ListQueuesCommand, SQSClient } from "@aws-sdk/client-sqs";
import pg from "pg";
import { readDirectDbUrl } from "./lib/direct-db-url.mjs";

const SQL_FILE = new URL("./sql/reset-demo-data.sql", import.meta.url);
const ATTRIBUTES = [
  "ApproximateNumberOfMessages",
  "ApproximateNumberOfMessagesNotVisible",
  "ApproximateNumberOfMessagesDelayed",
];

if (!process.argv.includes("--yes")) {
  console.error("Borra los datos de prueba de todos los servicios. Confirma con --yes.");
  process.exit(1);
}

const sqs = new SQSClient({ region: "us-east-1" });
const { QueueUrls = [] } = await sqs.send(new ListQueuesCommand({ QueueNamePrefix: "FreeLunch" }));
let busy = false;
for (const url of QueueUrls) {
  const { Attributes = {} } = await sqs.send(
    new GetQueueAttributesCommand({ QueueUrl: url, AttributeNames: ATTRIBUTES }),
  );
  const counts = ATTRIBUTES.map((a) => Number(Attributes[a]));
  busy ||= counts.some((n) => n > 0);
  console.log(
    url.split("/").pop().padEnd(48),
    counts.join(" / "),
    "(visibles / en vuelo / demorados)",
  );
}
if (QueueUrls.length !== 10 || busy) {
  console.error(
    `No se limpia: se esperaban 10 colas vacías y hay ${QueueUrls.length}${busy ? " con mensajes" : ""}.`,
  );
  process.exit(1);
}

const { url, target } = readDirectDbUrl();
const client = new pg.Client({
  connectionString: url.replace("sslmode=require", "sslmode=verify-full"),
});
await client.connect();
try {
  console.log(`Limpiando ${target}`);
  await client.query(fs.readFileSync(SQL_FILE, "utf8"));
  console.log("Listo: COMMIT con la verificación en verde.");
} catch (error) {
  // El archivo abre su propia transacción: si algo falló, se revierte completa.
  await client.query("ROLLBACK").catch(() => undefined);
  console.error(`Falló y no se cambió nada: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
