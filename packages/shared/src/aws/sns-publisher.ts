import { PublishBatchCommand, SNSClient, type PublishBatchRequestEntry } from "@aws-sdk/client-sns";
import type { PublishEvents } from "../db/outbox";
import type { DomainEvent } from "../events";

/** Máximo de entradas por llamada a PublishBatch. */
const MAX_BATCH = 10;

export type SnsSender = Pick<SNSClient, "send">;

function toEntry(event: DomainEvent): PublishBatchRequestEntry {
  return {
    // eventId es un uuid: cumple el formato de Id de SNS (alfanumérico y guiones, hasta 80).
    Id: event.eventId,
    Message: JSON.stringify(event),
    // Las filter policies de las suscripciones filtran por este atributo (PLANNING §3.1).
    MessageAttributes: { type: { DataType: "String", StringValue: event.type } },
  };
}

/** Publicador del outbox sobre el topic de eventos (PLANNING ADR-11). */
export function createSnsPublisher(topicArn: string, sns: SnsSender = new SNSClient({})) {
  const publish: PublishEvents = async (events) => {
    for (let i = 0; i < events.length; i += MAX_BATCH) {
      const batch = events.slice(i, i + MAX_BATCH);
      const { Failed = [] } = await sns.send(
        new PublishBatchCommand({
          TopicArn: topicArn,
          PublishBatchRequestEntries: batch.map(toEntry),
        }),
      );
      // PublishBatch responde 200 aunque fallen entradas: sin esto, el outbox marcaría como
      // publicado un evento que no salió.
      if (Failed.length > 0) {
        const detail = Failed.map((f) => `${f.Id ?? "?"}: ${f.Code ?? "?"}`).join(", ");
        throw new Error(`SNS rechazó ${Failed.length} de ${batch.length} eventos (${detail})`);
      }
    }
  };
  return publish;
}
