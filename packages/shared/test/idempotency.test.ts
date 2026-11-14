import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { processOnce } from "../src/db/idempotency";
import { asPool, MIGRATED_DB_TIMEOUT, migratedDb } from "./pglite";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
}, MIGRATED_DB_TIMEOUT);
beforeEach(async () => {
  await db.exec("TRUNCATE orders.processed_messages");
});

const key = { schema: "orders", eventId: "evt-1" } as const;
const processedCount = async () =>
  (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM orders.processed_messages"))
    .rows[0]?.n;

describe("processOnce", () => {
  it("marca el mensaje y ejecuta fn", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    await expect(processOnce(asPool(db), key, fn)).resolves.toEqual({
      duplicate: false,
      result: "ok",
      published: true,
    });
    expect(fn).toHaveBeenCalledOnce();
    expect(await processedCount()).toBe(1);
  });

  it("no ejecuta fn si el mensaje ya se procesó", async () => {
    await processOnce(asPool(db), key, () => Promise.resolve(1));
    const fn = vi.fn();
    await expect(processOnce(asPool(db), key, fn)).resolves.toEqual({ duplicate: true });
    expect(fn).not.toHaveBeenCalled();
  });

  it("si fn falla, revierte la marca y el reintento vuelve a procesar", async () => {
    await expect(
      processOnce(asPool(db), key, () => Promise.reject(new Error("db caída"))),
    ).rejects.toThrow("db caída");
    expect(await processedCount()).toBe(0);

    await expect(processOnce(asPool(db), key, () => Promise.resolve("ok"))).resolves.toEqual({
      duplicate: false,
      result: "ok",
      published: true,
    });
  });
});
