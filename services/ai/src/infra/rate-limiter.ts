import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { UpdateCommand, type DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { rateCounters } from "../domain/rate-limit";

/**
 * Contadores atómicos en la tabla de la IA (ADR-15): `ADD hits 1` solo si no se pasó del límite.
 * Devuelve `false` si la solicitud debe rechazarse con 429.
 */
export function createRateLimiter(tableName: string, doc: DynamoDBDocumentClient) {
  return async (sourceIp: string, now: Date): Promise<boolean> => {
    for (const counter of rateCounters(sourceIp, now)) {
      try {
        await doc.send(
          new UpdateCommand({
            TableName: tableName,
            Key: { pk: counter.key },
            UpdateExpression: "ADD hits :one SET expiresAt = :expiresAt",
            ConditionExpression: "attribute_not_exists(hits) OR hits < :limit",
            ExpressionAttributeValues: {
              ":one": 1,
              ":limit": counter.limit,
              ":expiresAt": counter.expiresAt,
            },
          }),
        );
      } catch (error) {
        if (error instanceof ConditionalCheckFailedException) return false;
        throw error;
      }
    }
    return true;
  };
}
