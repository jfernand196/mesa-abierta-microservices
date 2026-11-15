import { randomUUID } from "node:crypto";
import type { DomainEvent, IngredientQuantity } from "@alegra-free-lunch/shared";
import { createSqsConsumer } from "@alegra-free-lunch/shared/aws";
import type { PublishEvents } from "@alegra-free-lunch/shared/db";
import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { createWarehouseEventHandler } from "../src/handlers/consume-events";
import { lockStock, moveStock } from "../src/infra/inventory-repository";
import { findRequest, markRequest, saveRequest } from "../src/infra/request-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);

let publish: ReturnType<typeof vi.fn<PublishEvents>>;
beforeEach(async () => {
  await db.exec(`
    TRUNCATE warehouse.reservation_requests, warehouse.outbox, warehouse.processed_messages;
    DELETE FROM warehouse.movements WHERE type <> 'INITIAL';
    UPDATE warehouse.inventory SET quantity = 5, version = 0;
  `);
  publish = vi.fn<PublishEvents>().mockResolvedValue();
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

function consumer() {
  return createSqsConsumer(
    { service: "warehouse", pool: () => Promise.resolve(asPool(db)), publish },
    createWarehouseEventHandler({
      lockStock,
      moveStock,
      saveRequest,
      findRequest,
      markRequest,
      newId: randomUUID,
      now: () => new Date("2026-11-14T12:00:00.000Z"),
    }),
  );
}

function envelope(type: DomainEvent["type"], payload: { orderId: string }): DomainEvent {
  return {
    eventId: randomUUID(),
    type,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: payload.orderId,
    payload,
  } as DomainEvent;
}

const requested = (orderId: string, ingredients: IngredientQuantity[]) =>
  envelope("ingredients.requested", { orderId, recipeId: "R1", ingredients } as never);
const purchased = (orderId: string, items: IngredientQuantity[]) =>
  envelope("ingredients.purchased", { orderId, purchased: items } as never);

const sqs = (...events: (DomainEvent | string)[]): SQSEvent =>
  ({
    Records: events.map((e, i) => ({
      messageId: `m${i}`,
      body: typeof e === "string" ? e : JSON.stringify(e),
    })),
  }) as unknown as SQSEvent;

const published = () => publish.mock.calls.flatMap(([events]) => events);

async function stockOf(ingredient: string) {
  const { rows } = await db.query<{ quantity: number; version: number }>(
    "SELECT quantity, version FROM warehouse.inventory WHERE ingredient = $1",
    [ingredient],
  );
  return rows[0];
}

/** R1, ensalada de pollo (PLANNING §2). */
const salad: IngredientQuantity[] = [
  { ingredient: "chicken", quantity: 1 },
  { ingredient: "lettuce", quantity: 2 },
  { ingredient: "tomato", quantity: 1 },
  { ingredient: "lemon", quantity: 1 },
];

describe("consumidor de warehouse: reserva", () => {
  it("con stock, descuenta todo, registra consumos y publica ingredients.reserved", async () => {
    const orderId = randomUUID();

    const res = await consumer()(sqs(requested(orderId, salad)));

    expect(res.batchItemFailures).toEqual([]);
    expect(await stockOf("lettuce")).toEqual({ quantity: 3, version: 1 });
    expect(published()[0]).toMatchObject({
      type: "ingredients.reserved",
      payload: {
        orderId,
        reserved: [
          { ingredient: "chicken", quantity: 1 },
          { ingredient: "lemon", quantity: 1 },
          { ingredient: "lettuce", quantity: 2 },
          { ingredient: "tomato", quantity: 1 },
        ],
        stock: [
          { ingredient: "chicken", stockAfter: 4, stockVersion: 1 },
          { ingredient: "lemon", stockAfter: 4, stockVersion: 1 },
          { ingredient: "lettuce", stockAfter: 3, stockVersion: 1 },
          { ingredient: "tomato", stockAfter: 4, stockVersion: 1 },
        ],
      },
    });
    const { rows } = await db.query(
      `SELECT 1 FROM warehouse.movements WHERE type = 'CONSUMPTION' AND order_id = $1`,
      [orderId],
    );
    expect(rows).toHaveLength(4);
  });

  it("sin stock suficiente no descuenta nada y publica ingredients.missing con lo que falta", async () => {
    await consumer()(
      sqs(
        requested(randomUUID(), [
          { ingredient: "rice", quantity: 7 },
          { ingredient: "onion", quantity: 1 },
        ]),
      ),
    );

    expect(await stockOf("onion")).toEqual({ quantity: 5, version: 0 });
    expect(published()[0]).toMatchObject({
      type: "ingredients.missing",
      payload: {
        missing: [{ ingredient: "rice", quantity: 2 }],
        stock: [
          { ingredient: "onion", stockAfter: 5, stockVersion: 0 },
          { ingredient: "rice", stockAfter: 5, stockVersion: 0 },
        ],
      },
    });
  });
});

describe("consumidor de warehouse: stock nunca negativo", () => {
  it("muchas órdenes seguidas nunca dejan el inventario negativo", async () => {
    const orders = Array.from({ length: 8 }, () => requested(randomUUID(), salad));

    const res = await consumer()(sqs(...orders));

    expect(res.batchItemFailures).toEqual([]);
    const types = published().map((e) => e.type);
    // lettuce ×2 por plato con 5 iniciales: alcanza para 2 platos.
    expect(types.filter((t) => t === "ingredients.reserved")).toHaveLength(2);
    expect(types.filter((t) => t === "ingredients.missing")).toHaveLength(6);
    const { rows } = await db.query<{ min: number }>(
      "SELECT min(quantity)::int AS min FROM warehouse.inventory",
    );
    expect(rows[0]?.min).toBe(1);
  });

  it("una reentrega del mismo ingredients.requested no descuenta dos veces", async () => {
    const message = requested(randomUUID(), salad);

    await consumer()(sqs(message));
    await consumer()(sqs(message));

    expect(await stockOf("lettuce")).toEqual({ quantity: 3, version: 1 });
    expect(published()).toHaveLength(1);
  });

  it("el consumo nunca deja stock negativo aunque el plan esté desactualizado", async () => {
    await expect(
      db.transaction((tx) =>
        moveStock(tx as never, "CONSUMPTION", randomUUID(), [{ ingredient: "rice", quantity: 6 }]),
      ),
    ).rejects.toThrow(/stock insuficiente/);
    expect(await stockOf("rice")).toEqual({ quantity: 5, version: 0 });
  });
});

describe("consumidor de warehouse: compras", () => {
  it("suma la compra, reintenta la reserva y publica reserved con el stock posterior", async () => {
    const orderId = randomUUID();
    await consumer()(sqs(requested(orderId, [{ ingredient: "rice", quantity: 7 }])));
    publish.mockClear();

    const res = await consumer()(sqs(purchased(orderId, [{ ingredient: "rice", quantity: 3 }])));

    expect(res.batchItemFailures).toEqual([]);
    // 5 + 3 comprados − 7 consumidos; versión 1 por la compra y 2 por el consumo.
    expect(await stockOf("rice")).toEqual({ quantity: 1, version: 2 });
    expect(published()[0]).toMatchObject({
      type: "ingredients.reserved",
      payload: { orderId, stock: [{ ingredient: "rice", stockAfter: 1, stockVersion: 2 }] },
    });
  });

  it("si la compra no alcanza, guarda lo comprado y publica un nuevo ingredients.missing", async () => {
    const orderId = randomUUID();
    await consumer()(sqs(requested(orderId, [{ ingredient: "rice", quantity: 9 }])));
    publish.mockClear();

    await consumer()(sqs(purchased(orderId, [{ ingredient: "rice", quantity: 1 }])));

    expect(await stockOf("rice")).toEqual({ quantity: 6, version: 1 });
    expect(published()[0]).toMatchObject({
      type: "ingredients.missing",
      payload: { missing: [{ ingredient: "rice", quantity: 3 }] },
    });
  });

  it("una compra para una orden ya reservada solo suma al inventario", async () => {
    const orderId = randomUUID();
    await consumer()(sqs(requested(orderId, salad)));
    publish.mockClear();

    await consumer()(sqs(purchased(orderId, [{ ingredient: "tomato", quantity: 2 }])));

    expect(await stockOf("tomato")).toEqual({ quantity: 6, version: 2 });
    expect(publish).not.toHaveBeenCalled();
  });
});

describe("consumidor de warehouse: fallas", () => {
  it("solo reintenta el mensaje inválido del lote", async () => {
    const res = await consumer()(sqs("no es json", requested(randomUUID(), salad)));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(published()).toHaveLength(1);
  });

  it("si SNS falla, deja la reserva confirmada, el evento en el outbox y reintenta", async () => {
    publish.mockRejectedValue(new Error("SNS caído"));

    const res = await consumer()(sqs(requested(randomUUID(), salad)));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(await stockOf("lettuce")).toEqual({ quantity: 3, version: 1 });
    const { rows } = await db.query<{ pending: number }>(
      "SELECT count(*)::int AS pending FROM warehouse.outbox WHERE published_at IS NULL",
    );
    expect(rows[0]?.pending).toBe(1);
  });
});
