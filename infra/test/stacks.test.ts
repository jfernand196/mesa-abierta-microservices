import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AiStack } from "../lib/ai-stack";
import { ApiStack } from "../lib/api-stack";
import { DashboardStack } from "../lib/dashboard-stack";
import { EventBusStack } from "../lib/event-bus-stack";
import { KitchenStack } from "../lib/kitchen-stack";
import { MarketStack } from "../lib/market-stack";
import { OrdersStack } from "../lib/orders-stack";
import { OUTBOX_SWEEP_CRON } from "../lib/outbox-sweep";
import { WarehouseStack } from "../lib/warehouse-stack";
import { WebStack } from "../lib/web-stack";

let api: Template;
let orders: Template;
let kitchen: Template;
let warehouse: Template;
let market: Template;
let dashboard: Template;
let web: Template;
let ai: Template;

beforeAll(() => {
  const app = new App();
  const env = { account: "123456789012", region: "us-east-1" };
  // Build falso del dashboard: el stack solo exige que exista index.html.
  const distPath = fs.mkdtempSync(path.join(os.tmpdir(), "web-dist-"));
  fs.writeFileSync(path.join(distPath, "index.html"), "<!doctype html>");
  const webStack = new WebStack(app, "Web", { env, distPath });
  const apiStack = new ApiStack(app, "Api", {
    env,
    allowedOrigins: [`https://${webStack.distribution.distributionDomainName}`],
  });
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
  // Todos los stacks antes del primer fromStack: después de sintetizar no se puede agregar más.
  const props = { env, api: apiStack.api, topic: busStack.topic };
  const warehouseStack = new WarehouseStack(app, "Warehouse", props);
  const marketStack = new MarketStack(app, "Market", props);
  const dashboardStack = new DashboardStack(app, "Dashboard", props);
  const aiStack = new AiStack(app, "Ai", { env, api: apiStack.api });
  api = Template.fromStack(apiStack);
  orders = Template.fromStack(ordersStack);
  kitchen = Template.fromStack(kitchenStack);
  warehouse = Template.fromStack(warehouseStack);
  market = Template.fromStack(marketStack);
  dashboard = Template.fromStack(dashboardStack);
  web = Template.fromStack(webStack);
  ai = Template.fromStack(aiStack);
  // Empaqueta con esbuild cada Lambda de los stacks: con la suite en paralelo pasa de 60 s.
}, 300_000);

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

  it("CORS solo para el dominio de CloudFront del dashboard: GET y POST con content-type", () => {
    api.hasResourceProperties("AWS::ApiGatewayV2::Api", {
      CorsConfiguration: {
        AllowOrigins: [{ "Fn::Join": ["", ["https://", { "Fn::ImportValue": Match.anyValue() }]] }],
        AllowMethods: ["GET", "POST"],
        AllowHeaders: ["content-type"],
        MaxAge: 86400,
      },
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

  it("consume con reportBatchItemFailures, máximo 2 a la vez y DLQ tras 3 recepciones", () => {
    orders.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
      ScalingConfig: { MaximumConcurrency: 2 },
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

  it("consume con reportBatchItemFailures, máximo 2 a la vez y DLQ tras 3 recepciones", () => {
    kitchen.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
      ScalingConfig: { MaximumConcurrency: 2 },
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

/** Permisos comunes de un servicio que publica, consume su cola y tiene barrido programado. */
const CONSUMER_ACTIONS = [
  "lambda:InvokeFunction",
  "sns:Publish",
  "sqs:ChangeMessageVisibility",
  "sqs:DeleteMessage",
  "sqs:GetQueueAttributes",
  "sqs:GetQueueUrl",
  "sqs:ReceiveMessage",
  "ssm:GetParameter",
];

describe.each([
  ["WarehouseStack", () => warehouse, "warehouse"],
  ["MarketStack", () => market, "market"],
] as const)("%s: Lambdas y permisos", (_name, template, service) => {
  it(`crea consumidor, list y sweep en ARM con Node 24, el rol ${service}_service y el topic`, () => {
    template().resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      {
        Runtime: "nodejs24.x",
        Architectures: ["arm64"],
        Environment: {
          Variables: Match.objectLike({
            DB_USER: `${service}_service`,
            DB_PASSWORD_PARAM: `/alegra-free-lunch/db/${service}-password`,
            EVENTS_TOPIC_ARN: Match.anyValue(),
          }),
        },
      },
      3,
    );
  });

  it("solo concede su contraseña, publicar, consumir su cola e invocar el barrido", () => {
    expect([...new Set(actionsOf(statements(template())))].sort()).toEqual(CONSUMER_ACTIONS);
  });

  it(`ssm:GetParameter solo sobre la contraseña de ${service}`, () => {
    const ssm = statements(template()).filter((s) =>
      actionsOf([s]).some((a) => a.startsWith("ssm:")),
    );
    expect(ssm).toHaveLength(3);
    for (const statement of ssm) {
      expect(statement.Action).toBe("ssm:GetParameter");
      expect(JSON.stringify(statement.Resource)).toContain(
        `:parameter/alegra-free-lunch/db/${service}-password`,
      );
    }
  });

  it(`los permisos de SQS apuntan solo a la cola de ${service}, no a su DLQ (ADR-11)`, () => {
    const sqs = statements(template()).filter((s) =>
      actionsOf([s]).some((a) => a.startsWith("sqs:")),
    );
    expect(sqs).toHaveLength(1);
    expect(sqs[0]?.Resource).toEqual({
      "Fn::GetAtt": [expect.stringMatching(/^EventsQueue/), "Arn"],
    });
  });

  it("programa el barrido de respaldo cada hora", () => {
    template().hasResourceProperties("AWS::Scheduler::Schedule", {
      ScheduleExpression: OUTBOX_SWEEP_CRON,
    });
  });
});

describe("WarehouseStack: cola y ruta", () => {
  it("suscribe su cola solo con ingredients.requested e ingredients.purchased (§3.2)", () => {
    warehouse.resourceCountIs("AWS::SNS::Subscription", 1);
    warehouse.hasResourceProperties("AWS::SNS::Subscription", {
      RawMessageDelivery: true,
      FilterPolicy: { type: ["ingredients.requested", "ingredients.purchased"] },
    });
  });

  it("consume con los valores por defecto: 10 mensajes, 10 s, máximo 2 a la vez y DLQ tras 3", () => {
    warehouse.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
      ScalingConfig: { MaximumConcurrency: 2 },
    });
    warehouse.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 60,
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 3 }),
    });
  });

  it("expone GET /inventory", () => {
    warehouse.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /inventory" });
  });
});

describe("MarketStack: compras en la plaza (ADR-11)", () => {
  it("suscribe su cola solo con ingredients.missing (§3.2)", () => {
    market.resourceCountIs("AWS::SNS::Subscription", 1);
    market.hasResourceProperties("AWS::SNS::Subscription", {
      RawMessageDelivery: true,
      FilterPolicy: { type: ["ingredients.missing"] },
    });
  });

  it("el consumidor tiene 30 s; las demás Lambdas conservan 10 s", () => {
    market.resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      { Environment: { Variables: Match.objectLike({ DB_USER: "market_service" }) }, Timeout: 30 },
      1,
    );
    market.resourcePropertiesCountIs("AWS::Lambda::Function", { Timeout: 10 }, 2);
  });

  it("un mensaje por invocación, máximo 5 invocaciones a la vez (ADR-13)", () => {
    market.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 1,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
      ScalingConfig: { MaximumConcurrency: 5 },
    });
  });

  it("visibility timeout de 180 s (6 × 30 s) y DLQ tras 20 recepciones", () => {
    market.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 180,
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 20 }),
    });
  });

  it("expone GET /purchases", () => {
    market.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /purchases" });
  });
});

