import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { createDraftRepository } from "./draft-repository";
import { createServicesApi } from "./services-api";

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Falta la variable de entorno ${name}`);
  return value;
}

/** Configuración de las Lambdas de la IA, desde el entorno que pone el stack de CDK. */
export function readAiRuntime(env: NodeJS.ProcessEnv = process.env) {
  const tableName = required(env, "AI_TABLE_NAME");
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  return {
    tableName,
    doc,
    apiKeyParameter: required(env, "ANTHROPIC_API_KEY_PARAM"),
    services: createServicesApi(required(env, "SERVICES_API_URL")),
    drafts: createDraftRepository(tableName, doc),
  };
}

export function bodyOf(event: APIGatewayProxyEventV2): string | undefined {
  if (event.body === undefined || !event.isBase64Encoded) return event.body;
  return Buffer.from(event.body, "base64").toString("utf8");
}
