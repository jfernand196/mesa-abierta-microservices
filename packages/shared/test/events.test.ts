import { describe, expect, expectTypeOf, it } from "vitest";
import { EVENT_TYPES, type DomainEvent, type EventType } from "../src/events";
import type { Ingredient } from "../src/ingredients";

describe("EVENT_TYPES", () => {
  it("lista cada tipo del contrato una sola vez", () => {
    expectTypeOf<(typeof EVENT_TYPES)[number]>().toEqualTypeOf<EventType>();
    expect(new Set(EVENT_TYPES).size).toBe(EVENT_TYPES.length);
  });
});

describe("DomainEvent", () => {
  it("estrecha el payload según el type", () => {
    const event = {
      eventId: "e1",
      type: "ingredients.missing",
      version: 1,
      occurredAt: "2026-11-13T15:04:05.000Z",
      correlationId: "o1",
      payload: {
        orderId: "o1",
        missing: [{ ingredient: "tomato", quantity: 1 }],
        stock: [{ ingredient: "tomato", stockAfter: 0, stockVersion: 9 }],
      },
    } as DomainEvent;

    expect(event.type).toBe("ingredients.missing");
    if (event.type === "ingredients.missing") {
      expectTypeOf(event.payload.stock).items.toHaveProperty("stockVersion");
      expectTypeOf(event.payload.missing)
        .items.toHaveProperty("ingredient")
        .toEqualTypeOf<Ingredient>();
    }
  });
});
