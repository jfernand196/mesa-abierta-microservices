import { randomUUID } from "node:crypto";
import type { DomainEvent } from "@alegra-free-lunch/shared";
import { createSqsConsumer } from "@alegra-free-lunch/shared/aws";
import type { PublishEvents } from "@alegra-free-lunch/shared/db";
import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { createOrdersEventHandler } from "../src/handlers/consume-events";
import { applyTransition } from "../src/infra/order-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);

let publish: ReturnType<typeof vi.fn<PublishEvents>>;
let orderId: string;
beforeEach(async () => {
  await db.exec("TRUNCATE orders.orders, orders.outbox, orders.processed_messages");
  orderId = randomUUID();
  await db.query("INSERT INTO orders.orders (id, batch_id) VALUES ($1, $2)", [
    orderId,
    randomUUID(),
  ]);
  publish = vi.fn<PublishEvents>().mockResolvedValue();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

/** Consumidor real contra PGlite. */
const consumer = () =>
  createSqsConsumer(
    { service: "orders", pool: () => Promise.resolve(asPool(db)), publish },
    createOrdersEventHandler({ applyTransition }),
  );

function event(type: DomainEvent["type"], payload: object, occurredAt = new Date().toISOString()) {
  return {
    eventId: randomUUID(),
    type,
    version: 1,
    occurredAt,
    correlationId: orderId,
    payload: { orderId, ...payload },
  } as DomainEvent;
}

const recipeAssigned = () => event("order.recipe_assigned", { recipeId: "R2" });
const missing = () =>
  event("ingredients.missing", {
    missing: [{ ingredient: "tomato", quantity: 1 }],
    stock: [{ ingredient: "tomato", stockAfter: 0, stockVersion: 1 }],
  });
const preparing = () => event("order.preparing", {});
const delivered = () => event("order.delivered", {}, "2026-11-14T12:00:00.000Z");

const sqs = (...events: (DomainEvent | string)[]): SQSEvent =>
  ({
    Records: events.map((e, i) => ({
      messageId: `m${i}`,
      body: typeof e === "string" ? e : JSON.stringify(e),
    })),
  }) as unknown as SQSEvent;

async function order() {
  const { rows } = await db.query<{
    status: string;
    recipe_id: string | null;
    delivered_at: Date | null;
  }>("SELECT status, recipe_id, delivered_at FROM orders.orders WHERE id = $1", [orderId]);
  const row = rows[0];
  return {
    status: row?.status,
    recipeId: row?.recipe_id,
    deliveredAt: row?.delivered_at?.toISOString() ?? null,
  };
}

describe("consumidor de orders: proyección de estados", () => {
  it("order.recipe_assigned: pasa de PENDING a WAITING_INGREDIENTS con la receta", async () => {
    const res = await consumer()(sqs(recipeAssigned()));

    expect(res.batchItemFailures).toEqual([]);
    expect(await order()).toEqual({
      status: "WAITING_INGREDIENTS",
      recipeId: "R2",
      deliveredAt: null,
    });
    expect(publish).not.toHaveBeenCalled();
  });

  it("recorre todos los estados en orden hasta DELIVERED con delivered_at", async () => {
    await consumer()(sqs(recipeAssigned()));
    await consumer()(sqs(missing()));
    expect((await order()).status).toBe("BUYING");
    await consumer()(sqs(preparing()));
    expect((await order()).status).toBe("PREPARING");
    await consumer()(sqs(delivered()));

    expect(await order()).toEqual({
      status: "DELIVERED",
      recipeId: "R2",
      deliveredAt: "2026-11-14T12:00:00.000Z",
    });
  });

  it("no retrocede con eventos atrasados y aun así llena la receta que faltaba", async () => {
    const res = await consumer()(sqs(delivered(), preparing(), missing(), recipeAssigned()));

    expect(res.batchItemFailures).toEqual([]);
    expect(await order()).toEqual({
      status: "DELIVERED",
      recipeId: "R2",
      deliveredAt: "2026-11-14T12:00:00.000Z",
    });
  });

  it("una reentrega duplicada se marca una sola vez", async () => {
    const e = recipeAssigned();

    await consumer()(sqs(e));
    const res = await consumer()(sqs(e));

    expect(res.batchItemFailures).toEqual([]);
    const { rows } = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM orders.processed_messages",
    );
    expect(rows[0]?.n).toBe(1);
  });
});

describe("consumidor de orders: fallas", () => {
  it("solo reintenta el mensaje inválido del lote", async () => {
    const res = await consumer()(sqs("no es json", recipeAssigned()));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect((await order()).status).toBe("WAITING_INGREDIENTS");
  });

  it("reintenta un evento de una orden que no existe y no lo marca", async () => {
    const e = {
      ...recipeAssigned(),
      payload: { orderId: randomUUID(), recipeId: "R2" },
    } as DomainEvent;

    const res = await consumer()(sqs(e));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    const { rows } = await db.query(
      "SELECT 1 FROM orders.processed_messages WHERE message_id = $1",
      [e.eventId],
    );
    expect(rows).toEqual([]);
  });

  it("si SNS falla al barrer pendientes, igual proyecta el estado", async () => {
    publish.mockRejectedValue(new Error("SNS caído"));

    const res = await consumer()(sqs(recipeAssigned()));

    expect(res.batchItemFailures).toEqual([]);
    expect((await order()).status).toBe("WAITING_INGREDIENTS");
  });
});
