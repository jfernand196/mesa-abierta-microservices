import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import { ApiStack } from "../lib/api-stack";
import { EventBusStack } from "../lib/event-bus-stack";
import { KitchenStack } from "../lib/kitchen-stack";
import { OrdersStack } from "../lib/orders-stack";
import { OUTBOX_SWEEP_CRON } from "../lib/outbox-sweep";

let api: Template;
let orders: Template;
let kitchen: Template;

beforeAll(() => {
  const app = new App();
  const env = { account: "123456789012", region: "us-east-1" };
  const apiStack = new ApiStack(app, "Api", { env });
  const busStack = new EventBusStack(app, "Events", { env });
  const ordersStack = new OrdersStack(app, "Orders", {
    env,
    api: apiStack.api,
    topic: busStack.topic,
  });
  const kitchenStack = new KitchenStack(app, "Kitchen", {
    env,
    api: apiStack.api,
    topic: busStack.topic,
  });
  api = Template.fromStack(apiStack);
  orders = Template.fromStack(ordersStack);
  kitchen = Template.fromStack(kitchenStack);
  // Empaqueta con esbuild cada Lambda de los stacks: con la suite en paralelo pasa de 60 s.
}, 180_000);

interface Statement {
  Action: string | string[];
  Resource: unknown;
}

function statements(template: Template): Statement[] {
  return Object.values(template.findResources("AWS::IAM::Policy")).flatMap(
    (policy) =>
      (policy as { Properties: { PolicyDocument: { Statement: Statement[] } } }).Properties
        .PolicyDocument.Statement,
  );
}

const actionsOf = (list: Statement[]) => list.flatMap((s) => [s.Action].flat());

describe("ApiStack", () => {
  it("crea una HTTP API con throttling en el stage $default", () => {
    api.resourceCountIs("AWS::ApiGatewayV2::Api", 1);
    api.hasResourceProperties("AWS::ApiGatewayV2::Stage", {
      StageName: "$default",
      AutoDeploy: true,
      DefaultRouteSettings: { ThrottlingRateLimit: 20, ThrottlingBurstLimit: 50 },
    });
  });
});

describe("OrdersStack: Lambdas", () => {
  it("crea list, create, consumidor y sweep en ARM con Node 24, el rol orders_service y el topic", () => {
    orders.resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      {
        Runtime: "nodejs24.x",
        Architectures: ["arm64"],
        Environment: {
          Variables: Match.objectLike({
            DB_USER: "orders_service",
            DB_NAME: "neondb",
            DB_PASSWORD_PARAM: "/alegra-free-lunch/db/orders-password",
            EVENTS_TOPIC_ARN: Match.anyValue(),
          }),
        },
      },
      4,
    );
  });

  it("no pone la contraseña ni la URL directa en el template", () => {
    const json = JSON.stringify(orders.toJSON());
    expect(json).not.toContain("direct-url");
    expect(json).not.toMatch(/PASSWORD"\s*:\s*"/);
  });
});

describe("OrdersStack: permisos", () => {
  it("solo concede la contraseña de orders, publicar, invocar el barrido y consumir su cola", () => {
    const actions = new Set(actionsOf(statements(orders)));
    expect([...actions].sort()).toEqual([
      "lambda:InvokeFunction",
      "sns:Publish",
      "sqs:ChangeMessageVisibility",
      "sqs:DeleteMessage",
      "sqs:GetQueueAttributes",
      "sqs:GetQueueUrl",
      "sqs:ReceiveMessage",
      "ssm:GetParameter",
    ]);
  });

  it("ssm:GetParameter solo sobre la contraseña de orders, sin historial ni listados", () => {
    const ssm = statements(orders).filter((s) => actionsOf([s]).some((a) => a.startsWith("ssm:")));
    expect(ssm).toHaveLength(4);
    for (const statement of ssm) {
      expect(statement.Action).toBe("ssm:GetParameter");
      expect(JSON.stringify(statement.Resource)).toContain(
        ":parameter/alegra-free-lunch/db/orders-password",
      );
      expect(JSON.stringify(statement.Resource)).not.toMatch(/kitchen|warehouse|market|direct-url/);
    }
  });

  it("sns:Publish solo sobre el topic de eventos", () => {
    const sns = statements(orders).filter((s) => actionsOf([s]).includes("sns:Publish"));
    expect(sns).toHaveLength(4);
    for (const statement of sns) {
      expect(statement.Action).toBe("sns:Publish");
      expect(JSON.stringify(statement.Resource)).toContain("EventsD32975C2");
    }
  });

  it("los permisos de SQS apuntan solo a la cola de orders, no a su DLQ (ADR-11)", () => {
    const sqs = statements(orders).filter((s) => actionsOf([s]).some((a) => a.startsWith("sqs:")));
    expect(sqs).toHaveLength(1);
    expect(sqs[0]?.Resource).toEqual({
      "Fn::GetAtt": [expect.stringMatching(/^EventsQueue/), "Arn"],
    });
  });
});

