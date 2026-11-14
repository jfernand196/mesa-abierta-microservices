import { SWEEP_MIN_AGE_SECONDS } from "@alegra-free-lunch/shared/db";
import { App, Duration, Stack } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Code, Function as LambdaFunction, Runtime } from "aws-cdk-lib/aws-lambda";
import { beforeAll, describe, expect, it } from "vitest";
import { EventBusStack } from "../lib/event-bus-stack";
import { ServiceQueue } from "../lib/service-queue";

let bus: Template;
let service: Template;

beforeAll(() => {
  const app = new App();
  const env = { account: "123456789012", region: "us-east-1" };
  const busStack = new EventBusStack(app, "Events", { env });
  // El topic y la cola en stacks distintos, como en la app real.
  const serviceStack = new Stack(app, "Kitchen", { env });
  const consumer = new LambdaFunction(serviceStack, "Consumer", {
    runtime: Runtime.NODEJS_24_X,
    handler: "index.handler",
    code: Code.fromInline("export const handler = async () => ({ batchItemFailures: [] });"),
    timeout: Duration.seconds(10),
  });
  new ServiceQueue(serviceStack, "Queue", {
    service: "kitchen",
    topic: busStack.topic,
    events: ["order.created", "ingredients.reserved"],
    consumer,
  });
  bus = Template.fromStack(busStack);
  service = Template.fromStack(serviceStack);
}, 60_000);

/** Colas de consumidor: las que tienen DLQ (las DLQ no tienen RedrivePolicy). */
function consumerQueues(template: Template) {
  return Object.values(
    template.findResources("AWS::SQS::Queue", {
      Properties: { RedrivePolicy: Match.anyValue() },
    }),
  ) as { Properties: { VisibilityTimeout: number } }[];
}

describe("EventBusStack", () => {
  it("crea un solo topic y no conoce a los servicios", () => {
    bus.resourceCountIs("AWS::SNS::Topic", 1);
    bus.resourceCountIs("AWS::SNS::Subscription", 0);
    bus.resourceCountIs("AWS::SQS::Queue", 0);
  });
});

describe("ServiceQueue", () => {
  it("el visibility timeout de cada cola de consumidor supera la antigüedad mínima del barrido", () => {
    const queues = consumerQueues(service);
    expect(queues.length).toBeGreaterThan(0);
    for (const queue of queues) {
      expect(queue.Properties.VisibilityTimeout).toBeGreaterThan(SWEEP_MIN_AGE_SECONDS);
    }
  });

  it("usa 6 veces el timeout de la Lambda y DLQ con maxReceiveCount 3", () => {
    service.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 60,
      RedrivePolicy: { maxReceiveCount: 3 },
    });
  });

  it("suscribe la cola con raw delivery y filtro por tipo, en el stack del servicio", () => {
    service.hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "sqs",
      RawMessageDelivery: true,
      FilterPolicy: { type: ["order.created", "ingredients.reserved"] },
    });
  });

  it("conecta el consumidor con reportBatchItemFailures", () => {
    service.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
  });

  it("alarma si la DLQ recibe mensajes", () => {
    service.hasResourceProperties("AWS::CloudWatch::Alarm", {
      MetricName: "ApproximateNumberOfMessagesVisible",
      Threshold: 1,
      ComparisonOperator: "GreaterThanOrEqualToThreshold",
    });
  });

  it("rechaza un consumidor sin timeout explícito", () => {
    const stack = new Stack(new App(), "NoTimeout");
    const consumer = new LambdaFunction(stack, "Consumer", {
      runtime: Runtime.NODEJS_24_X,
      handler: "index.handler",
      code: Code.fromInline("export const handler = async () => ({});"),
    });
    const topic = new EventBusStack(new App(), "Bus").topic;
    expect(
      () => new ServiceQueue(stack, "Queue", { service: "kitchen", topic, events: [], consumer }),
    ).toThrow("timeout explícito");
  });
});
