import { randomUUID } from "node:crypto";
import type { DomainEvent } from "@alegra-free-lunch/shared";
import { createSqsConsumer } from "@alegra-free-lunch/shared/aws";
import type { PublishEvents } from "@alegra-free-lunch/shared/db";
import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { createKitchenEventHandler } from "../src/handlers/consume-events";
import { hasAssignment, insertAssignment, listRecipes } from "../src/infra/recipe-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);

let publish: ReturnType<typeof vi.fn<PublishEvents>>;
beforeEach(async () => {
  await db.exec("TRUNCATE kitchen.assignments, kitchen.outbox, kitchen.processed_messages");
  publish = vi.fn<PublishEvents>().mockResolvedValue();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

/** Consumidor real contra PGlite, con `random` fijo en la segunda receta (R2). */
function consumer() {
  return createSqsConsumer(
    { service: "kitchen", pool: () => Promise.resolve(asPool(db)), publish },
    createKitchenEventHandler({
      listRecipes,
      insertAssignment,
      hasAssignment,
      random: () => 0.2,
      newId: randomUUID,
      now: () => new Date("2026-11-14T12:00:00.000Z"),
    }),
  );
}

function orderCreated(orderId = randomUUID()): DomainEvent {
  return {
    eventId: randomUUID(),
    type: "order.created",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: { orderId, batchId: randomUUID() },
  };
}

function ingredientsReserved(orderId: string): DomainEvent {
  return {
    eventId: randomUUID(),
    type: "ingredients.reserved",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: {
      orderId,
      reserved: [{ ingredient: "meat", quantity: 1 }],
      stock: [{ ingredient: "meat", stockAfter: 4, stockVersion: 1 }],
    },
  };
}

const sqs = (...events: (DomainEvent | string)[]): SQSEvent =>
  ({
    Records: events.map((e, i) => ({
      messageId: `m${i}`,
      body: typeof e === "string" ? e : JSON.stringify(e),
    })),
  }) as unknown as SQSEvent;

const published = () => publish.mock.calls.flatMap(([events]) => events);

describe("consumidor de kitchen: order.created", () => {
  it("order.created: asigna receta y publica recipe_assigned e ingredients.requested", async () => {
    const orderId = randomUUID();
    const event = orderCreated(orderId);

    const res = await consumer()(sqs(event));

    expect(res.batchItemFailures).toEqual([]);
    const { rows } = await db.query(
      "SELECT recipe_id FROM kitchen.assignments WHERE order_id = $1",
      [orderId],
    );
    expect(rows).toEqual([{ recipe_id: "R2" }]);
    expect(published().map((e) => [e.type, e.payload])).toEqual([
      ["order.recipe_assigned", { orderId, recipeId: "R2" }],
      [
        "ingredients.requested",
        {
          orderId,
          recipeId: "R2",
          ingredients: [
            { ingredient: "cheese", quantity: 1 },
            { ingredient: "ketchup", quantity: 1 },
            { ingredient: "lettuce", quantity: 1 },
            { ingredient: "meat", quantity: 1 },
            { ingredient: "onion", quantity: 1 },
            { ingredient: "tomato", quantity: 1 },
          ],
        },
      ],
    ]);
  });

  it("una reentrega del mismo order.created no asigna otra receta ni publica de nuevo", async () => {
    const event = orderCreated();

    await consumer()(sqs(event));
    const res = await consumer()(sqs(event));

    expect(res.batchItemFailures).toEqual([]);
    const { rows } = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM kitchen.assignments",
    );
    expect(rows[0]?.n).toBe(1);
    expect(published()).toHaveLength(2);
  });
});

describe("consumidor de kitchen: ingredients.reserved y fallas", () => {
  it("ingredients.reserved: publica order.preparing y order.delivered", async () => {
    const orderId = randomUUID();
    await consumer()(sqs(orderCreated(orderId)));
    publish.mockClear();

    const res = await consumer()(sqs(ingredientsReserved(orderId)));

    expect(res.batchItemFailures).toEqual([]);
    expect(published().map((e) => [e.type, e.payload])).toEqual([
      ["order.preparing", { orderId }],
      ["order.delivered", { orderId }],
    ]);
  });

  it("reintenta un ingredients.reserved de una orden sin receta y no lo marca", async () => {
    const event = ingredientsReserved(randomUUID());

    const res = await consumer()(sqs(event));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(publish).not.toHaveBeenCalled();
    const { rows } = await db.query(
      "SELECT 1 FROM kitchen.processed_messages WHERE message_id = $1",
      [event.eventId],
    );
    expect(rows).toEqual([]);
  });

  it("solo reintenta el mensaje inválido del lote", async () => {
    const res = await consumer()(sqs("no es json", orderCreated()));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(published()).toHaveLength(2);
  });

  it("si SNS falla, deja la asignación confirmada, el evento en el outbox y reintenta", async () => {
    publish.mockRejectedValue(new Error("SNS caído"));

    const res = await consumer()(sqs(orderCreated()));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    const { rows } = await db.query<{ assignments: number; pending: number }>(
      `SELECT (SELECT count(*)::int FROM kitchen.assignments) AS assignments,
              (SELECT count(*)::int FROM kitchen.outbox WHERE published_at IS NULL) AS pending`,
    );
    expect(rows[0]).toEqual({ assignments: 1, pending: 2 });
  });
});
