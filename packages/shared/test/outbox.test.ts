import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { processOnce } from "../src/db/idempotency";
import { transactWithOutbox, type PublishEvents } from "../src/db/outbox";
import type { DomainEvent } from "../src/events";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "./pglite";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(async () => {
  await db.exec("TRUNCATE orders.outbox, orders.processed_messages, orders.orders");
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

function orderCreated(): DomainEvent {
  const orderId = randomUUID();
  return {
    eventId: randomUUID(),
    type: "order.created",
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: { orderId, batchId: randomUUID() },
  };
}

async function outboxRows() {
  const { rows } = await db.query<{ event_id: string; published: boolean }>(
    "SELECT event_id, published_at IS NOT NULL AS published FROM orders.outbox ORDER BY created_at",
  );
  return rows;
}

/** publish falso que además verifica que corre fuera de la transacción (después del COMMIT). */
function fakePublish(fail = false) {
  return vi.fn<PublishEvents>(async () => {
    const { rows } = await db.query<{ xid: unknown }>(
      "SELECT pg_current_xact_id_if_assigned() AS xid",
    );
    expect(rows[0]?.xid).toBeNull();
    if (fail) throw new Error("SNS no disponible");
  });
}

const insertOrder = "INSERT INTO orders.orders (batch_id) VALUES (gen_random_uuid())";
const orderCount = async () =>
  (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM orders.orders")).rows[0]?.n;

describe("transactWithOutbox", () => {
  it("inserta los eventos con el trabajo, publica tras el COMMIT y los marca", async () => {
    const publish = fakePublish();
    const events = [orderCreated(), orderCreated()];

    const res = await transactWithOutbox(asPool(db), { schema: "orders", publish }, async (uow) => {
      await uow.client.query(insertOrder);
      events.forEach(uow.emit);
      return "ok";
    });

    expect(res).toEqual({ result: "ok", published: true });
    expect(publish).toHaveBeenCalledExactlyOnceWith(events);
    expect(await outboxRows()).toEqual(
      events.map((event) => ({ event_id: event.eventId, published: true })),
    );
  });

  it("si el trabajo falla, no queda ni el trabajo ni el evento, y no publica", async () => {
    const publish = fakePublish();
    await expect(
      transactWithOutbox(asPool(db), { schema: "orders", publish }, async (uow) => {
        await uow.client.query(insertOrder);
        uow.emit(orderCreated());
        throw new Error("sin stock");
      }),
    ).rejects.toThrow("sin stock");

    expect(publish).not.toHaveBeenCalled();
    expect(await orderCount()).toBe(0);
    expect(await outboxRows()).toEqual([]);
  });

  it("si la publicación falla, conserva el trabajo y deja el evento pendiente", async () => {
    const event = orderCreated();
    const res = await transactWithOutbox(
      asPool(db),
      { schema: "orders", publish: fakePublish(true) },
      async (uow) => {
        await uow.client.query(insertOrder);
        uow.emit(event);
      },
    );

    expect(res.published).toBe(false);
    expect(await orderCount()).toBe(1);
    expect(await outboxRows()).toEqual([{ event_id: event.eventId, published: false }]);
  });

  it("sin eventos no publica", async () => {
    const publish = fakePublish();
    const res = await transactWithOutbox(asPool(db), { schema: "orders", publish }, () =>
      Promise.resolve(1),
    );
    expect(res).toEqual({ result: 1, published: true });
    expect(publish).not.toHaveBeenCalled();
  });

  it("emitir sin publish falla y revierte el trabajo", async () => {
    await expect(
      transactWithOutbox(asPool(db), { schema: "orders" }, async (uow) => {
        await uow.client.query(insertOrder);
        uow.emit(orderCreated());
      }),
    ).rejects.toThrow("no publica eventos");
    expect(await orderCount()).toBe(0);
  });
});

describe("processOnce con outbox", () => {
  it("publica lo emitido la primera vez y nada en el duplicado", async () => {
    const publish = fakePublish();
    const key = { schema: "orders" as const, eventId: "evt-1", publish };
    const event = orderCreated();

    await expect(
      processOnce(asPool(db), key, (uow) => Promise.resolve(uow.emit(event))),
    ).resolves.toMatchObject({ duplicate: false, published: true });
    await expect(
      processOnce(asPool(db), key, (uow) => Promise.resolve(uow.emit(orderCreated()))),
    ).resolves.toEqual({ duplicate: true });

    expect(publish).toHaveBeenCalledOnce();
    expect(await outboxRows()).toEqual([{ event_id: event.eventId, published: true }]);
  });

  it("si la publicación falla, el reintento sale como duplicado sin repetir el trabajo", async () => {
    const key = { schema: "orders", eventId: "evt-1" } as const;
    const work = vi.fn((uow: { emit(e: DomainEvent): void }) => {
      uow.emit(orderCreated());
      return Promise.resolve();
    });

    await expect(
      processOnce(asPool(db), { ...key, publish: fakePublish(true) }, work),
    ).resolves.toMatchObject({ duplicate: false, published: false });
    await expect(
      processOnce(asPool(db), { ...key, publish: fakePublish() }, work),
    ).resolves.toEqual({ duplicate: true });

    expect(work).toHaveBeenCalledOnce();
    expect(await outboxRows()).toEqual([expect.objectContaining({ published: false })]);
  });
});
