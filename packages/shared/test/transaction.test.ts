import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { withTransaction } from "../src/db/transaction";

function fakePool(failOn?: string) {
  const statements: string[] = [];
  const client = {
    query: vi.fn((sql: string) => {
      statements.push(sql);
      return sql === failOn ? Promise.reject(new Error(`${sql} falló`)) : Promise.resolve({});
    }),
    release: vi.fn(),
  };
  const pool = { connect: () => Promise.resolve(client) } as unknown as pg.Pool;
  return { pool, client, statements };
}

describe("withTransaction", () => {
  it("hace COMMIT y devuelve el resultado", async () => {
    const { pool, client, statements } = fakePool();
    const result = await withTransaction(pool, async (tx) => {
      await tx.query("UPDATE x");
      return 42;
    });
    expect(result).toBe(42);
    expect(statements).toEqual(["BEGIN", "UPDATE x", "COMMIT"]);
    expect(client.release).toHaveBeenCalledWith(undefined);
  });

  it("hace ROLLBACK y relanza el error original", async () => {
    const { pool, client, statements } = fakePool();
    await expect(
      withTransaction(pool, () => Promise.reject(new Error("sin stock"))),
    ).rejects.toThrow("sin stock");
    expect(statements).toEqual(["BEGIN", "ROLLBACK"]);
    expect(client.release).toHaveBeenCalledWith(undefined);
  });

  it("descarta la conexión si el ROLLBACK falla, pero relanza el error original", async () => {
    const { pool, client } = fakePool("ROLLBACK");
    await expect(
      withTransaction(pool, () => Promise.reject(new Error("sin stock"))),
    ).rejects.toThrow("sin stock");
    expect(client.release).toHaveBeenCalledWith(
      expect.objectContaining({ message: "ROLLBACK falló" }),
    );
  });

  it("hace ROLLBACK si falla el COMMIT", async () => {
    const { pool, statements } = fakePool("COMMIT");
    await expect(withTransaction(pool, () => Promise.resolve(1))).rejects.toThrow("COMMIT falló");
    expect(statements).toEqual(["BEGIN", "COMMIT", "ROLLBACK"]);
  });
});
