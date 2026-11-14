import type { ServiceName } from "@alegra-free-lunch/shared";
import { SWEEP_MIN_AGE_SECONDS } from "@alegra-free-lunch/shared/db";
import { App, Duration, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Code, Function as LambdaFunction, Runtime } from "aws-cdk-lib/aws-lambda";
import type { ITopic } from "aws-cdk-lib/aws-sns";
import { beforeAll, describe, expect, it } from "vitest";
import { EventBusStack } from "../lib/event-bus-stack";
import { ServiceQueue, type ServiceQueueProps } from "../lib/service-queue";

let bus: Template;
let kitchen: Template;
let market: Template;

function consumer(scope: Stack, timeoutSeconds: number) {
  return new LambdaFunction(scope, "Consumer", {
    runtime: Runtime.NODEJS_24_X,
    handler: "index.handler",
    code: Code.fromInline("export const handler = async () => ({ batchItemFailures: [] });"),
    timeout: Duration.seconds(timeoutSeconds),
  });
}

/** Stack de servicio con su consumidor y su cola, separado del topic como en la app real. */
function serviceStack(
  app: App,
  topic: ITopic,
  service: ServiceName,
  { timeoutSeconds, ...options }: Partial<ServiceQueueProps> & { timeoutSeconds: number },
) {
  const stack = new Stack(app, service, { env: { account: "123456789012", region: "us-east-1" } });
  new ServiceQueue(stack, "Queue", {
    service,
    topic,
    events: ["order.created", "ingredients.reserved"],
    consumer: consumer(stack, timeoutSeconds),
    ...options,
  });
  return stack;
}

beforeAll(() => {
  const app = new App();
  const busStack = new EventBusStack(app, "Events", {
    env: { account: "123456789012", region: "us-east-1" },
  });
  const kitchenStack = serviceStack(app, busStack.topic, "kitchen", { timeoutSeconds: 10 });
  const marketStack = serviceStack(app, busStack.topic, "market", {
    timeoutSeconds: 30,
    maxReceiveCount: 20,
    batchSize: 1,
  });
  // Las plantillas al final: Template.fromStack sintetiza la app y el árbol ya no puede cambiar.
  bus = Template.fromStack(busStack);
  kitchen = Template.fromStack(kitchenStack);
  market = Template.fromStack(marketStack);
}, 60_000);

/** Colas de consumidor: las que tienen DLQ (las DLQ no tienen RedrivePolicy). */
function consumerQueues(template: Template) {
  return template.findResources("AWS::SQS::Queue", {
    Properties: { RedrivePolicy: Match.anyValue() },
  }) as Record<string, { Properties: { VisibilityTimeout: number } }>;
}

interface Statement {
  Action: string | string[];
  Resource: unknown;
}

function sqsStatements(template: Template): Statement[] {
  return Object.values(template.findResources("AWS::IAM::Policy"))
    .flatMap(
      (policy) =>
        (policy as { Properties: { PolicyDocument: { Statement: Statement[] } } }).Properties
          .PolicyDocument.Statement,
    )
    .filter((s) => [s.Action].flat().some((action) => action.startsWith("sqs:")));
}

describe("EventBusStack", () => {
  it("crea un solo topic y no conoce a los servicios", () => {
    bus.resourceCountIs("AWS::SNS::Topic", 1);
    bus.resourceCountIs("AWS::SNS::Subscription", 0);
    bus.resourceCountIs("AWS::SQS::Queue", 0);
  });
});

describe("ServiceQueue: cola, DLQ y lotes", () => {
  it("el visibility timeout de cada cola de consumidor supera la antigüedad mínima del barrido", () => {
    const queues = [kitchen, market].flatMap((t) => Object.values(consumerQueues(t)));
    expect(queues).toHaveLength(2);
    for (const queue of queues) {
      expect(queue.Properties.VisibilityTimeout).toBeGreaterThan(SWEEP_MIN_AGE_SECONDS);
    }
  });

  it("por defecto: 6 veces el timeout de la Lambda, maxReceiveCount 3 y lotes de 10", () => {
    kitchen.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 60,
      RedrivePolicy: { maxReceiveCount: 3 },
    });
    kitchen.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
  });

  it("market: maxReceiveCount 20, lotes de 1 y visibility de 180 s (ADR-11)", () => {
    market.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 180,
      RedrivePolicy: { maxReceiveCount: 20 },
    });
    market.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 1,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
  });
});

describe("ServiceQueue: permisos, suscripción y alarma", () => {
  it("los permisos de SQS de cada consumidor apuntan solo a la cola de su servicio", () => {
    for (const template of [kitchen, market]) {
      const [queueId] = Object.keys(consumerQueues(template));
      const statements = sqsStatements(template);
      expect(statements.length).toBeGreaterThan(0);
      for (const statement of statements) {
        expect(statement.Resource).toEqual({ "Fn::GetAtt": [queueId, "Arn"] });
      }
      // Lo concede grantConsumeMessages de la fuente de eventos; solo market lo usa (ADR-11).
      expect(statements.flatMap((s) => [s.Action].flat())).toContain("sqs:ChangeMessageVisibility");
    }
  });

  it("suscribe la cola con raw delivery y filtro por tipo, en el stack del servicio", () => {
    kitchen.hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "sqs",
      RawMessageDelivery: true,
      FilterPolicy: { type: ["order.created", "ingredients.reserved"] },
    });
  });

  it("alarma si la DLQ recibe mensajes", () => {
    kitchen.hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "ApproximateNumberOfMessagesVisible",
      Threshold: 1,
      ComparisonOperator: "GreaterThanOrEqualToThreshold",
    });
  });

  it("rechaza un consumidor sin timeout explícito", () => {
    const stack = new Stack(new App(), "NoTimeout");
    const fn = new LambdaFunction(stack, "Consumer", {
      runtime: Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: Code.fromInline("export const handler = async () => ({});"),
    });
    const topic = new EventBusStack(new App(), "Bus").topic;
    expect(
      () =>
        new ServiceQueue(stack, "Queue", { service: "kitchen", topic, events: [], consumer: fn }),
    ).toThrow("timeout explícito");
  });
});
