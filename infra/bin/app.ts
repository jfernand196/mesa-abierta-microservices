import { App, Tags } from "aws-cdk-lib";
import { ApiStack } from "../lib/api-stack";
import { dbConfig, REGION } from "../lib/config";
import { OrdersStack } from "../lib/orders-stack";

const app = new App();
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: REGION };

const { api } = new ApiStack(app, "FreeLunchApi", { env });

new OrdersStack(app, "FreeLunchOrders", {
  env,
  api,
  db: {
    pooledHostParameter: dbConfig.pooledHostParameter,
    database: dbConfig.database,
    passwordParameter: dbConfig.passwordParameter("orders"),
  },
});

Tags.of(app).add("project", "alegra-free-lunch");
