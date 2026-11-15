import type { PGlite } from "@electric-sql/pglite";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import { createListInventoryHandler } from "../src/handlers/list-inventory";
import { listInventory, type InventoryItem } from "../src/infra/inventory-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const event = { requestContext: { requestId: "req-1" } } as unknown as APIGatewayProxyEventV2;

describe("GET /inventory", () => {
  it("devuelve la siembra: 5 por cada uno de los 10 ingredientes, con versión 0", async () => {
    const handle = createListInventoryHandler({ listInventory: () => listInventory(asPool(db)) });

    const res = await handle(event);

    expect(res.statusCode).toBe(200);
    const { inventory } = JSON.parse(res.body ?? "") as { inventory: InventoryItem[] };
    expect(inventory.map((i) => i.ingredient)).toEqual([
      "cheese",
      "chicken",
      "ketchup",
      "lemon",
      "lettuce",
      "meat",
      "onion",
      "potato",
      "rice",
      "tomato",
    ]);
    expect(inventory.every((i) => i.quantity === 5 && i.version === 0)).toBe(true);
  });

  it("responde 500 sin exponer el error interno", async () => {
    const handle = createListInventoryHandler({
      listInventory: () => Promise.reject(new Error("conexión rota")),
    });

    const res = await handle(event);

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("conexión rota");
    expect(JSON.parse(res.body ?? "")).toMatchObject({ error: { code: "INTERNAL_ERROR" } });
  });
});
