import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { processOnce } from "../src/db/idempotency";

/** Pool falso que simula la clave primaria de processed_messages entre transacciones. */
function fakePool() {
  const committed = new Set<string>();
  const statements: string[] = [];
  let pending: string | undefined;
  const client = {
    query: vi.fn((sql: string, params?: string[]) => {
      statements.push(sql.replace(/\s+/g, " ").trim());
      if (sql.includes("processed_messages")) {
        const id = params?.[0] ?? "";
        if (committed.has(id)) return Promise.resolve({ rowCount: 0 });
        pending = id;
        return Promise.resolve({ rowCount: 1 });
      }
      if (sql === "COMMIT" && pending) committed.add(pending);
      if (sql === "BEGIN" || sql === "ROLLBACK" || sql === "COMMIT") pending = undefined;
      return Promise.resolve({ rowCount: 0 });
    }),
    release: vi.fn(),
  };
  const pool = { connect: () => Promise.resolve(client) } as unknown as pg.Pool;
  return { pool, statements };
}

const key = { schema: "kitchen", messageId: "evt-1" };

describe("processOnce", () => {
  it("marca el mensaje y ejecuta fn en la misma transacción", async () => {
    const { pool, statements } = fakePool();
    const fn = vi.fn().mockResolvedValue("ok");

    await expect(processOnce(pool, key, fn)).resolves.toEqual({ duplicate: false, result: "ok" });
    expect(statements).toEqual([
      "BEGIN",
      'INSERT INTO "kitchen".processed_messages (message_id) VALUES ($1) ON CONFLICT DO NOTHING',
      "COMMIT",
    ]);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("no ejecuta fn si el mensaje ya se procesó", async () => {
    const { pool } = fakePool();
    await processOnce(pool, key, () => Promise.resolve(1));
    const fn = vi.fn();

    await expect(processOnce(pool, key, fn)).resolves.toEqual({ duplicate: true });
    expect(fn).not.toHaveBeenCalled();
  });

  it("si fn falla, revierte la marca y el reintento vuelve a procesar", async () => {
    const { pool } = fakePool();
    await expect(
      processOnce(pool, key, () => Promise.reject(new Error("db caída"))),
    ).rejects.toThrow("db caída");

    await expect(processOnce(pool, key, () => Promise.resolve("ok"))).resolves.toEqual({
      duplicate: false,
      result: "ok",
    });
  });

  it("escapa el nombre del schema", async () => {
    const { pool, statements } = fakePool();
    await processOnce(pool, { schema: 'x"; DROP', messageId: "e" }, () => Promise.resolve(1));
    expect(statements[1]).toContain('"x""; DROP".processed_messages');
  });
});
