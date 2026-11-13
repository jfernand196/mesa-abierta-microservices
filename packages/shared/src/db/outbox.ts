import pg from "pg";
import type { DomainEvent } from "../events";
import { logger } from "../logger";
import { withTransaction } from "./transaction";

/**
 * Publica los eventos en el bus. Lanza si alguno no salió: los que sí salieron quedan sin
 * marcar y se vuelven a publicar con el mismo `eventId`, que el consumidor descarta.
 */
export type PublishEvents = (events: readonly DomainEvent[]) => Promise<void>;

export interface OutboxOptions {
  /** Schema del servicio, con su tabla `outbox`. */
  schema: string;
  /** Sin `publish`, el servicio no publica eventos y `emit` falla. */
  publish?: PublishEvents;
}

export interface UnitOfWork {
  /** Conexión de la transacción: con `max: 1`, usa esta y no el pool. */
  client: pg.PoolClient;
  /** Encola un evento; se inserta en el outbox en la misma transacción, antes del COMMIT. */
  emit: (event: DomainEvent) => void;
}

export interface OutboxResult<T> {
  result: T;
  /**
   * `false` si la publicación tras el COMMIT falló. El trabajo ya quedó confirmado: el
   * consumidor reporta el mensaje en `batchItemFailures` y el barrido publica el evento.
   */
  published: boolean;
}

/** Transacción con outbox (PLANNING ADR-11): solo se publica lo que quedó confirmado. */
export async function transactWithOutbox<T>(
  pool: pg.Pool,
  { schema, publish }: OutboxOptions,
  fn: (uow: UnitOfWork) => Promise<T>,
): Promise<OutboxResult<T>> {
  const events: DomainEvent[] = [];
  const result = await withTransaction(pool, async (client) => {
    const value = await fn({ client, emit: (event) => events.push(event) });
    if (events.length > 0) {
      if (!publish) throw new Error(`El schema ${schema} no publica eventos (sin outbox)`);
      await client.query(
        `INSERT INTO ${pg.escapeIdentifier(schema)}.outbox (event_id, event)
         SELECT (e->>'eventId')::uuid, e FROM jsonb_array_elements($1::jsonb) AS e`,
        [JSON.stringify(events)],
      );
    }
    return value;
  });

  if (events.length === 0 || !publish) return { result, published: true };
  try {
    await publish(events);
    await markPublished(pool, schema, events);
    return { result, published: true };
  } catch (error) {
    logger.warn("outbox publish after commit failed", {
      schema,
      eventIds: events.map((event) => event.eventId),
      error,
    });
    return { result, published: false };
  }
}

async function markPublished(
  db: pg.Pool | pg.PoolClient,
  schema: string,
  events: readonly DomainEvent[],
): Promise<void> {
  await db.query(
    `UPDATE ${pg.escapeIdentifier(schema)}.outbox SET published_at = now()
      WHERE event_id = ANY($1::uuid[]) AND published_at IS NULL`,
    [events.map((event) => event.eventId)],
  );
}
