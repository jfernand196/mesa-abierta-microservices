import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import type pg from "pg";
import { processOnce } from "../db/idempotency";
import { SWEEP_LIMIT, sweepOutbox, type PublishEvents, type UnitOfWork } from "../db/outbox";
import { getPool } from "../db/pool";
import { parseEvent } from "../event-validation";
import type { DomainEvent } from "../events";
import { logger } from "../logger";
import type { ServiceName } from "../services";
import { createSnsPublisher } from "./sns-publisher";

/** Lo que necesita cualquier Lambda de un servicio para usar el outbox (PLANNING ADR-11). */
export interface ServiceRuntime {
  service: ServiceName;
  pool: () => Promise<pg.Pool>;
  /** Sin `publish`, el servicio no publica eventos: no barre y `emit` falla. */
  publish?: PublishEvents;
}

/** Runtime desde el entorno de la Lambda: `EVENTS_TOPIC_ARN` solo existe si el servicio publica. */
export function readRuntime(
  service: ServiceName,
  env: NodeJS.ProcessEnv = process.env,
): ServiceRuntime {
  const topicArn = env.EVENTS_TOPIC_ARN?.trim();
  return {
    service,
    pool: () => getPool(),
    ...(topicArn ? { publish: createSnsPublisher(topicArn) } : {}),
  };
}

/** Barrido de paso: publica los pendientes del outbox y nunca lanza (ADR-11). */
export async function sweepOnTheWay(pool: pg.Pool, { service, publish }: ServiceRuntime) {
  if (!publish) return;
  try {
    const published = await sweepOutbox(pool, { schema: service, publish });
    if (published > 0) logger.info("outbox swept", { service, published });
  } catch (error) {
    logger.warn("outbox sweep failed", { service, error });
  }
}

/** Envuelve un handler (p. ej. HTTP) para que barra el outbox antes de atender. */
export function withSweep<E, R>(runtime: ServiceRuntime, handler: (event: E) => Promise<R>) {
  return async (event: E): Promise<R> => {
    await sweepOnTheWay(await runtime.pool(), runtime);
    return handler(event);
  };
}

export type EventHandler = (event: DomainEvent, uow: UnitOfWork) => Promise<void>;

async function processRecord(
  pool: pg.Pool,
  { service, publish }: ServiceRuntime,
  handle: EventHandler,
  record: SQSRecord,
): Promise<boolean> {
  let event: DomainEvent;
  try {
    event = parseEvent(record.body);
  } catch (error) {
    // Falla siempre: tras maxReceiveCount llega a la DLQ, donde la alarma lo hace visible.
    logger.error("invalid event", { service, messageId: record.messageId, error });
    return false;
  }

  const log = logger.child({ service, correlationId: event.correlationId, eventId: event.eventId });
  try {
    const outcome = await processOnce(
      pool,
      { schema: service, eventId: event.eventId, ...(publish ? { publish } : {}) },
      (uow) => handle(event, uow),
    );
    if (outcome.duplicate) {
      log.info("duplicate event skipped", { type: event.type });
      return true;
    }
    // published: false ya quedó en el log del outbox; el reintento lo resuelve el barrido.
    return outcome.published;
  } catch (error) {
    log.error("event handling failed", { type: event.type, error });
    return false;
  }
}

/**
 * Consumidor de SQS (eventos de SNS con raw message delivery). Barre el outbox, procesa cada
 * mensaje una sola vez y devuelve en `batchItemFailures` los que deben reintentarse.
 */
export function createSqsConsumer(runtime: ServiceRuntime, handle: EventHandler) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const pool = await runtime.pool();
    await sweepOnTheWay(pool, runtime);

    const batchItemFailures: SQSBatchItemFailure[] = [];
    // En secuencia: el pool tiene una sola conexión.
    for (const record of event.Records) {
      if (!(await processRecord(pool, runtime, handle, record))) {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}

/** Rondas máximas del respaldo: 20 × 50 eventos caben de sobra en el timeout de la Lambda. */
const MAX_SWEEP_ROUNDS = 20;

/** Respaldo de cada hora (ADR-11): barre hasta vaciar y deja que el error se vea. */
export function createSweepHandler(runtime: ServiceRuntime & { publish: PublishEvents }) {
  return async (): Promise<{ published: number }> => {
    const pool = await runtime.pool();
    const options = { schema: runtime.service, publish: runtime.publish };
    let published = 0;
    for (let round = 0; round < MAX_SWEEP_ROUNDS; round++) {
      const count = await sweepOutbox(pool, options);
      published += count;
      if (count < SWEEP_LIMIT) break;
    }
    logger.info("outbox fallback sweep", { service: runtime.service, published });
    return { published };
  };
}

/** Handler de `sweep-outbox` de un servicio: falla al invocarse si el entorno no trae el topic. */
export function createServiceSweepHandler(runtime: ServiceRuntime) {
  return async (): Promise<{ published: number }> => {
    const { publish } = runtime;
    if (!publish) throw new Error(`Falta EVENTS_TOPIC_ARN: ${runtime.service} no puede publicar`);
    return createSweepHandler({ ...runtime, publish })();
  };
}
