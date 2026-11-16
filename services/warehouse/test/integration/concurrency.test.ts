import { randomUUID } from "node:crypto";
import type { DomainEvent, IngredientQuantity } from "@alegra-free-lunch/shared";
import { createSqsConsumer } from "@alegra-free-lunch/shared/aws";
import type { PublishEvents } from "@alegra-free-lunch/shared/db";
import type { SQSEvent } from "aws-lambda";
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedPool, TEST_DATABASE_URL } from "../../../../packages/shared/test/postgres";
import { createWarehouseEventHandler } from "../../src/handlers/consume-events";
import { lockStock, moveStock } from "../../src/infra/inventory-repository";
import { findRequest, markRequest, saveRequest } from "../../src/infra/request-repository";

let pool: pg.Pool;
let publish: ReturnType<typeof vi.fn<PublishEvents>>;

/**
 * Pool que espera 200 ms después de leer el stock: abre la ventana de carrera entre esa lectura
 * y el descuento, así las dos transacciones se solapan siempre y no por suerte.
 */
const racyPool = () =>
  ({
    connect: async () => {
      const client = await pool.connect();
      const query = client.query.bind(client) as (sql: string, params?: unknown[]) => unknown;
      return {
        query: async (sql: string, params?: unknown[]) => {
          const result = await query(sql, params);
          if (/SELECT ingredient, quantity, version\s+FROM warehouse\.inventory/.test(sql)) {
            await new Promise((r) => setTimeout(r, 200));
          }
          return result;
        },
        release: client.release.bind(client),
      };
    },
    query: pool.query.bind(pool),
  }) as unknown as pg.Pool;

// Un consumidor por invocación de Lambda: cada uno toma su propia conexión del pool.
const consumer = () =>
  createSqsConsumer(
    { service: "warehouse", pool: () => Promise.resolve(racyPool()), publish },
    createWarehouseEventHandler({
      lockStock,
      moveStock,
      saveRequest,
      findRequest,
      markRequest,
      newId: randomUUID,
      now: () => new Date(),
    }),
  );

const requested = (orderId: string, ingredients: IngredientQuantity[]): DomainEvent => ({
  eventId: randomUUID(),
  type: "ingredients.requested",
  version: 1,
  occurredAt: new Date().toISOString(),
  correlationId: orderId,
  payload: { orderId, recipeId: "R1", ingredients },
});

const sqs = (event: DomainEvent): SQSEvent =>
  ({ Records: [{ messageId: randomUUID(), body: JSON.stringify(event) }] }) as SQSEvent;

async function tomato() {
  const { rows } = await pool.query<{ quantity: number }>(
    `SELECT quantity FROM warehouse.inventory WHERE ingredient = 'tomato'`,
  );
  return rows[0]?.quantity;
}

// Solo corre con `npm run test:integration` (contenedor de PostgreSQL) o en la CI.
describe.skipIf(!TEST_DATABASE_URL)("warehouse contra PostgreSQL real: concurrencia", () => {
  beforeAll(async () => {
    pool = await migratedPool(TEST_DATABASE_URL ?? "");
  }, 60_000);
  afterAll(() => pool.end());

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE warehouse.reservation_requests, warehouse.outbox, warehouse.processed_messages;
      DELETE FROM warehouse.movements WHERE type <> 'INITIAL';
      UPDATE warehouse.inventory SET quantity = 5, version = 0;
    `);
    publish = vi.fn<PublishEvents>().mockResolvedValue();
    vi.spyOn(process.stdout, "write").mockReturnValue(true);
  });

  it("dos reservas simultáneas del mismo ingrediente no dejan stock negativo", async () => {
    await pool.query(`UPDATE warehouse.inventory SET quantity = 3 WHERE ingredient = 'tomato'`);
    const dish = [{ ingredient: "tomato" as const, quantity: 2 }];

    const results = await Promise.all([
      consumer()(sqs(requested(randomUUID(), dish))),
      consumer()(sqs(requested(randomUUID(), dish))),
    ]);

    expect(results.flatMap((r) => r.batchItemFailures)).toEqual([]);
    expect(await tomato()).toBe(1);
    const { rows } = await pool.query<{ status: string }>(
      `SELECT status FROM warehouse.reservation_requests ORDER BY status`,
    );
    expect(rows.map((r) => r.status)).toEqual(["RESERVED", "WAITING"]);
    const types = publish.mock.calls.flatMap(([events]) => events.map((e) => e.type)).sort();
    expect(types).toEqual(["ingredients.missing", "ingredients.reserved"]);
  });

  it("el mismo mensaje entregado dos veces a la vez se procesa una sola vez", async () => {
    const event = requested(randomUUID(), [{ ingredient: "tomato", quantity: 2 }]);

    await Promise.all([consumer()(sqs(event)), consumer()(sqs(event))]);

    expect(await tomato()).toBe(3);
    const { rows } = await pool.query(
      `SELECT 1 FROM warehouse.movements WHERE type = 'CONSUMPTION'`,
    );
    expect(rows).toHaveLength(1);
    expect(publish.mock.calls.flatMap(([events]) => events)).toHaveLength(1);
  });
});
