import type { DomainEvent } from "@alegra-free-lunch/shared";
import { describe, expect, it } from "vitest";
import { buildDashboardView, type DashboardSnapshot } from "../src/domain/dashboard-view";
import { projectEvent } from "../src/domain/projection";

const ORDER_ID = "00000000-0000-4000-8000-000000000001";
const BATCH_ID = "00000000-0000-4000-8000-000000000002";
const AT = "2026-11-15T12:00:00.000Z";

function event(type: DomainEvent["type"], payload: object): DomainEvent {
  return {
    eventId: "e1",
    type,
    version: 1,
    occurredAt: AT,
    correlationId: ORDER_ID,
    payload: { orderId: ORDER_ID, ...payload },
  } as DomainEvent;
}

const stock = [{ ingredient: "tomato", stockAfter: 0, stockVersion: 3 }];

describe("projectEvent", () => {
  it("order.created crea la orden en PENDING con su lote", () => {
    expect(projectEvent(event("order.created", { batchId: BATCH_ID }))).toEqual({
      order: { orderId: ORDER_ID, status: "PENDING", occurredAt: AT, batchId: BATCH_ID },
    });
  });

  it("order.recipe_assigned deja la orden esperando ingredientes, con la receta", () => {
    expect(projectEvent(event("order.recipe_assigned", { recipeId: "R2" }))?.order).toMatchObject({
      status: "WAITING_INGREDIENTS",
      recipeId: "R2",
    });
  });

  it("ingredients.missing pasa a BUYING y trae el stock", () => {
    const missing = event("ingredients.missing", {
      missing: [{ ingredient: "tomato", quantity: 1 }],
      stock,
    });
    expect(projectEvent(missing)).toEqual({
      order: { orderId: ORDER_ID, status: "BUYING", occurredAt: AT },
      stock,
    });
  });

  it("ingredients.reserved solo cambia el stock", () => {
    const reserved = event("ingredients.reserved", {
      reserved: [{ ingredient: "tomato", quantity: 1 }],
      stock,
    });
    expect(projectEvent(reserved)).toEqual({ stock });
  });

  it("ingredients.purchased registra una compra por ingrediente", () => {
    const purchased = event("ingredients.purchased", {
      purchased: [
        { ingredient: "tomato", quantity: 2 },
        { ingredient: "lemon", quantity: 1 },
      ],
    });
    expect(projectEvent(purchased)).toEqual({
      purchases: [
        { orderId: ORDER_ID, ingredient: "tomato", quantity: 2, purchasedAt: AT },
        { orderId: ORDER_ID, ingredient: "lemon", quantity: 1, purchasedAt: AT },
      ],
    });
  });

  it("order.delivered pasa a DELIVERED con la hora del evento", () => {
    expect(projectEvent(event("order.delivered", {}))?.order).toEqual({
      orderId: ORDER_ID,
      status: "DELIVERED",
      occurredAt: AT,
      deliveredAt: AT,
    });
  });

  it("ignora ingredients.requested", () => {
    const requested = event("ingredients.requested", { recipeId: "R2", ingredients: [] });
    expect(projectEvent(requested)).toBeNull();
  });
});

describe("buildDashboardView", () => {
  const snapshot: DashboardSnapshot = {
    ordersByStatus: { PENDING: 2, BUYING: 1, DELIVERED: 4 },
    purchasesToday: 3,
    avgDeliverySeconds: 15,
    inventory: [
      { ingredient: "lemon", quantity: 0, stockVersion: 2, updatedAt: AT },
      { ingredient: "tomato", quantity: 5, stockVersion: 0, updatedAt: AT },
    ],
    activeOrders: [],
    recentOrders: [],
    recentPurchases: [],
  };

  it("calcula los KPIs: sin entregar, entregados, compras de hoy, agotados y tiempo promedio", () => {
    expect(buildDashboardView(snapshot).kpis).toEqual({
      inProgress: 3,
      delivered: 4,
      purchasesToday: 3,
      outOfStock: 1,
      avgDeliverySeconds: 15,
    });
  });

  it("devuelve los 5 estados en el orden del kanban, con 0 los que no tienen órdenes", () => {
    const { ordersByStatus } = buildDashboardView(snapshot);
    expect(Object.entries(ordersByStatus)).toEqual([
      ["PENDING", 2],
      ["WAITING_INGREDIENTS", 0],
      ["BUYING", 1],
      ["PREPARING", 0],
      ["DELIVERED", 4],
    ]);
  });
});
