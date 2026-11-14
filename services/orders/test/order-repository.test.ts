import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { transactWithOutbox, type PublishEvents } from "@alegra-free-lunch/shared/db";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { newBatch } from "../src/domain/batch";
import { insertOrders } from "../src/infra/order-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);

describe("insertOrders con outbox", () => {
  it("deja las órdenes en PENDING y sus order.created publicados en una transacción", async () => {
    const batch = newBatch(3, randomUUID, new Date());
    const publish = vi.fn<PublishEvents>().mockResolvedValue();

    const { published } = await transactWithOutbox(
      asPool(db),
      { schema: "orders", publish },
      async (uow) => {
        await insertOrders(uow.client, batch.batchId, batch.orderIds);
        batch.events.forEach(uow.emit);
      },
    );

    expect(published).toBe(true);
    expect(publish).toHaveBeenCalledExactlyOnceWith(batch.events);
    const orders = await db.query<{ id: string; status: string }>(
      "SELECT id, status FROM orders.orders WHERE batch_id = $1 ORDER BY id",
      [batch.batchId],
    );
    expect(orders.rows).toEqual(
      [...batch.orderIds].sort().map((id) => ({ id, status: "PENDING" })),
    );
    const outbox = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM orders.outbox
        WHERE published_at IS NOT NULL AND event->'payload'->>'batchId' = $1`,
      [batch.batchId],
    );
    expect(outbox.rows[0]?.n).toBe(3);
  });
});
