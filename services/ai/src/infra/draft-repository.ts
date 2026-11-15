import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { PutCommand, UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { confirmFailure, type ConfirmOutcome, type StoredDraft } from "../domain/draft";

/**
 * Borradores de pedido en DynamoDB (ADR-15). Una sola tabla con clave `pk`: `draft#<id>` para los
 * borradores y `rate#…` para el contador del throttling. `expiresAt` es el atributo de TTL.
 */
interface Table {
  doc: DynamoDBDocumentClient;
  name: string;
}

const key = (id: string) => ({ pk: `draft#${id}` });

async function save({ doc, name }: Table, draft: StoredDraft): Promise<void> {
  await doc.send(
    new PutCommand({
      TableName: name,
      Item: { ...key(draft.id), ...draft },
      ConditionExpression: "attribute_not_exists(pk)",
    }),
  );
}

/**
 * Escritura condicional PENDING → CONFIRMED, solo si no venció: con un doble clic, la segunda
 * falla y no se crea otro pedido (ADR-15).
 */
async function confirm({ doc, name }: Table, id: string, now: Date): Promise<ConfirmOutcome> {
  const nowSeconds = Math.floor(now.getTime() / 1000);
  try {
    const { Attributes } = await doc.send(
      new UpdateCommand({
        TableName: name,
        Key: key(id),
        UpdateExpression: "SET #status = :confirmed, confirmedAt = :at",
        ConditionExpression: "#status = :pending AND expiresAt > :now",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":confirmed": "CONFIRMED",
          ":pending": "PENDING",
          ":at": now.toISOString(),
          ":now": nowSeconds,
        },
        ReturnValues: "ALL_NEW",
        ReturnValuesOnConditionCheckFailure: "ALL_OLD",
      }),
    );
    return { kind: "confirmed", draft: Attributes as StoredDraft };
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
    // El ítem de la excepción viene sin convertir, incluso usando el DocumentClient.
    const item = error.Item ? (unmarshall(error.Item) as StoredDraft) : undefined;
    return confirmFailure(item, nowSeconds);
  }
}

/** Si POST /orders falló, el borrador vuelve a PENDING para que el gerente reintente. */
async function revert({ doc, name }: Table, id: string): Promise<void> {
  await doc.send(
    new UpdateCommand({
      TableName: name,
      Key: key(id),
      UpdateExpression: "SET #status = :pending REMOVE confirmedAt",
      ConditionExpression: "#status = :confirmed",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":pending": "PENDING", ":confirmed": "CONFIRMED" },
    }),
  );
}

async function attachBatch({ doc, name }: Table, id: string, batchId: string): Promise<void> {
  await doc.send(
    new UpdateCommand({
      TableName: name,
      Key: key(id),
      UpdateExpression: "SET batchId = :batchId",
      ExpressionAttributeValues: { ":batchId": batchId },
    }),
  );
}

export function createDraftRepository(name: string, doc: DynamoDBDocumentClient) {
  const table = { doc, name };
  return {
    save: (draft: StoredDraft) => save(table, draft),
    confirm: (id: string, now: Date) => confirm(table, id, now),
    revert: (id: string) => revert(table, id),
    attachBatch: (id: string, batchId: string) => attachBatch(table, id, batchId),
  };
}

export type DraftRepository = ReturnType<typeof createDraftRepository>;
