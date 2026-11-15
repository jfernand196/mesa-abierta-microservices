import { App, Tags } from "aws-cdk-lib";
import path from "node:path";
import { AiStack } from "../lib/ai-stack";
import { ApiStack } from "../lib/api-stack";
import { REGION } from "../lib/config";
import { DashboardStack } from "../lib/dashboard-stack";
import { EventBusStack } from "../lib/event-bus-stack";
import { KitchenStack } from "../lib/kitchen-stack";
import { MarketStack } from "../lib/market-stack";
import { OrdersStack } from "../lib/orders-stack";
import { WarehouseStack } from "../lib/warehouse-stack";
import { WebStack } from "../lib/web-stack";

const app = new App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION };

// El dashboard no depende de la API en CDK (su URL va en el build); la API sí usa el dominio de
// CloudFront para el CORS, así que el stack web va primero.
const { distribution } = new WebStack(app, "FreeLunchWeb", {
  env,
  distPath: path.resolve(import.meta.dirname, "../../web/dist"),
});
const { api } = new ApiStack(app, "FreeLunchApi", {
  env,
  allowedOrigins: [`https://${distribution.distributionDomainName}`],
});
// Los stacks de servicio reciben el topic cuando publican o consumen eventos.
const { topic } = new EventBusStack(app, "FreeLunchEvents", { env });

new OrdersStack(app, "FreeLunchOrders", { env, api, topic });
new KitchenStack(app, "FreeLunchKitchen", { env, api, topic });
new WarehouseStack(app, "FreeLunchWarehouse", { env, api, topic });
new MarketStack(app, "FreeLunchMarket", { env, api, topic });
new DashboardStack(app, "FreeLunchDashboard", { env, api, topic });
// Sin topic: la IA no publica ni consume eventos; lee por la API de los servicios (ADR-14).
new AiStack(app, "FreeLunchAi", { env, api });

Tags.of(app).add("project", "alegra-free-lunch");
