import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sweepOutbox, type PublishEvents } from "../src/db/outbox";
import type { DomainEvent } from "../src/events";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "./pglite";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(async () => {
  await db.exec("TRUNCATE orders.outbox");
});

/** Inserta un evento en el outbox con la antigüedad y el estado dados. */
async function seed(ageSeconds: number, published = false): Promise<DomainEvent> {
  const orderId = randomUUID();
  const event: DomainEvent = {
    eventId: randomUUID(),
    type: "order.created",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: { orderId, batchId: randomUUID() },
  };
  await db.query(
    `INSERT INTO orders.outbox (event_id, event, created_at, published_at)
     VALUES ($1, $2::jsonb, now() - $3::int * interval '1 second',
             CASE WHEN $4 THEN now() END)`,
    [event.eventId, JSON.stringify(event), ageSeconds, published],
  );
  return event;
}

const pending = async () =>
  (
    await db.query<{ id: string }>(
      "SELECT event_id AS id FROM orders.outbox WHERE published_at IS NULL ORDER BY created_at",
    )
  ).rows.map((row) => row.id);

describe("sweepOutbox", () => {
  it("publica los pendientes con más de 30 s, del más viejo al más nuevo, y los marca", async () => {
    const newer = await seed(60);
    const older = await seed(120);
    const fresh = await seed(5);
    await seed(300, true);
    const publish = vi.fn<PublishEvents>().mockResolvedValue();

    await expect(sweepOutbox(asPool(db), { schema: "orders", publish })).resolves.toBe(2);

    expect(publish).toHaveBeenCalledExactlyOnceWith([older, newer]);
    expect(await pending()).toEqual([fresh.eventId]);
  });

  it("respeta el límite", async () => {
    await seed(90);
    await seed(80);
    await seed(70);
    const publish = vi.fn<PublishEvents>().mockResolvedValue();

    await expect(
      sweepOutbox(asPool(db), { schema: "orders", publish }, { limit: 2 }),
    ).resolves.toBe(2);
    expect(await pending()).toHaveLength(1);
  });

  it("sin pendientes no publica", async () => {
    await seed(5);
    const publish = vi.fn<PublishEvents>();
    await expect(sweepOutbox(asPool(db), { schema: "orders", publish })).resolves.toBe(0);
    expect(publish).not.toHaveBeenCalled();
  });

  it("si la publicación falla, lanza y deja las filas pendientes", async () => {
    const event = await seed(60);
    const publish = vi.fn<PublishEvents>().mockRejectedValue(new Error("SNS no disponible"));

    await expect(sweepOutbox(asPool(db), { schema: "orders", publish })).rejects.toThrow(
      "SNS no disponible",
    );
    expect(await pending()).toEqual([event.eventId]);
  });
});
