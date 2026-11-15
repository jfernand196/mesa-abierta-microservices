import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { logger, parseEvent, type DomainEvent, type Logger } from "@alegra-free-lunch/shared";
import { readRuntime, sweepOnTheWay, type ServiceRuntime } from "@alegra-free-lunch/shared/aws";
import { processOnce } from "@alegra-free-lunch/shared/db";
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import type { Pool } from "pg";
import {
  buyAll,
  purchasedEvent,
  visibilityBackoffSeconds,
  type PurchasePorts,
} from "../domain/purchase";
import { createVisibilityChanger, type ChangeVisibility } from "../infra/message-visibility";
import { createPlazaClient } from "../infra/plaza-client";
import { isProcessed, recordAttempt } from "../infra/purchase-repository";

export interface MarketDeps {
  buy: PurchasePorts["buy"];
  recordAttempt: typeof recordAttempt;
  isProcessed: typeof isProcessed;
  changeVisibility: ChangeVisibility;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  newId: () => string;
  now: () => Date;
}

type MissingEvent = Extract<DomainEvent, { type: "ingredients.missing" }>;

/** Lo que comparte cada mensaje de una invocación. */
interface Invocation {
  pool: Pool;
  runtime: ServiceRuntime;
  deps: MarketDeps;
}

/**
 * Sin compras (ADR-11): los intentos ya quedaron registrados, no se publica ni se marca el
 * mensaje, y se adelanta su reintento con un backoff según la recepción.
 */
async function retryLater(deps: MarketDeps, record: SQSRecord, log: Logger): Promise<false> {
  const receiveCount = Number(record.attributes?.ApproximateReceiveCount) || 1;
  const seconds = visibilityBackoffSeconds(receiveCount);
  try {
    await deps.changeVisibility(record, seconds);
  } catch (error) {
    // Vuelve con el visibility timeout de la cola: más lento, pero se reintenta igual.
    log.warn("change message visibility failed", { error });
  }
  log.info("nothing bought, retrying later", { receiveCount, retryInSeconds: seconds });
  return false;
}

/** Compra fuera de cualquier transacción y registra el resultado con `processOnce` (ADR-11). */
async function purchase(
  { pool, runtime, deps }: Invocation,
  record: SQSRecord,
  event: MissingEvent,
): Promise<boolean> {
  const log = logger.child({
    service: "market",
    correlationId: event.correlationId,
    eventId: event.eventId,
  });
  const { orderId, missing } = event.payload;
  if (await deps.isProcessed(pool, event.eventId)) {
    log.info("duplicate event skipped", { type: event.type });
    return true;
  }

  const purchased = await buyAll(missing, {
    buy: deps.buy,
    record: (attempt) => deps.recordAttempt(pool, orderId, attempt),
    sleep: deps.sleep,
    random: deps.random,
  });
  if (purchased.length === 0) return retryLater(deps, record, log);

  const { publish } = runtime;
  const outcome = await processOnce(
    pool,
    { schema: "market", eventId: event.eventId, ...(publish ? { publish } : {}) },
    (uow) => {
      uow.emit(purchasedEvent(orderId, purchased, { newId: deps.newId, now: deps.now() }));
      return Promise.resolve();
    },
  );
  log.info("ingredients purchased", { purchased, missing });
  // Si la publicación falló, la visibilidad no se toca: el reintento llega con el visibility
  // timeout de la cola (180 s) y para entonces el barrido ya puede publicar el evento.
  return outcome.duplicate || outcome.published;
}

async function processRecord(invocation: Invocation, record: SQSRecord): Promise<boolean> {
  let event: DomainEvent;
  try {
    event = parseEvent(record.body);
  } catch (error) {
    logger.error("invalid event", { service: "market", messageId: record.messageId, error });
    return false;
  }
  if (event.type !== "ingredients.missing") {
    logger.warn("market ignored event", { type: event.type, eventId: event.eventId });
    return true;
  }
  try {
    return await purchase(invocation, record, event);
  } catch (error) {
    logger.error("purchase failed", { service: "market", eventId: event.eventId, error });
    return false;
  }
}

/**
 * Consumidor de market (ADR-11, "Compras en la plaza"). No usa `createSqsConsumer`: la compra
 * es una llamada de red lenta que no puede ir dentro de `processOnce`, y un mensaje sin compras
 * cambia su visibilidad en vez de esperar el timeout de la cola.
 */
export function createMarketConsumer(runtime: ServiceRuntime, deps: MarketDeps) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const pool = await runtime.pool();
    await sweepOnTheWay(pool, runtime);
    const invocation = { pool, runtime, deps };

    const batchItemFailures: SQSBatchItemFailure[] = [];
    // batchSize: 1 en la cola; en secuencia si llegaran más.
    for (const record of event.Records) {
      if (!(await processRecord(invocation, record))) {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}

export const handler = createMarketConsumer(readRuntime("market"), {
  buy: createPlazaClient(),
  recordAttempt,
  isProcessed,
  changeVisibility: createVisibilityChanger(),
  sleep: (ms) => sleep(ms),
  random: Math.random,
  newId: randomUUID,
  now: () => new Date(),
});
