import { parseEvent } from "@alegra-free-lunch/shared";
import { describe, expect, it } from "vitest";
import { MAX_BATCH_QUANTITY, newBatch, parseBatchQuantity } from "../src/domain/batch";

describe("parseBatchQuantity", () => {
  it.each([
    ['{"quantity":1}', 1],
    ['{"quantity":500}', 500],
    ['{"quantity":3,"extra":true}', 3],
  ])("acepta %s", (body, expected) => {
    expect(parseBatchQuantity(body)).toBe(expected);
  });

  it.each([
    undefined,
    "",
    "no es json",
    "null",
    "[3]",
    "{}",
    '{"quantity":0}',
    '{"quantity":501}',
    '{"quantity":-1}',
    '{"quantity":1.5}',
    '{"quantity":"3"}',
  ])("rechaza %j", (body) => {
    expect(parseBatchQuantity(body)).toBeNull();
  });

  it("el máximo es 500", () => {
    expect(MAX_BATCH_QUANTITY).toBe(500);
  });
});

describe("newBatch", () => {
  const ids = () => {
    let n = 0;
    return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  };
  const now = new Date("2026-11-13T15:04:05.000Z");

  it("crea un order.created por orden, con el orderId como correlationId", () => {
    const batch = newBatch(3, ids(), now);

    expect(batch.orderIds).toHaveLength(3);
    expect(batch.events).toHaveLength(3);
    batch.events.forEach((event, i) => {
      expect(event).toMatchObject({
        type: "order.created",
        version: 1,
        occurredAt: "2026-11-13T15:04:05.000Z",
        correlationId: batch.orderIds[i],
        payload: { orderId: batch.orderIds[i], batchId: batch.batchId },
      });
    });
  });

  it("usa ids distintos para el lote, las órdenes y los eventos", () => {
    const batch = newBatch(2, ids(), now);
    const all = [batch.batchId, ...batch.orderIds, ...batch.events.map((e) => e.eventId)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("los eventos cumplen el contrato que validan los consumidores", () => {
    for (const event of newBatch(2, ids(), now).events) {
      expect(() => parseEvent(JSON.stringify(event))).not.toThrow();
    }
  });
});
