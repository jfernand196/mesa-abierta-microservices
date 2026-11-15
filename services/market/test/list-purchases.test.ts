import type { PGlite } from "@electric-sql/pglite";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import type { Purchase } from "../src/domain/purchase-list";
import { createListPurchasesHandler } from "../src/handlers/list-purchases";
import { listPurchases, recordAttempt } from "../src/infra/purchase-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const ORDER_ID = "00000000-0000-4000-8000-000000000001";
const request = (limit?: string) =>
  ({
    requestContext: { requestId: "req-1" },
    queryStringParameters: limit === undefined ? undefined : { limit },
  }) as unknown as APIGatewayProxyEventV2;

describe("GET /purchases", () => {
  it("lista los intentos más recientes primero, con limit", async () => {
    const pool = asPool(db);
    await recordAttempt(pool, ORDER_ID, {
      ingredient: "tomato",
      requested: 2,
      quantitySold: 0,
      attempt: 1,
    });
    await recordAttempt(pool, ORDER_ID, {
      ingredient: "tomato",
      requested: 2,
      quantitySold: 3,
      attempt: 2,
    });
    const handle = createListPurchasesHandler({ listPurchases: (n) => listPurchases(pool, n) });

    const res = await handle(request("1"));

    expect(res.statusCode).toBe(200);
    const { purchases } = JSON.parse(res.body ?? "") as { purchases: Purchase[] };
    expect(purchases).toEqual([
      {
        id: expect.any(Number) as number,
        orderId: ORDER_ID,
        ingredient: "tomato",
        requested: 2,
        quantitySold: 3,
        attempt: 2,
        createdAt: expect.any(String) as string,
      },
    ]);
  });

  it("responde 400 con un limit inválido", async () => {
    const handle = createListPurchasesHandler({ listPurchases: () => Promise.resolve([]) });

    const res = await handle(request("500"));

    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body ?? "")).toMatchObject({
      error: { code: "VALIDATION_ERROR", details: { field: "limit" } },
    });
  });

  it("responde 500 sin exponer el error interno", async () => {
    const handle = createListPurchasesHandler({
      listPurchases: () => Promise.reject(new Error("conexión rota")),
    });

    const res = await handle(request());

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("conexión rota");
  });
});
