import { Duration, Stack, type StackProps } from "aws-cdk-lib";
import { HttpMethod, HttpRoute, HttpRouteKey, type IHttpApi } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import type { Construct } from "constructs";
import { OutboxSweep } from "./outbox-sweep";
import { ServiceFunction } from "./service-function";
import { ServiceQueue } from "./service-queue";

export interface MarketStackProps extends StackProps {
  api: IHttpApi;
  /** Topic de eventos: market consume ingredients.missing y publica con outbox (ADR-11). */
  topic: ITopic;
}

export class MarketStack extends Stack {
  constructor(scope: Construct, id: string, props: MarketStackProps) {
    super(scope, id, props);
    const { api, topic } = props;

    // 30 s (§5.1): hasta 3 llamadas de 3 s por ingrediente, en paralelo, más los backoffs.
    const consumeEvents = new ServiceFunction(this, "ConsumeEvents", {
      service: "market",
      handler: "consume-events",
      topic,
      timeout: Duration.seconds(30),
    });
    const listPurchases = new ServiceFunction(this, "ListPurchases", {
      service: "market",
      handler: "list-purchases",
      topic,
    });
    new OutboxSweep(this, "OutboxSweep", { service: "market", topic });

    // ADR-11, "Compras en la plaza": un mensaje por invocación y 20 recepciones porque reintentar
    // por ceros es normal. Concurrencia 5 (≈ 8 compras/s) desde que AWS aprobó la cuota de 1000
    // ejecuciones el 15 de noviembre (ADR-13).
    new ServiceQueue(this, "Events", {
      service: "market",
      topic,
      events: ["ingredients.missing"],
      consumer: consumeEvents,
      batchSize: 1,
      maxReceiveCount: 20,
      maxConcurrency: 5,
    });

    new HttpRoute(this, "ListPurchasesRoute", {
      httpApi: api,
      routeKey: HttpRouteKey.with("/purchases", HttpMethod.GET),
      integration: new HttpLambdaIntegration("ListPurchasesIntegration", listPurchases),
    });
  }
}
