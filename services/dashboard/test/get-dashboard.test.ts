import type { PGlite } from "@electric-sql/pglite";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import type { DashboardView } from "../src/domain/dashboard-view";
import { createGetDashboardHandler } from "../src/handlers/get-dashboard";
import { readSnapshot } from "../src/infra/view-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const event = { requestContext: { requestId: "req-1" } } as unknown as APIGatewayProxyEventV2;

describe("GET /dashboard", () => {
  it("sin pedidos devuelve el backfill de bodega (5 por ingrediente, versión 0) y todo en cero", async () => {
    const handle = createGetDashboardHandler({ readSnapshot: () => readSnapshot(asPool(db)) });

    const res = await handle(event);

    expect(res.statusCode).toBe(200);
    const view = JSON.parse(res.body ?? "") as DashboardView;
    expect(view.kpis).toEqual({
      inProgress: 0,
      delivered: 0,
      purchasesToday: 0,
      outOfStock: 0,
      avgDeliverySeconds: null,
    });
    expect(view.inventory).toHaveLength(10);
    expect(view.inventory.every((i) => i.quantity === 5 && i.stockVersion === 0)).toBe(true);
    expect(view.inventory.map((i) => i.ingredient)).toEqual(
      [...view.inventory.map((i) => i.ingredient)].sort(),
    );
    expect(view).toMatchObject({ activeOrders: [], recentOrders: [], recentPurchases: [] });
  });

  it("cuenta como compras de hoy solo las de hoy", async () => {
    await db.exec(
      `INSERT INTO dashboard.purchases (order_id, ingredient, quantity, purchased_at) VALUES
         (gen_random_uuid(), 'tomato', 2, now()),
         (gen_random_uuid(), 'lemon', 1, now() - interval '2 days')`,
    );
    const handle = createGetDashboardHandler({ readSnapshot: () => readSnapshot(asPool(db)) });

    const view = JSON.parse((await handle(event)).body ?? "") as DashboardView;

    expect(view.kpis.purchasesToday).toBe(1);
    expect(view.recentPurchases.map((p) => p.ingredient)).toEqual(["tomato", "lemon"]);
  });

  it("promedia el tiempo de pedido a entrega solo de las órdenes entregadas", async () => {
    await db.exec(
      `INSERT INTO dashboard.orders (order_id, batch_id, status, created_at, updated_at, delivered_at) VALUES
         (gen_random_uuid(), gen_random_uuid(), 'DELIVERED', now() - interval '60 seconds', now(), now() - interval '50 seconds'),
         (gen_random_uuid(), gen_random_uuid(), 'DELIVERED', now() - interval '60 seconds', now(), now() - interval '30 seconds'),
         (gen_random_uuid(), gen_random_uuid(), 'BUYING', now() - interval '60 seconds', now(), NULL)`,
    );
    const handle = createGetDashboardHandler({ readSnapshot: () => readSnapshot(asPool(db)) });

    const view = JSON.parse((await handle(event)).body ?? "") as DashboardView;

    expect(view.kpis.avgDeliverySeconds).toBe(20);
  });

  it("responde 500 sin exponer el error interno", async () => {
    const handle = createGetDashboardHandler({
      readSnapshot: () => Promise.reject(new Error("conexión rota")),
    });

    const res = await handle(event);

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("conexión rota");
    expect(JSON.parse(res.body ?? "")).toMatchObject({ error: { code: "INTERNAL_ERROR" } });
  });
});
