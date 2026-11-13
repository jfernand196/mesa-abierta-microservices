/**
 * Servicios con schema y rol propios en PostgreSQL: el schema se llama igual que el servicio
 * y el rol es `<service>_service`.
 */
export type ServiceName = "orders" | "kitchen" | "warehouse" | "market" | "dashboard";