describe("OrdersStack: cola", () => {
  it("suscribe su cola al topic solo con los cambios de estado de la orden (§3.2)", () => {
    orders.resourceCountIs("AWS::SNS::Subscription", 1);
    orders.hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "sqs",
      RawMessageDelivery: true,
      FilterPolicy: {
        type: [
          "order.recipe_assigned",
          "ingredients.missing",
          "order.preparing",
          "order.delivered",
        ],
      },
    });
  });

  it("consume con reportBatchItemFailures y DLQ tras 3 recepciones", () => {
    orders.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
    orders.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 60,
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 3 }),
    });
  });
});

describe("OrdersStack: rutas y barrido", () => {
  it("expone GET y POST /orders", () => {
    orders.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /orders" });
    orders.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "POST /orders" });
  });

  it("programa el barrido de respaldo cada hora en el minuto 0 (ADR-11)", () => {
    expect(OUTBOX_SWEEP_CRON).toBe("cron(0 * * * ? *)");
    orders.hasResourceProperties("AWS::Scheduler::Schedule", {
      ScheduleExpression: OUTBOX_SWEEP_CRON,
      State: "ENABLED",
      Target: { Arn: { "Fn::GetAtt": [Match.stringLikeRegexp("^OutboxSweepFunction"), "Arn"] } },
    });
  });
});

describe("KitchenStack: Lambdas", () => {
  it("crea consumidor, list y sweep en ARM con Node 24, el rol kitchen_service y el topic", () => {
    kitchen.resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      {
        Runtime: "nodejs24.x",
        Architectures: ["arm64"],
        Environment: {
          Variables: Match.objectLike({
            DB_USER: "kitchen_service",
            DB_PASSWORD_PARAM: "/alegra-free-lunch/db/kitchen-password",
            EVENTS_TOPIC_ARN: Match.anyValue(),
          }),
        },
      },
      3,
    );
  });
});

describe("KitchenStack: permisos", () => {
  it("solo concede su contraseña, publicar, consumir su cola e invocar el barrido", () => {
    const actions = new Set(actionsOf(statements(kitchen)));
    expect([...actions].sort()).toEqual([
      "lambda:InvokeFunction",
      "sns:Publish",
      "sqs:ChangeMessageVisibility",
      "sqs:DeleteMessage",
      "sqs:GetQueueAttributes",
      "sqs:GetQueueUrl",
      "sqs:ReceiveMessage",
      "ssm:GetParameter",
    ]);
  });

  it("ssm:GetParameter solo sobre la contraseña de kitchen", () => {
    const ssm = statements(kitchen).filter((s) => actionsOf([s]).some((a) => a.startsWith("ssm:")));
    expect(ssm).toHaveLength(3);
    for (const statement of ssm) {
      expect(JSON.stringify(statement.Resource)).toContain(
        ":parameter/alegra-free-lunch/db/kitchen-password",
      );
    }
  });

  it("los permisos de SQS apuntan solo a la cola de kitchen, no a su DLQ (ADR-11)", () => {
    const sqs = statements(kitchen).filter((s) => actionsOf([s]).some((a) => a.startsWith("sqs:")));
    expect(sqs).toHaveLength(1);
    expect(sqs[0]?.Resource).toEqual({
      "Fn::GetAtt": [expect.stringMatching(/^EventsQueue/), "Arn"],
    });
  });
});

describe("KitchenStack: cola, ruta y barrido", () => {
  it("suscribe su cola al topic solo con order.created e ingredients.reserved (§3.2)", () => {
    kitchen.resourceCountIs("AWS::SNS::Subscription", 1);
    kitchen.hasResourceProperties("AWS::SNS::Subscription", {
      Protocol: "sqs",
      RawMessageDelivery: true,
      FilterPolicy: { type: ["order.created", "ingredients.reserved"] },
    });
  });

  it("consume con reportBatchItemFailures y DLQ tras 3 recepciones", () => {
    kitchen.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
    });
    kitchen.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 60,
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 3 }),
    });
  });

  it("expone GET /recipes y programa el barrido cada hora", () => {
    kitchen.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /recipes" });
    kitchen.hasResourceProperties("AWS::Scheduler::Schedule", {
      ScheduleExpression: OUTBOX_SWEEP_CRON,
    });
  });
});
