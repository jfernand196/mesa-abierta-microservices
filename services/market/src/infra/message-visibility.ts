import { ChangeMessageVisibilityCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { SQSRecord } from "aws-lambda";

/** `arn:aws:sqs:<region>:<cuenta>:<cola>` → URL de la cola, sin otra variable de entorno. */
export function queueUrlFromArn(arn: string): string {
  const [, , , region, account, name] = arn.split(":");
  if (!region || !account || !name) throw new Error(`ARN de SQS inválido: ${arn}`);
  return `https://sqs.${region}.amazonaws.com/${account}/${name}`;
}

export type ChangeVisibility = (record: SQSRecord, seconds: number) => Promise<void>;

/**
 * Adelanta el reintento de un mensaje sin compras (ADR-11). La fuente de eventos de la cola ya
 * le da a la Lambda `sqs:ChangeMessageVisibility` sobre su propia cola.
 */
export function createVisibilityChanger(
  sqs: Pick<SQSClient, "send"> = new SQSClient({}),
): ChangeVisibility {
  return async (record, seconds) => {
    await sqs.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: queueUrlFromArn(record.eventSourceARN),
        ReceiptHandle: record.receiptHandle,
        VisibilityTimeout: seconds,
      }),
    );
  };
}
