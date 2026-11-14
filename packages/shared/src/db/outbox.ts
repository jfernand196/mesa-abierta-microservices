import pg from "pg";
import type { DomainEvent } from "../events";
import { logger } from "../logger";
import type { ServiceName } from "../services";
import { withTransaction } from "./transaction";

/**
 * Publica los eventos en el bus. Lanza si alguno no salió: los que sí salieron quedan sin
 * marcar y se vuelven a publicar con el mismo `eventId`, que el consumidor descarta.
 */
export type PublishEvents = (events: readonly DomainEvent[]) => Promise<void>;

export interface OutboxOptions {
  /** Schema del servicio, con su tabla `outbox`. */
  schema: ServiceName;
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
  schema: ServiceName,
  events: readonly DomainEvent[],
): Promise<void> {
  await db.query(
    `UPDATE ${pg.escapeIdentifier(schema)}.outbox SET published_at = now()
      WHERE event_id = ANY($1::uuid[]) AND published_at IS NULL`,
    [events.map((event) => event.eventId)],
  );
}

/** Antigüedad mínima de lo que barre: el visibility timeout de las colas debe ser mayor (ADR-11). */
export const SWEEP_MIN_AGE_SECONDS = 30;
export const SWEEP_LIMIT = 50;

export interface SweepOptions {
  /** Solo filas con al menos esta antigüedad: no compite con la publicación normal en curso. */
  minAgeSeconds?: number;
  limit?: number;
}

/**
 * Publica los pendientes del outbox y devuelve cuántos (PLANNING ADR-11). Corre al empezar cada
 * invocación con la conexión que ya existe (barrido de paso) y en el respaldo de cada hora.
 * Lanza si la publicación falla: las filas siguen pendientes. El barrido de paso debe atrapar
 * el error para no fallar el trabajo de la invocación; el respaldo lo deja fallar.
 */
export async function sweepOutbox(
  pool: pg.Pool,
  { schema, publish }: Required<OutboxOptions>,
  { minAgeSeconds = SWEEP_MIN_AGE_SECONDS, limit = SWEEP_LIMIT }: SweepOptions = {},
): Promise<number> {
  return withTransaction(pool, async (client) => {
    // SKIP LOCKED: dos barridos simultáneos se reparten las filas en vez de esperarse.
    const { rows } = await client.query<{ event: DomainEvent }>(
      `SELECT event FROM ${pg.escapeIdentifier(schema)}.outbox
        WHERE published_at IS NULL AND created_at < now() - $1::int * interval '1 second'
        ORDER BY created_at
        LIMIT $2
          FOR UPDATE SKIP LOCKED`,
      [minAgeSeconds, limit],
    );
    if (rows.length === 0) return 0;
    const events = rows.map((row) => row.event);
    await publish(events);
    await markPublished(client, schema, events);
    return events.length;
  });
}
