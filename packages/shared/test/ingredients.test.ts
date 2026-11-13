import { describe, expect, it } from "vitest";
import { INGREDIENTS, isIngredient } from "../src/ingredients";

describe("isIngredient", () => {
  it("acepta los 10 ingredientes oficiales", () => {
    expect(INGREDIENTS).toHaveLength(10);
    expect(INGREDIENTS.every(isIngredient)).toBe(true);
  });

  it.each(["Tomato", "avocado", "", 1, null, undefined])("rechaza %j", (value) => {
    expect(isIngredient(value)).toBe(false);
  });
});
