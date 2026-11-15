import { randomUUID } from "node:crypto";
import type { DomainEvent, Ingredient, IngredientQuantity } from "@alegra-free-lunch/shared";
import type { PublishEvents } from "@alegra-free-lunch/shared/db";
import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { createMarketConsumer } from "../src/handlers/consume-events";
import type { ChangeVisibility } from "../src/infra/message-visibility";
import { isProcessed, recordAttempt } from "../src/infra/purchase-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);

let publish: ReturnType<typeof vi.fn<PublishEvents>>;
let changeVisibility: ReturnType<typeof vi.fn<ChangeVisibility>>;
let buy: ReturnType<typeof vi.fn<(ingredient: Ingredient) => Promise<number>>>;
beforeEach(async () => {
  await db.exec("TRUNCATE market.purchases, market.outbox, market.processed_messages");
  publish = vi.fn<PublishEvents>().mockResolvedValue();
  changeVisibility = vi.fn<ChangeVisibility>().mockResolvedValue();
  buy = vi.fn<(ingredient: Ingredient) => Promise<number>>().mockResolvedValue(0);
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

/** Plaza simulada: cada ingrediente responde en orden lo indicado y después 0. */
function plaza(script: Partial<Record<Ingredient, number[]>>) {
  buy.mockImplementation((ingredient) => Promise.resolve(script[ingredient]?.shift() ?? 0));
}

function consumer() {
  return createMarketConsumer(
    { service: "market", pool: () => Promise.resolve(asPool(db)), publish },
    {
      buy,
      recordAttempt,
      isProcessed,
      changeVisibility,
      sleep: () => Promise.resolve(),
      random: () => 0,
      newId: randomUUID,
      now: () => new Date("2026-11-14T12:00:00.000Z"),
    },
  );
}

function missing(orderId: string, items: IngredientQuantity[]): DomainEvent {
  return {
    eventId: randomUUID(),
    type: "ingredients.missing",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: {
      orderId,
      missing: items,
      stock: items.map((i) => ({ ingredient: i.ingredient, stockAfter: 0, stockVersion: 3 })),
    },
  };
}

const sqs = (receiveCount: number, ...events: (DomainEvent | string)[]): SQSEvent =>
  ({
    Records: events.map((e, i) => ({
      messageId: `m${i}`,
      receiptHandle: `rh${i}`,
      eventSourceARN: "arn:aws:sqs:us-east-1:123456789012:market",
      attributes: { ApproximateReceiveCount: String(receiveCount) },
      body: typeof e === "string" ? e : JSON.stringify(e),
    })),
  }) as unknown as SQSEvent;

const published = () => publish.mock.calls.flatMap(([events]) => events);

async function attempts() {
  const { rows } = await db.query<{ ingredient: string; quantity_sold: number; attempt: number }>(
    "SELECT ingredient, quantity_sold, attempt FROM market.purchases ORDER BY ingredient, attempt",
  );
  return rows.map((r) => [r.ingredient, r.attempt, r.quantity_sold]);
}

describe("consumidor de market: compras", () => {
  it("compra todo, registra los intentos y publica ingredients.purchased", async () => {
    const orderId = randomUUID();
    plaza({ tomato: [0, 2], onion: [4] });

    const res = await consumer()(
      sqs(
        1,
        missing(orderId, [
          { ingredient: "tomato", quantity: 2 },
          { ingredient: "onion", quantity: 1 },
        ]),
      ),
    );

    expect(res.batchItemFailures).toEqual([]);
    expect(await attempts()).toEqual([
      ["onion", 1, 4],
      ["tomato", 1, 0],
      ["tomato", 2, 2],
    ]);
    expect(published().map((e) => [e.type, e.payload])).toEqual([
      [
        "ingredients.purchased",
        {
          orderId,
          purchased: [
            { ingredient: "tomato", quantity: 2 },
            { ingredient: "onion", quantity: 4 },
          ],
        },
      ],
    ]);
    expect(changeVisibility).not.toHaveBeenCalled();
  });

  it("con compra parcial publica solo lo conseguido y marca el mensaje", async () => {
    const event = missing(randomUUID(), [
      { ingredient: "rice", quantity: 2 },
      { ingredient: "meat", quantity: 1 },
    ]);
    plaza({ rice: [1] });

    const res = await consumer()(sqs(1, event));

    expect(res.batchItemFailures).toEqual([]);
    expect(published()[0]?.payload).toMatchObject({
      purchased: [{ ingredient: "rice", quantity: 1 }],
    });
    // meat: 3 ceros; rice: 1 y luego dos ceros.
    expect(await attempts()).toHaveLength(6);
    const { rows } = await db.query("SELECT 1 FROM market.processed_messages");
    expect(rows).toHaveLength(1);
  });

  it("una reentrega ya procesada no vuelve a comprar", async () => {
    const event = missing(randomUUID(), [{ ingredient: "lemon", quantity: 1 }]);
    plaza({ lemon: [2] });
    await consumer()(sqs(1, event));
    buy.mockClear();
    publish.mockClear();

    const res = await consumer()(sqs(2, event));

    expect(res.batchItemFailures).toEqual([]);
    expect(buy).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });
});

describe("consumidor de market: sin compras y fallas", () => {
  it("sin compras registra los intentos, no publica ni marca y adelanta el reintento", async () => {
    const event = missing(randomUUID(), [{ ingredient: "cheese", quantity: 1 }]);

    const res = await consumer()(sqs(2, event));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(await attempts()).toEqual([
      ["cheese", 1, 0],
      ["cheese", 2, 0],
      ["cheese", 3, 0],
    ]);
    expect(publish).not.toHaveBeenCalled();
    // Recepción 2 → 10 s.
    expect(changeVisibility).toHaveBeenCalledWith(
      expect.objectContaining({ receiptHandle: "rh0" }),
      10,
    );
    const { rows } = await db.query("SELECT 1 FROM market.processed_messages");
    expect(rows).toEqual([]);
  });

  it("si SNS falla tras comprar, deja el evento en el outbox y no toca la visibilidad", async () => {
    publish.mockRejectedValue(new Error("SNS caído"));
    plaza({ potato: [3] });

    const res = await consumer()(
      sqs(1, missing(randomUUID(), [{ ingredient: "potato", quantity: 2 }])),
    );

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(changeVisibility).not.toHaveBeenCalled();
    const { rows } = await db.query<{ pending: number }>(
      "SELECT count(*)::int AS pending FROM market.outbox WHERE published_at IS NULL",
    );
    expect(rows[0]?.pending).toBe(1);
  });

  it("solo reintenta el mensaje inválido del lote", async () => {
    plaza({ ketchup: [1] });

    const res = await consumer()(
      sqs(1, "no es json", missing(randomUUID(), [{ ingredient: "ketchup", quantity: 1 }])),
    );

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(published()).toHaveLength(1);
  });
});
