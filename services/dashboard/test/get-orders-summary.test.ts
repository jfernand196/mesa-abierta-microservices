import type { PGlite } from "@electric-sql/pglite";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { startOfBogotaDay, type OrdersSummary } from "../src/domain/orders-summary";
import { createGetOrdersSummaryHandler } from "../src/handlers/get-orders-summary";
import { readOrdersSummary } from "../src/infra/summary-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const NOW = new Date("2026-11-15T20:00:00.000Z");
const eventWith = (query?: Record<string, string>) =>
  ({
    requestContext: { requestId: "req-1" },
    queryStringParameters: query,
  }) as unknown as APIGatewayProxyEventV2;

const handle = () =>
  createGetOrdersSummaryHandler({
    now: () => NOW,
    readSummary: (range) => readOrdersSummary(asPool(db), range),
  });

describe("GET /dashboard/orders/summary", () => {
  it("sin rango resume hoy en Bogotá: estados, recetas y tiempo promedio de entrega", async () => {
    await db.exec(
      `INSERT INTO dashboard.orders (order_id, status, recipe_id, created_at, updated_at, delivered_at) VALUES
         (gen_random_uuid(), 'DELIVERED', 'salad', '2026-11-15T14:00:00Z', now(), '2026-11-15T14:00:30Z'),
         (gen_random_uuid(), 'DELIVERED', 'salad', '2026-11-15T15:00:00Z', now(), '2026-11-15T15:00:10Z'),
         (gen_random_uuid(), 'BUYING', 'burger', '2026-11-15T16:00:00Z', now(), NULL),
         (gen_random_uuid(), 'DELIVERED', 'salad', '2026-11-15T04:00:00Z', now(), '2026-11-15T04:01:00Z')`,
    );

    const res = await handle()(eventWith());

    expect(res.statusCode).toBe(200);
    const summary = JSON.parse(res.body ?? "") as OrdersSummary;
    // La de las 04:00 UTC es del 14 de noviembre en Bogotá (23:00): queda fuera.
    expect(summary).toEqual({
      from: "2026-11-15T05:00:00.000Z",
      to: NOW.toISOString(),
      total: 3,
      byStatus: { PENDING: 0, WAITING_INGREDIENTS: 0, BUYING: 1, PREPARING: 0, DELIVERED: 2 },
      byRecipe: [
        { recipeId: "salad", count: 2 },
        { recipeId: "burger", count: 1 },
      ],
      avgDeliverySeconds: 20,
    });
  });

  it("rechaza un rango invertido o de más de 31 días", async () => {
    const inverted = await handle()(
      eventWith({ from: "2026-11-15T00:00:00Z", to: "2026-11-14T00:00:00Z" }),
    );
    const tooLong = await handle()(
      eventWith({ from: "2026-09-01T00:00:00Z", to: "2026-11-01T00:00:00Z" }),
    );

    expect(inverted.statusCode).toBe(400);
    expect(JSON.parse(tooLong.body ?? "")).toMatchObject({
      error: { code: "VALIDATION_ERROR", details: { field: "to" } },
    });
  });

  it("la medianoche de Bogotá es las 05:00 UTC, también antes de las 05:00 UTC", () => {
    expect(startOfBogotaDay(new Date("2026-11-16T03:00:00Z")).toISOString()).toBe(
      "2026-11-15T05:00:00.000Z",
    );
  });
});
