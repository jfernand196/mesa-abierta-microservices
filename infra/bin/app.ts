import { App, Tags } from "aws-cdk-lib";
import { ApiStack } from "../lib/api-stack";
import { REGION } from "../lib/config";
import { DashboardStack } from "../lib/dashboard-stack";
import { EventBusStack } from "../lib/event-bus-stack";
import { KitchenStack } from "../lib/kitchen-stack";
import { MarketStack } from "../lib/market-stack";
import { OrdersStack } from "../lib/orders-stack";
import { WarehouseStack } from "../lib/warehouse-stack";

const app = new App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION };

const { api } = new ApiStack(app, "FreeLunchApi", { env });
// Los stacks de servicio reciben el topic cuando publican o consumen eventos.
const { topic } = new EventBusStack(app, "FreeLunchEvents", { env });

new OrdersStack(app, "FreeLunchOrders", { env, api, topic });
new KitchenStack(app, "FreeLunchKitchen", { env, api, topic });
new WarehouseStack(app, "FreeLunchWarehouse", { env, api, topic });
new MarketStack(app, "FreeLunchMarket", { env, api, topic });
new DashboardStack(app, "FreeLunchDashboard", { env, api, topic });

Tags.of(app).add("project", "alegra-free-lunch");
