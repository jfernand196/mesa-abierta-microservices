import type { PGlite } from "@electric-sql/pglite";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "../../../packages/shared/test/pglite";
import type { Recipe } from "../src/domain/recipe";
import { createListRecipesHandler } from "../src/handlers/list-recipes";
import { listRecipes } from "../src/infra/recipe-repository";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(() => {
  vi.spyOn(process.stdout, "write").mockReturnValue(true);
});

const event = { requestContext: { requestId: "req-1" } } as unknown as APIGatewayProxyEventV2;

describe("GET /recipes", () => {
  it("devuelve las seis recetas de PLANNING §2 con sus ingredientes", async () => {
    const handle = createListRecipesHandler({ listRecipes: () => listRecipes(asPool(db)) });

    const res = await handle(event);

    expect(res.statusCode).toBe(200);
    const { recipes } = JSON.parse(res.body ?? "") as { recipes: Recipe[] };
    expect(recipes.map((r) => r.id)).toEqual(["R1", "R2", "R3", "R4", "R5", "R6"]);
    expect(recipes[0]).toEqual({
      id: "R1",
      name: "Ensalada de pollo",
      ingredients: [
        { ingredient: "chicken", quantity: 1 },
        { ingredient: "lemon", quantity: 1 },
        { ingredient: "lettuce", quantity: 2 },
        { ingredient: "tomato", quantity: 1 },
      ],
    });
    const units = recipes.map((r) => r.ingredients.reduce((sum, i) => sum + i.quantity, 0));
    expect(units).toEqual([5, 6, 5, 5, 6, 4]);
  });

  it("responde 500 sin exponer el error interno", async () => {
    const handle = createListRecipesHandler({
      listRecipes: () => Promise.reject(new Error("conexión rota")),
    });

    const res = await handle(event);

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain("conexión rota");
    expect(JSON.parse(res.body ?? "")).toMatchObject({ error: { code: "INTERNAL_ERROR" } });
  });
});
