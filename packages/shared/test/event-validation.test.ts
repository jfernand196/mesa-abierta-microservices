import { describe, expect, it } from "vitest";
import { InvalidEventError, parseEvent } from "../src/event-validation";

const orderId = "6f1c2a8e-0b1a-4c5d-9e2f-3a4b5c6d7e8f";

const missing = {
  eventId: "0b6c7d8e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
  type: "ingredients.missing",
  version: 1,
  occurredAt: "2026-11-13T15:04:05.000Z",
  correlationId: orderId,
  payload: {
    orderId,
    missing: [{ ingredient: "tomato", quantity: 1 }],
    stock: [{ ingredient: "tomato", stockAfter: 0, stockVersion: 9 }],
  },
};

const parse = (value: unknown) => () => parseEvent(JSON.stringify(value));

describe("parseEvent", () => {
  it("acepta un evento del contrato e ignora campos extra", () => {
    const event = parseEvent(JSON.stringify({ ...missing, extra: true }));
    expect(event.type).toBe("ingredients.missing");
  });

  it("acepta cada tipo con su payload", () => {
    const base = { ...missing, payload: { orderId } };
    expect(parse({ ...base, type: "order.delivered" })).not.toThrow();
    expect(
      parse({ ...base, type: "order.created", payload: { orderId, batchId: orderId } }),
    ).not.toThrow();
    expect(
      parse({
        ...base,
        type: "ingredients.requested",
        payload: { orderId, recipeId: "R1", ingredients: [{ ingredient: "rice", quantity: 2 }] },
      }),
    ).not.toThrow();
  });

  it.each([
    ["no es JSON", "{", "body"],
    ["tipo desconocido", JSON.stringify({ ...missing, type: "order.cancelled" }), "event.type"],
    ["versión distinta", JSON.stringify({ ...missing, version: 2 }), "event.version"],
    ["eventId no es uuid", JSON.stringify({ ...missing, eventId: "e1" }), "event.eventId"],
    [
      "ingrediente fuera de la lista",
      JSON.stringify({
        ...missing,
        payload: { ...missing.payload, missing: [{ ingredient: "avocado", quantity: 1 }] },
      }),
      "event.payload.missing[0].ingredient",
    ],
    [
      "stock negativo",
      JSON.stringify({
        ...missing,
        payload: {
          ...missing.payload,
          stock: [{ ingredient: "tomato", stockAfter: -1, stockVersion: 1 }],
        },
      }),
      "event.payload.stock[0].stockAfter",
    ],
    [
      "lista vacía",
      JSON.stringify({ ...missing, payload: { ...missing.payload, missing: [] } }),
      "event.payload.missing",
    ],
  ])("rechaza: %s", (_case, body, field) => {
    expect(() => parseEvent(body)).toThrow(InvalidEventError);
    expect(() => parseEvent(body)).toThrow(field);
  });
});
