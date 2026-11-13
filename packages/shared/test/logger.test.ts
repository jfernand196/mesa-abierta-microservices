import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger";

function capture() {
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({ service: "orders" }, (line) => {
    lines.push(JSON.parse(line) as Record<string, unknown>);
  });
  return { log, lines };
}

describe("createLogger", () => {
  it("escribe una línea JSON con nivel, hora, mensaje y campos base", () => {
    const { log, lines } = capture();
    log.info("order created", { orderId: "o1" });
    expect(lines).toEqual([
      {
        level: "info",
        time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/) as unknown,
        msg: "order created",
        service: "orders",
        orderId: "o1",
      },
    ]);
  });

  it("child agrega sus campos sin cambiar el logger padre", () => {
    const { log, lines } = capture();
    log.child({ correlationId: "o1" }).warn("retry");
    log.warn("plain");
    expect(lines[0]).toMatchObject({ level: "warn", service: "orders", correlationId: "o1" });
    expect(lines[1]).not.toHaveProperty("correlationId");
  });

  it("ningún campo sobrescribe level, time ni msg", () => {
    const lines: Record<string, unknown>[] = [];
    const log = createLogger({ level: "debug", time: "ayer" }, (line) => {
      lines.push(JSON.parse(line) as Record<string, unknown>);
    });
    log.child({ msg: "del hijo" }).error("real", { level: "info", msg: "de fields" });
    expect(lines[0]).toMatchObject({ level: "error", msg: "real" });
    expect(lines[0]?.time).not.toBe("ayer");
  });

  it("serializa los Error con nombre, mensaje y stack", () => {
    const { log, lines } = capture();
    log.error("failed", { error: new TypeError("boom") });
    expect(lines[0]?.error).toMatchObject({ name: "TypeError", message: "boom" });
    expect(lines[0]?.error).toHaveProperty("stack");
  });
});
