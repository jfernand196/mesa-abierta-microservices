import { describe, expect, it } from "vitest";
import { isBatchQuantity } from "../src/api";
import { isRecord, isUuid } from "../src/guards";

describe("guards", () => {
  it("isBatchQuantity acepta enteros de 1 a 500 y rechaza el resto", () => {
    expect([1, 250, 500].every(isBatchQuantity)).toBe(true);
    expect([0, 501, 1.5, "5", null, Number.NaN].some(isBatchQuantity)).toBe(false);
  });

  it("isRecord descarta null y arreglos", () => {
    expect(isRecord({})).toBe(true);
    expect([null, [], "x", 1].some(isRecord)).toBe(false);
  });

  it("isUuid valida el formato", () => {
    expect(isUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(isUuid("123e4567")).toBe(false);
  });
});
