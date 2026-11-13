import pg from "pg";
import { transactWithOutbox, type OutboxOptions, type UnitOfWork } from "./outbox";

export interface ProcessOnceKey extends OutboxOptions {
  /**
   * `eventId` del sobre, no el messageId de SQS: si el productor vuelve a publicar el mismo
   * evento, SNS lo entrega con otro messageId pero el `eventId` es el mismo. Se guarda en la
   * columna `processed_messages.message_id`.
   */
  eventId: string;
}

export type ProcessOnceResult<T> =
  { duplicate: true } | { duplicate: false; result: T; published: boolean };

const DUPLICATE = Symbol("duplicate");

/**
 * Ejecuta `fn` una sola vez por mensaje (PLANNING §5). La marca en `processed_messages`, el
 * trabajo de `fn` y los eventos que emite van en la misma transacción: si `fn` falla, todo
 * se revierte y el reintento de SQS vuelve a procesar. Dos entregas simultáneas: la segunda
 * espera en el índice único hasta que la primera termina y sale como duplicado.
 */
export async function processOnce<T>(
  pool: pg.Pool,
  { eventId, ...outbox }: ProcessOnceKey,
  fn: (uow: UnitOfWork) => Promise<T>,
): Promise<ProcessOnceResult<T>> {
  const { result, published } = await transactWithOutbox(pool, outbox, async (uow) => {
    const { rowCount } = await uow.client.query(
      `INSERT INTO ${pg.escapeIdentifier(outbox.schema)}.processed_messages (message_id)
       VALUES ($1) ON CONFLICT DO NOTHING`,
      [eventId],
    );
    return rowCount === 0 ? DUPLICATE : fn(uow);
  });
  return result === DUPLICATE ? { duplicate: true } : { duplicate: false, result, published };
}
