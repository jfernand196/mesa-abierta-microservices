import { describe, expect, it } from "vitest";
import { hello } from "../src/index";

describe("hello", () => {
  it("saluda por nombre", () => {
    expect(hello("Alegra")).toBe("Hola, Alegra");
  });

  it("no recorta ni transforma el nombre", () => {
    expect(hello(" ana ")).toBe("Hola,  ana ");
  });
});
