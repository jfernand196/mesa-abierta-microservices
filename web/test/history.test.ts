import type { Order, Purchase } from "@alegra-free-lunch/shared/api";
import { describe, expect, it } from "vitest";
import { formatWhen } from "../src/labels";
import { countLabel } from "../src/lib/table";
import {
  avgDeliveryLabel,
  ordersSummary,
  ordersTruncationNote,
  purchasesSummary,
  totalOrders,
} from "../src/lib/summary";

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

describe("aviso de pedidos recortados", () => {
  it("avisa cuando hay más pedidos que los cargados", () => {
    expect(ordersTruncationNote(100, 250)).toBe("Mostrando los últimos 100 de 250 pedidos");
  });

  it("no avisa si ya se ven todos o el total aún no llega", () => {
    expect(ordersTruncationNote(40, 40)).toBeUndefined();
    expect(ordersTruncationNote(100, undefined)).toBeUndefined();
  });

  it("el total de pedidos suma todos los estados", () => {
    const byStatus = { PENDING: 1, WAITING_INGREDIENTS: 2, BUYING: 3, PREPARING: 4, DELIVERED: 5 };
    expect(totalOrders(byStatus)).toBe(15);
  });
});

describe("textos de conteo y KPI", () => {
  const noun = ["intento", "intentos"] as const;

  it("avisa que son los últimos 100 solo cuando se alcanza el límite", () => {
    expect(countLabel({ shown: 100, loaded: 100, limit: 100, noun })).toBe(
      "Mostrando los últimos 100 intentos",
    );
    expect(countLabel({ shown: 12, loaded: 100, limit: 100, noun })).toBe(
      "12 de los últimos 100 intentos",
    );
  });

  it("con pocas filas cuenta con singular y plural, sin hablar de límite", () => {
    expect(countLabel({ shown: 1, loaded: 1, limit: 100, noun })).toBe("1 intento");
    expect(countLabel({ shown: 6, loaded: 6, noun: ["receta", "recetas"] })).toBe("6 recetas");
  });

  it("el KPI de entregados dice el promedio, o que aún no hay entregas", () => {
    expect(avgDeliveryLabel(15)).toBe("en 15 s promedio");
    expect(avgDeliveryLabel(null)).toBe("sin entregas aún");
  });
});
