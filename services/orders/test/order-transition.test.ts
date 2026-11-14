import { randomUUID } from "node:crypto";
import type { DomainEvent } from "@alegra-free-lunch/shared";
import { describe, expect, it } from "vitest";
import { orderTransition } from "../src/domain/order-transition";

const orderId = randomUUID();
const base = {
  eventId: randomUUID(),
  version: 1,
  occurredAt: "2026-11-14T12:00:00.000Z",
  correlationId: orderId,
} as const;

describe("orderTransition", () => {
  it("order.recipe_assigned deja la orden esperando ingredientes con su receta", () => {
    const event = {
      ...base,
      type: "order.recipe_assigned",
      payload: { orderId, recipeId: "R2" },
    } as DomainEvent;
    expect(orderTransition(event)).toEqual({
      orderId,
      status: "WAITING_INGREDIENTS",
      recipeId: "R2",
    });
  });

  it("ingredients.missing pasa a BUYING", () => {
    const event = {
      ...base,
      type: "ingredients.missing",
      payload: { orderId, missing: [{ ingredient: "tomato", quantity: 1 }], stock: [] },
    } as DomainEvent;
    expect(orderTransition(event)).toEqual({ orderId, status: "BUYING" });
  });

  it("order.preparing pasa a PREPARING", () => {
    const event = { ...base, type: "order.preparing", payload: { orderId } } as DomainEvent;
    expect(orderTransition(event)).toEqual({ orderId, status: "PREPARING" });
  });

  it("order.delivered pasa a DELIVERED con la hora del evento", () => {
    const event = { ...base, type: "order.delivered", payload: { orderId } } as DomainEvent;
    expect(orderTransition(event)).toEqual({
      orderId,
      status: "DELIVERED",
      deliveredAt: "2026-11-14T12:00:00.000Z",
    });
  });

  it("ignora los eventos que no son de orders", () => {
    const event = {
      ...base,
      type: "order.created",
      payload: { orderId, batchId: randomUUID() },
    } as DomainEvent;
    expect(orderTransition(event)).toBeNull();
  });
});
