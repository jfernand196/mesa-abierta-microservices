import pg from "pg";
import { withTransaction } from "./transaction";

export interface ProcessOnceKey {
  /** Schema del servicio que consume (`orders`, `kitchen`, ...): tiene su `processed_messages`. */
  schema: string;
  /**
   * `eventId` del sobre, no el messageId de SQS: si el productor vuelve a publicar el mismo
   * evento, SNS lo entrega con otro messageId pero el `eventId` es el mismo.
   */
  messageId: string;
}

export type ProcessOnceResult<T> = { duplicate: true } | { duplicate: false; result: T };

/**
 * Ejecuta `fn` una sola vez por mensaje (PLANNING §5). La marca en `processed_messages` y el
 * trabajo de `fn` van en la misma transacción: si `fn` falla, la marca se revierte y el
 * reintento de SQS vuelve a procesar. Dos entregas simultáneas: la segunda espera en el índice
 * único hasta que la primera termina y sale como duplicado.
 */
export async function processOnce<T>(
  pool: pg.Pool,
  { schema, messageId }: ProcessOnceKey,
  fn: (client: pg.PoolClient) => Promise<T>,
): Promise<ProcessOnceResult<T>> {
  return withTransaction(pool, async (client) => {
    const { rowCount } = await client.query(
      `INSERT INTO ${pg.escapeIdentifier(schema)}.processed_messages (message_id)
       VALUES ($1) ON CONFLICT DO NOTHING`,
      [messageId],
    );
    if (rowCount === 0) return { duplicate: true };
    return { duplicate: false, result: await fn(client) };
  });
}
