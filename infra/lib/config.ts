// Región única: la misma del proyecto de Neon, para minimizar latencia (PLANNING §4.2).
export const REGION = "us-east-1";

/** Servicios con schema y rol propios en PostgreSQL (`<service>_service`). */
export type ServiceName = "orders" | "kitchen" | "warehouse" | "market" | "dashboard";

const SSM_PREFIX = "/alegra-free-lunch/db";

export const dbConfig = {
  pooledHostParameter: `${SSM_PREFIX}/pooled-host`,
  database: "neondb",
  passwordParameter: (service: ServiceName) => `${SSM_PREFIX}/${service}-password`,
};
