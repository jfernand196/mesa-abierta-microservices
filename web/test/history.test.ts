import type { Order, Purchase } from "@alegra-free-lunch/shared/api";
import { describe, expect, it } from "vitest";
import { formatWhen } from "../src/labels";
import { ordersSummary, purchasesSummary } from "../src/lib/summary";

const order = (deliveredSeconds: number | null): Order => ({
  id: "o",
  batchId: "b",
  status: deliveredSeconds === null ? "BUYING" : "DELIVERED",
  recipeId: null,
  createdAt: "2026-11-17T15:00:00.000Z",
  updatedAt: "2026-11-17T15:00:00.000Z",
  deliveredAt:
    deliveredSeconds === null
      ? null
      : new Date(Date.parse("2026-11-17T15:00:00.000Z") + deliveredSeconds * 1000).toISOString(),
});

const purchase = (quantitySold: number): Purchase => ({
  id: 1,
  orderId: "o",
  ingredient: "tomato",
  requested: 2,
  quantitySold,
  attempt: 1,
  createdAt: "2026-11-17T15:00:00.000Z",
});

describe("resumen de los historiales", () => {
  it("pedidos: cuenta, entregados y tiempo promedio de los entregados", () => {
    expect(ordersSummary([order(10), order(30), order(null)])).toBe(
      "3 pedidos · 2 entregados · tiempo promedio 20 s",
    );
  });

  it("pedidos: sin entregados no inventa un promedio, y respeta el singular", () => {
    expect(ordersSummary([order(null)])).toBe("1 pedido · 0 entregados");
  });

  it("compras: intentos, exitosos, sin venta y unidades compradas", () => {
    expect(purchasesSummary([purchase(2), purchase(0), purchase(3)])).toBe(
      "3 intentos · 2 exitosos · 1 sin venta · 5 unidades compradas",
    );
  });
});

describe("fecha en pantalla", () => {
  const now = Date.parse("2026-11-17T20:30:00.000Z");

  it("de hoy, solo la hora sin segundos", () => {
    expect(formatWhen("2026-11-17T20:56:45.000Z", now)).toMatch(/^3:56\s?p\.\s?m\.$/);
  });

  it("de otro día, la fecha completa; el día se mide en Bogotá, no en UTC", () => {
    expect(formatWhen("2026-11-16T20:56:45.000Z", now)).toContain("16/11/26");
    // 02:00 UTC del 18 sigue siendo el 17 en Bogotá (21:00).
    expect(formatWhen("2026-11-18T02:00:00.000Z", now)).toMatch(/9:00\s?p\.\s?m\.$/);
  });
});
