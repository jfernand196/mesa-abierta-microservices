import { describe, expect, it } from "vitest";
import { preparedAndDeliveredEvents, recipeAssignedEvents } from "../src/domain/kitchen-events";
import { pickRecipe, type Recipe } from "../src/domain/recipe";

const recipes: Recipe[] = [
  { id: "R1", name: "Uno", ingredients: [{ ingredient: "tomato", quantity: 1 }] },
  { id: "R2", name: "Dos", ingredients: [{ ingredient: "rice", quantity: 2 }] },
  { id: "R3", name: "Tres", ingredients: [{ ingredient: "meat", quantity: 1 }] },
];

const ORDER_ID = "00000000-0000-4000-8000-000000000001";
const now = new Date("2026-11-14T12:00:00.000Z");
function context() {
  let n = 0;
  return { newId: () => `e${++n}`, now };
}

describe("pickRecipe", () => {
  it("reparte [0, 1) en partes iguales entre las recetas", () => {
    expect(pickRecipe(recipes, () => 0).id).toBe("R1");
    expect(pickRecipe(recipes, () => 0.34).id).toBe("R2");
    expect(pickRecipe(recipes, () => 0.67).id).toBe("R3");
    expect(pickRecipe(recipes, () => 0.9999999).id).toBe("R3");
  });

  it("no se sale del catálogo aunque random devuelva 1", () => {
    expect(pickRecipe(recipes, () => 1).id).toBe("R3");
  });

  it("falla con el catálogo vacío", () => {
    expect(() => pickRecipe([], () => 0)).toThrow(/vacío/);
  });
});

describe("eventos de cocina", () => {
  it("al asignar receta emite order.recipe_assigned e ingredients.requested con las cantidades", () => {
    const [assigned, requested] = recipeAssignedEvents(ORDER_ID, recipes[1] as Recipe, context());

    expect(assigned).toEqual({
      eventId: "e1",
      type: "order.recipe_assigned",
      version: 1,
      occurredAt: now.toISOString(),
      correlationId: ORDER_ID,
      payload: { orderId: ORDER_ID, recipeId: "R2" },
    });
    expect(requested).toMatchObject({
      eventId: "e2",
      type: "ingredients.requested",
      correlationId: ORDER_ID,
      payload: {
        orderId: ORDER_ID,
        recipeId: "R2",
        ingredients: [{ ingredient: "rice", quantity: 2 }],
      },
    });
  });

  it("al tener los ingredientes emite order.preparing y luego order.delivered", () => {
    const events = preparedAndDeliveredEvents(ORDER_ID, context());

    expect(events.map((e) => [e.type, e.payload])).toEqual([
      ["order.preparing", { orderId: ORDER_ID }],
      ["order.delivered", { orderId: ORDER_ID }],
    ]);
    expect(new Set(events.map((e) => e.eventId)).size).toBe(2);
  });
});
