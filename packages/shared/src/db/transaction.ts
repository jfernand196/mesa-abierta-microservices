import type pg from "pg";

/**
 * Ejecuta `fn` dentro de una transacción: COMMIT si termina bien, ROLLBACK y relanza si falla.
 * Dentro de `fn` usa solo `client`: el pool tiene `max: 1`, así que un `pool.query` esperaría
 * la conexión que tiene la transacción y nunca terminaría.
 */
export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // La conexión quedó en un estado desconocido: se descarta en vez de volver al pool.
      broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
