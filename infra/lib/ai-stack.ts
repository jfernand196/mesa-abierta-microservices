import path from "node:path";
import { Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { AttributeType, Billing, TableV2 } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { Architecture, Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";

const repoRoot = path.resolve(import.meta.dirname, "../..");

/**
 * Proveedor del modelo (ADR-16): Gemini en su plan gratuito para la demo; Claude queda como
 * alternativa cambiando este valor. Cada API key es un SecureString en SSM, nunca en el repo.
 */
export const LLM = {
  provider: "gemini",
  keyEnv: "GEMINI_API_KEY_PARAM",
  keyParameter: "/alegra-free-lunch/ai/gemini-api-key",
  /**
   * Flash-Lite primero y Flash de respaldo ante un 429 o un timeout (verificados en el plan
   * gratuito). El 16 de noviembre Flash se colgó dos veces en el paso final; Flash-Lite respondió
   * en 1 a 3 s.
   */
  models: "gemini-3.5-flash-lite,gemini-3-flash-preview",
  /** Razonamiento interno al mínimo: es una consulta de datos, no un problema difícil. */
  thinkingLevel: "minimal",
} as const;

export interface AiStackProps extends StackProps {
  api: IHttpApi;
}

/**
 * ai-service (PLANNING §7, ADR-07, ADR-14, ADR-15). No usa PostgreSQL ni eventos, así que no
 * usa ServiceFunction: sus tools leen por la API HTTP de los servicios y los borradores van en
 * DynamoDB.
 */
export class AiStack extends Stack {
  constructor(scope: Construct, id: string, props: AiStackProps) {
    super(scope, id, props);
    const { api } = props;

    // Borradores y contadores del throttling: temporales, se leen por id y vencen solos (TTL).
    const table = new TableV2(this, "Table", {
      partitionKey: { name: "pk", type: AttributeType.STRING },
      billing: Billing.onDemand(),
      timeToLiveAttribute: "expiresAt",
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const shared = { AI_TABLE_NAME: table.tableName, SERVICES_API_URL: api.apiEndpoint };
    const fn = (fnId: string, handler: string, environment: Record<string, string>) =>
      new NodejsFunction(this, fnId, {
        entry: path.join(repoRoot, `services/ai/src/handlers/${handler}.ts`),
        projectRoot: repoRoot,
        depsLockFilePath: path.join(repoRoot, "package-lock.json"),
        runtime: Runtime.NODEJS_24_X,
        architecture: Architecture.ARM_64,
        memorySize: 512,
        // API Gateway corta a los 30 s; el agente se da 24 s y responde con lo que tenga.
        timeout: Duration.seconds(29),
        logGroup: new LogGroup(this, `${fnId}Logs`, {
          retention: RetentionDays.ONE_WEEK,
          removalPolicy: RemovalPolicy.DESTROY,
        }),
        environment,
        bundling: {
          minify: true,
          sourceMap: true,
          externalModules: ["@aws-sdk/*"],
        },
      });

    // Solo ask llama al modelo; confirm solo usa la tabla y POST /orders.
    const ask = fn("Ask", "ask", {
      ...shared,
      LLM_PROVIDER: LLM.provider,
      [LLM.keyEnv]: LLM.keyParameter,
      GEMINI_MODELS: LLM.models,
      GEMINI_THINKING_LEVEL: LLM.thinkingLevel,
    });
    const confirmDraft = fn("ConfirmDraft", "confirm-draft", shared);

    // Mínimo privilegio (ADR-15): solo las acciones que usa cada Lambda, solo sobre esta tabla.
    ask.addToRolePolicy(
      new PolicyStatement({
        actions: ["dynamodb:PutItem", "dynamodb:UpdateItem"],
        resources: [table.tableArn],
      }),
    );
    confirmDraft.addToRolePolicy(
      new PolicyStatement({ actions: ["dynamodb:UpdateItem"], resources: [table.tableArn] }),
    );
    // Solo la API key del proveedor activo.
    ask.addToRolePolicy(
      new PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: [
          Stack.of(this).formatArn({
            service: "ssm",
            resource: "parameter",
            resourceName: LLM.keyParameter.slice(1),
          }),
        ],
      }),
    );

    new HttpRoute(this, "AskRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/ai/ask", HttpMethod.POST),
      integration: new HttpLambdaIntegration("AskIntegration", ask),
    });
    new HttpRoute(this, "ConfirmDraftRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/ai/drafts/{id}/confirm", HttpMethod.POST),
      integration: new HttpLambdaIntegration("ConfirmDraftIntegration", confirmDraft),
    });
  }
}
