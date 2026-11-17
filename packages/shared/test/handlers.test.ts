import { randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import type { SQSEvent } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createServiceSweepHandler,
  createSqsConsumer,
  createSweepHandler,
  withSweep,
  type EventHandler,
  type ServiceRuntime,
} from "../src/aws/handlers";
import type { PublishEvents } from "../src/db/outbox";
import type { DomainEvent } from "../src/events";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "./pglite";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(async () => {
  await db.exec("TRUNCATE orders.outbox, orders.processed_messages");
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

function event(type: "order.preparing" | "order.delivered" = "order.preparing"): DomainEvent {
  const orderId = randomUUID();
  return {
    eventId: randomUUID(),
    type,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: orderId,
    payload: { orderId },
  };
}

const sqs = (...bodies: string[]): SQSEvent =>
  ({
    Records: bodies.map((body, i) => ({ messageId: `m${i}`, body })),
  }) as unknown as SQSEvent;

function runtime(publish?: PublishEvents): ServiceRuntime {
  return {
    service: "orders",
    pool: () => Promise.resolve(asPool(db)),
    ...(publish ? { publish } : {}),
  };
}

/** Handler que emite un order.delivered por cada evento recibido. */
const deliver: EventHandler = (_received, uow) => {
  uow.emit(event("order.delivered"));
  return Promise.resolve();
};

/** Inserta eventos pendientes con más de 30 s, listos para el barrido. */
async function seed(count: number) {
  for (let i = 0; i < count; i++) {
    const e = event();
    await db.query(
      `INSERT INTO orders.outbox (event_id, event, created_at)
       VALUES ($1, $2::jsonb, now() - interval '1 minute')`,
      [e.eventId, JSON.stringify(e)],
    );
  }
}

const pending = async () =>
  (
    await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM orders.outbox WHERE published_at IS NULL",
    )
  ).rows[0]?.n;

describe("createSqsConsumer", () => {
  it("procesa cada mensaje con el evento validado y publica lo emitido", async () => {
    const publish = vi.fn<PublishEvents>().mockResolvedValue();
    const handle = vi.fn(deliver);
    const received = event();

    const res = await createSqsConsumer(runtime(publish), handle)(sqs(JSON.stringify(received)));

    expect(res).toEqual({ batchItemFailures: [] });
    expect(handle).toHaveBeenCalledWith(received, expect.anything());
    expect(publish).toHaveBeenCalledOnce();
    expect(await pending()).toBe(0);
  });

  it("solo reporta los mensajes que fallan: inválido o con error del handler", async () => {
    const good = event();
    const bad = event();
    const handle = vi.fn<EventHandler>((received) =>
      received.eventId === bad.eventId ? Promise.reject(new Error("boom")) : Promise.resolve(),
    );

    const res = await createSqsConsumer(
      runtime(),
      handle,
    )(sqs(JSON.stringify(good), "no es json", JSON.stringify(bad)));

    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m1" }, { itemIdentifier: "m2" }]);
    expect(handle).toHaveBeenCalledTimes(2);
  });

  it("si la publicación falla, reporta el mensaje; el reintento no repite el trabajo y el barrido publica el evento", async () => {
    const received = JSON.stringify(event());
    const handle = vi.fn(deliver);
    const failing = vi.fn<PublishEvents>().mockRejectedValue(new Error("SNS no disponible"));

    const first = await createSqsConsumer(runtime(failing), handle)(sqs(received));
    expect(first.batchItemFailures).toEqual([{ itemIdentifier: "m0" }]);
    expect(await pending()).toBe(1);

    // SQS reintenta tras el visibility timeout (> 30 s): el evento ya tiene esa antigüedad.
    await db.exec("UPDATE orders.outbox SET created_at = now() - interval '1 minute'");
    const working = vi.fn<PublishEvents>().mockResolvedValue();
    const retry = await createSqsConsumer(runtime(working), handle)(sqs(received));

    expect(retry).toEqual({ batchItemFailures: [] });
    expect(handle).toHaveBeenCalledOnce();
    expect(working).toHaveBeenCalledOnce();
    expect(await pending()).toBe(0);
  });

  it("si el barrido de paso falla, igual procesa el lote", async () => {
    await seed(1);
    const handle = vi.fn<EventHandler>().mockResolvedValue();
    const failing = vi.fn<PublishEvents>().mockRejectedValue(new Error("SNS no disponible"));

    const res = await createSqsConsumer(runtime(failing), handle)(sqs(JSON.stringify(event())));

    expect(failing).toHaveBeenCalledOnce();
    expect(res).toEqual({ batchItemFailures: [] });
    expect(handle).toHaveBeenCalledOnce();
  });
});

describe("withSweep", () => {
  it("barre antes del handler y lo corre aunque el barrido falle", async () => {
    await seed(1);
    const failing = vi.fn<PublishEvents>().mockRejectedValue(new Error("SNS no disponible"));
    const handler = vi.fn((input: number) => Promise.resolve(input * 2));

    await expect(withSweep(runtime(failing), handler)(21)).resolves.toBe(42);
    expect(failing).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith(21);
  });
});

describe("createSweepHandler", () => {
  it("barre en rondas hasta vaciar los pendientes", async () => {
    await seed(120);
    const publish = vi.fn<PublishEvents>().mockResolvedValue();

    await expect(createSweepHandler({ ...runtime(), publish })()).resolves.toEqual({
      published: 120,
    });
    expect(publish.mock.calls.map(([events]) => events.length)).toEqual([50, 50, 20]);
    expect(await pending()).toBe(0);
  });

  it("deja que el error se propague para que se vea en las métricas", async () => {
    await seed(1);
    const publish = vi.fn<PublishEvents>().mockRejectedValue(new Error("SNS no disponible"));
    await expect(createSweepHandler({ ...runtime(), publish })()).rejects.toThrow(
      "SNS no disponible",
    );
  });
});

describe("createServiceSweepHandler", () => {
  it("barre el outbox del servicio con su publicador", async () => {
    await seed(3);
    const publish = vi.fn<PublishEvents>().mockResolvedValue();
    await expect(createServiceSweepHandler({ ...runtime(), publish })()).resolves.toEqual({
      published: 3,
    });
  });

  it("falla al invocarse si el servicio no tiene topic", async () => {
    await expect(createServiceSweepHandler(runtime())()).rejects.toThrow(
      "Falta EVENTS_TOPIC_ARN: orders no puede publicar",
    );
  });
});