describe("DashboardStack: proyección de lectura (ADR-10)", () => {
  it("crea consumidor y los dos GET en ARM con Node 24 y el rol dashboard_service, sin topic", () => {
    dashboard.resourceCountIs("AWS::Lambda::Function", 3);
    dashboard.resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      {
        Runtime: "nodejs24.x",
        Architectures: ["arm64"],
        Environment: {
          Variables: Match.objectLike({
            DB_USER: "dashboard_service",
            DB_PASSWORD_PARAM: "/alegra-free-lunch/db/dashboard-password",
            EVENTS_TOPIC_ARN: Match.absent(),
          }),
        },
      },
      3,
    );
  });

  it("solo concede su contraseña y consumir su cola: no publica ni tiene barrido", () => {
    expect([...new Set(actionsOf(statements(dashboard)))].sort()).toEqual([
      "sqs:ChangeMessageVisibility",
      "sqs:DeleteMessage",
      "sqs:GetQueueAttributes",
      "sqs:GetQueueUrl",
      "sqs:ReceiveMessage",
      "ssm:GetParameter",
    ]);
    dashboard.resourceCountIs("AWS::Scheduler::Schedule", 0);
  });

  it("ssm:GetParameter solo sobre la contraseña de dashboard", () => {
    const ssm = statements(dashboard).filter((s) =>
      actionsOf([s]).some((a) => a.startsWith("ssm:")),
    );
    expect(ssm).toHaveLength(3);
    for (const statement of ssm) {
      expect(JSON.stringify(statement.Resource)).toContain(
        ":parameter/alegra-free-lunch/db/dashboard-password",
      );
    }
  });

  it("los permisos de SQS apuntan solo a la cola de dashboard, no a su DLQ (ADR-11)", () => {
    const sqs = statements(dashboard).filter((s) =>
      actionsOf([s]).some((a) => a.startsWith("sqs:")),
    );
    expect(sqs).toHaveLength(1);
    expect(sqs[0]?.Resource).toEqual({
      "Fn::GetAtt": [expect.stringMatching(/^EventsQueue/), "Arn"],
    });
  });
});

