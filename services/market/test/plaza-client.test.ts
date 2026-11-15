import { describe, expect, it, vi } from "vitest";
import { PlazaError } from "../src/domain/purchase";
import { queueUrlFromArn } from "../src/infra/message-visibility";
import { createPlazaClient, PLAZA_URL } from "../src/infra/plaza-client";

const respond = (status: number, body: unknown) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

async function errorOf(promise: Promise<unknown>): Promise<PlazaError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PlazaError) return error;
  }
  throw new Error("Se esperaba un PlazaError");
}

describe("cliente de la plaza", () => {
  it("devuelve quantitySold de un 200 y llama con el ingrediente", async () => {
    const fetchFn = respond(200, { quantitySold: 3 });

    expect(await createPlazaClient(fetchFn)("tomato")).toBe(3);
    expect(fetchFn).toHaveBeenCalledWith(`${PLAZA_URL}?ingredient=tomato`, expect.anything());
  });

  it("acepta 0 como resultado válido de negocio", async () => {
    expect(await createPlazaClient(respond(200, { quantitySold: 0 }))("lemon")).toBe(0);
  });

  it("una respuesta inválida es reintentable", async () => {
    const error = await errorOf(createPlazaClient(respond(200, { quantitySold: -1 }))("lemon"));
    expect(error.retryable).toBe(true);
  });

  it("429 y 5xx son reintentables; otro 4xx no", async () => {
    expect((await errorOf(createPlazaClient(respond(429, {}))("rice"))).retryable).toBe(true);
    expect((await errorOf(createPlazaClient(respond(503, {}))("rice"))).retryable).toBe(true);
    expect((await errorOf(createPlazaClient(respond(400, {}))("rice"))).retryable).toBe(false);
  });

  it("un timeout o error de red es reintentable", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new DOMException("t", "TimeoutError"));
    expect((await errorOf(createPlazaClient(fetchFn)("rice"))).retryable).toBe(true);
  });
});

describe("queueUrlFromArn", () => {
  it("arma la URL de la cola desde el ARN del registro", () => {
    expect(queueUrlFromArn("arn:aws:sqs:us-east-1:123456789012:market-queue")).toBe(
      "https://sqs.us-east-1.amazonaws.com/123456789012/market-queue",
    );
    expect(() => queueUrlFromArn("no-es-un-arn")).toThrow(/inválido/);
  });
});
