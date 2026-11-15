import { randomUUID } from "node:crypto";
import type { DomainEvent } from "@alegra-free-lunch/shared";
import { createSqsConsumer } from "@alegra-free-lunch/shared/aws";
import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { createDashboardEventHandler } from "../src/handlers/consume-events";
import { applyProjection } from "../src/infra/projection-repository";
import { readSnapshot } from "../src/infra/view-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);

let orderId: string;
let batchId: string;
beforeEach(async () => {
  await db.exec(
    `TRUNCATE dashboard.orders, dashboard.purchases, dashboard.processed_messages;
     UPDATE dashboard.inventory SET quantity = 5, stock_version = 0;`,
  );
  orderId = randomUUID();
  batchId = randomUUID();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

/** Consumidor real contra PGlite; dashboard no publica, así que va sin `publish`. */
const consumer = () =>
  createSqsConsumer(
    { service: "dashboard", pool: () => Promise.resolve(asPool(db)) },
    createDashboardEventHandler({ applyProjection }),
  );

function event(type: DomainEvent["type"], payload: object, occurredAt: string) {
  return {
    eventId: randomUUID(),
    type,
    version: 1,
    occurredAt,
    correlationId: orderId,
    payload: { orderId, ...payload },
  } as DomainEvent;
}

const t = (second: number) => `2026-11-15T12:00:${String(second).padStart(2, "0")}.000Z`;
const created = () => event("order.created", { batchId }, t(0));
const assigned = () => event("order.recipe_assigned", { recipeId: "R2" }, t(1));
const missing = (stockAfter: number, stockVersion: number) =>
  event(
    "ingredients.missing",
    {
      missing: [{ ingredient: "tomato", quantity: 1 }],
      stock: [{ ingredient: "tomato", stockAfter, stockVersion }],
    },
    t(2),
  );
const purchased = () =>
  event("ingredients.purchased", { purchased: [{ ingredient: "tomato", quantity: 3 }] }, t(3));
const reserved = (stockAfter: number, stockVersion: number) =>
  event(
    "ingredients.reserved",
    {
      reserved: [{ ingredient: "tomato", quantity: 1 }],
      stock: [{ ingredient: "tomato", stockAfter, stockVersion }],
    },
    t(4),
  );
const preparing = () => event("order.preparing", {}, t(5));
const delivered = () => event("order.delivered", {}, t(6));

const sqs = (...events: (DomainEvent | string)[]): SQSEvent =>
  ({
    Records: events.map((e, i) => ({
      messageId: `m${i}`,
      body: typeof e === "string" ? e : JSON.stringify(e),
    })),
  }) as unknown as SQSEvent;

const snapshot = () => readSnapshot(asPool(db));
const tomato = async () => (await snapshot()).inventory.find((i) => i.ingredient === "tomato");

describe("consumidor de dashboard: órdenes", () => {
  it("recorre todos los estados hasta DELIVERED con lote, receta y horas", async () => {
    const res = await consumer()(
      sqs(created(), assigned(), missing(0, 1), purchased(), reserved(2, 3), preparing()),
    );
    expect(res.batchItemFailures).toEqual([]);
    expect((await snapshot()).activeOrders).toMatchObject([{ orderId, status: "PREPARING" }]);

    await consumer()(sqs(delivered()));

    const { activeOrders, recentOrders } = await snapshot();
    expect(activeOrders).toEqual([]);
    expect(recentOrders).toEqual([
      {
        orderId,
        batchId,
        status: "DELIVERED",
        recipeId: "R2",
        createdAt: t(0),
        updatedAt: t(6),
        deliveredAt: t(6),
      },
    ]);
  });

  it("solo avanza: eventos en desorden terminan igual, aunque order.created llegue al final", async () => {
    const res = await consumer()(sqs(delivered(), preparing(), assigned(), created()));

    expect(res.batchItemFailures).toEqual([]);
    expect((await snapshot()).recentOrders).toMatchObject([
      { orderId, batchId, status: "DELIVERED", recipeId: "R2", createdAt: t(0), updatedAt: t(6) },
    ]);
  });
});

describe("consumidor de dashboard: inventario y compras", () => {
  it("aplica el stock solo si la versión es mayor que la guardada", async () => {
    await consumer()(sqs(reserved(2, 3)));
    expect(await tomato()).toMatchObject({ quantity: 2, stockVersion: 3 });

    // Atrasado: versión menor, no pisa el valor más nuevo.
    await consumer()(sqs(missing(0, 1)));
    expect(await tomato()).toMatchObject({ quantity: 2, stockVersion: 3 });
  });

  it("la siembra (versión 0) cede ante el primer evento real", async () => {
    expect(await tomato()).toMatchObject({ quantity: 5, stockVersion: 0 });

    await consumer()(sqs(missing(0, 1)));

    expect(await tomato()).toMatchObject({ quantity: 0, stockVersion: 1 });
    expect((await snapshot()).inventory).toHaveLength(10);
  });

  it("registra las compras logradas", async () => {
    await consumer()(sqs(purchased()));

    expect((await snapshot()).recentPurchases).toEqual([
      { orderId, ingredient: "tomato", quantity: 3, purchasedAt: t(3) },
    ]);
  });
});

describe("consumidor de dashboard: fallas", () => {
  it("una reentrega duplicada no registra la compra dos veces", async () => {
    const e = purchased();

    await consumer()(sqs(e));
    const res = await consumer()(sqs(e));

    expect(res.batchItemFailures).toEqual([]);
    expect((await snapshot()).recentPurchases).toHaveLength(1);
  });

  it("solo reintenta el mensaje inválido del lote", async () => {
    const res = await consumer()(sqs("no es json", created()));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect((await snapshot()).activeOrders).toMatchObject([{ orderId, status: "PENDING" }]);
  });

  it("si la base falla, reintenta el mensaje sin marcarlo", async () => {
    const e = created();
    const failing = createSqsConsumer(
      { service: "dashboard", pool: () => Promise.resolve(asPool(db)) },
      createDashboardEventHandler({ applyProjection: () => Promise.reject(new Error("caída")) }),
    );

    const res = await failing(sqs(e));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    const { rows } = await db.query(
      "SELECT 1 FROM dashboard.processed_messages WHERE message_id = $1",
      [e.eventId],
    );
    expect(rows).toEqual([]);
  });
});