describe("DashboardStack: cola y ruta", () => {
  it("suscribe su cola con los eventos de §3.2 y consume con los valores por defecto", () => {
    dashboard.resourceCountIs("AWS::SNS::Subscription", 1);
    dashboard.hasResourceProperties("AWS::SNS::Subscription", {
      RawMessageDelivery: true,
      FilterPolicy: {
        type: [
          "order.created",
          "order.recipe_assigned",
          "order.preparing",
          "order.delivered",
          "ingredients.reserved",
          "ingredients.missing",
          "ingredients.purchased",
        ],
      },
    });
    dashboard.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      BatchSize: 10,
      FunctionResponseTypes: ["ReportBatchItemFailures"],
      ScalingConfig: { MaximumConcurrency: 2 },
    });
    dashboard.hasResourceProperties("AWS::SQS::Queue", {
      VisibilityTimeout: 60,
      RedrivePolicy: Match.objectLike({ maxReceiveCount: 3 }),
    });
  });

  it("expone GET /dashboard y GET /dashboard/orders/summary", () => {
    dashboard.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "GET /dashboard" });
    dashboard.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: "GET /dashboard/orders/summary",
    });
  });
});

describe("AiStack: asistente con borradores en DynamoDB (ADR-15)", () => {
  it("tabla on-demand con TTL en expiresAt", () => {
    ai.hasResourceProperties("AWS::DynamoDB::GlobalTable", {
      BillingMode: "PAY_PER_REQUEST",
      TimeToLiveSpecification: { AttributeName: "expiresAt", Enabled: true },
    });
  });

  it("Lambdas sin PostgreSQL, con 29 s para el agente y la URL de la API de los servicios", () => {
    ai.resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      {
        Runtime: "nodejs24.x",
        Timeout: 29,
        Environment: {
          Variables: Match.objectLike({
            SERVICES_API_URL: Match.anyValue(),
            DB_USER: Match.absent(),
          }),
        },
      },
      2,
    );
  });

  it("solo ask usa el modelo: Gemini por defecto con su lista de modelos (ADR-16)", () => {
    ai.resourcePropertiesCountIs(
      "AWS::Lambda::Function",
      {
        Environment: {
          Variables: Match.objectLike({
            LLM_PROVIDER: "gemini",
            GEMINI_API_KEY_PARAM: "/alegra-free-lunch/ai/gemini-api-key",
            GEMINI_MODELS: "gemini-3.5-flash-lite,gemini-3-flash-preview",
            GEMINI_THINKING_LEVEL: "minimal",
            ANTHROPIC_API_KEY_PARAM: Match.absent(),
          }),
        },
      },
      1,
    );
  });

  it("solo escribe en su tabla y solo lee la API key de Gemini", () => {
    expect([...new Set(actionsOf(statements(ai)))].sort()).toEqual([
      "dynamodb:PutItem",
      "dynamodb:UpdateItem",
      "ssm:GetParameter",
    ]);
    const ssm = statements(ai).filter((s) => actionsOf([s]).includes("ssm:GetParameter"));
    expect(ssm).toHaveLength(1);
    expect(JSON.stringify(ssm[0]?.Resource)).toContain(
      ":parameter/alegra-free-lunch/ai/gemini-api-key",
    );
  });

  it("expone POST /ai/ask y POST /ai/drafts/{id}/confirm", () => {
    ai.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "POST /ai/ask" });
    ai.hasResourceProperties("AWS::ApiGatewayV2::Route", {
      RouteKey: "POST /ai/drafts/{id}/confirm",
    });
  });
});

describe("WebStack: dashboard en S3 + CloudFront", () => {
  it("bucket privado, solo por HTTPS, servido por CloudFront con OAC y cabeceras de seguridad", () => {
    web.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    web.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
    web.hasResourceProperties("AWS::CloudFront::Distribution", {
      DistributionConfig: Match.objectLike({
        DefaultRootObject: "index.html",
        DefaultCacheBehavior: Match.objectLike({
          ViewerProtocolPolicy: "redirect-to-https",
          ResponseHeadersPolicyId: Match.anyValue(),
        }),
      }),
    });
  });

  it("sin build del dashboard falla con un mensaje claro", () => {
    const app = new App();
    expect(() => new WebStack(app, "NoBuild", { distPath: os.tmpdir() + "/no-existe" })).toThrow(
      /npm run build:web/,
    );
  });
});
