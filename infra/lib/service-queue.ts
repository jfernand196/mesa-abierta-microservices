import type { EventType, ServiceName } from "@alegra-free-lunch/shared";
import { Duration } from "aws-cdk-lib";
import { Alarm, ComparisonOperator, TreatMissingData } from "aws-cdk-lib/aws-cloudwatch";
import type { Function as LambdaFunction } from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { SubscriptionFilter, type ITopic } from "aws-cdk-lib/aws-sns";
import { SqsSubscription } from "aws-cdk-lib/aws-sns-subscriptions";
import { Queue } from "aws-cdk-lib/aws-sqs";
import { Construct } from "constructs";

/** AWS recomienda un visibility timeout de al menos 6 veces el timeout de la Lambda. */
const VISIBILITY_TIMEOUT_FACTOR = 6;

export interface ServiceQueueProps {
  service: ServiceName;
  topic: ITopic;
  /** Eventos que consume el servicio (PLANNING §3.2): filtro de la suscripción. */
  events: readonly EventType[];
  consumer: LambdaFunction;
  /**
   * Recepciones antes de la DLQ. Por defecto 3; market usa 20 porque reintentar por ceros de
   * la plaza es normal (ADR-11, "Compras en la plaza").
   */
  maxReceiveCount?: number;
  /**
   * Mensajes por invocación, procesados en secuencia: `batchSize × peor caso por mensaje` debe
   * caber en el timeout. Por defecto 10 (trabajo solo de DB); market usa 1.
   */
  batchSize?: number;
  /**
   * Máximo de invocaciones simultáneas desde la cola (sin límite por defecto). Market usa 5
   * para no saturar la plaza; reemplaza la concurrencia reservada, que la cuenta no permite
   * (ADR-13).
   */
  maxConcurrency?: number;
}

/**
 * Cola de un servicio suscrita al topic (PLANNING §3.1 y §5): filtro por tipo de evento,
 * DLQ, alarma si la DLQ recibe mensajes y fuente de eventos con `reportBatchItemFailures`
 * para el consumidor de `shared/aws`. La fuente de eventos le concede al consumidor
 * `sqs:ChangeMessageVisibility` sobre esta cola (y solo esta); solo market lo usa (ADR-11).
 */
export class ServiceQueue extends Construct {
  readonly queue: Queue;
  readonly deadLetterQueue: Queue;

  constructor(
    scope: Construct,
    id: string,
    {
      service,
      topic,
      events,
      consumer,
      maxReceiveCount = 3,
      batchSize = 10,
      maxConcurrency,
    }: ServiceQueueProps,
  ) {
    super(scope, id);

    const timeout = consumer.timeout?.toSeconds();
    if (!timeout) throw new Error(`El consumidor de ${service} necesita un timeout explícito`);

    this.deadLetterQueue = new Queue(this, "Dlq", { retentionPeriod: Duration.days(14) });
    this.queue = new Queue(this, "Queue", {
      // Además debe superar la antigüedad mínima del barrido del outbox (ADR-11): el reintento
      // de un mensaje cuya publicación falló llega cuando el barrido ya puede tomar el evento.
      visibilityTimeout: Duration.seconds(timeout * VISIBILITY_TIMEOUT_FACTOR),
      deadLetterQueue: { queue: this.deadLetterQueue, maxReceiveCount },
    });

    // Raw delivery: el cuerpo del mensaje es el evento tal cual, lo que espera parseEvent.
    topic.addSubscription(
      new SqsSubscription(this.queue, {
        rawMessageDelivery: true,
        filterPolicy: { type: SubscriptionFilter.stringFilter({ allowlist: [...events] }) },
      }),
    );

    consumer.addEventSource(
      new SqsEventSource(this.queue, {
        batchSize,
        reportBatchItemFailures: true,
        ...(maxConcurrency ? { maxConcurrency } : {}),
      }),
    );

    new Alarm(this, "DlqAlarm", {
      alarmDescription: `La DLQ de ${service} recibió mensajes`,
      metric: this.deadLetterQueue.metricApproximateNumberOfMessagesVisible({
        period: Duration.minutes(1),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: TreatMissingData.NOT_BREACHING,
    });
  }
}
