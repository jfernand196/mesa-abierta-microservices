import { describe, expect, it } from "vitest";
import { errorResponse, jsonResponse } from "../src/http";

describe("jsonResponse", () => {
  it("serializa el cuerpo con content-type JSON", () => {
    expect(jsonResponse(200, { ok: true })).toEqual({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: '{"ok":true}',
    });
  });
});

describe("errorResponse", () => {
  it.each([
    ["VALIDATION_ERROR", 400],
    ["NOT_FOUND", 404],
    ["INTERNAL_ERROR", 500],
  ] as const)("%s responde %i", (code, status) => {
    expect(errorResponse(code, "x").statusCode).toBe(status);
  });

  it("usa el formato { error: { code, message, details } }", () => {
    const res = errorResponse("VALIDATION_ERROR", "limit inválido", { field: "limit" });
    expect(JSON.parse(res.body ?? "")).toEqual({
      error: { code: "VALIDATION_ERROR", message: "limit inválido", details: { field: "limit" } },
    });
  });

  it("omite details cuando no hay", () => {
    const res = errorResponse("INTERNAL_ERROR", "falló");
    expect(JSON.parse(res.body ?? "")).toEqual({
      error: { code: "INTERNAL_ERROR", message: "falló" },
    });
  });
});
