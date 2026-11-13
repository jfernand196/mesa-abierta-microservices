export const hello = (name: string): string => `Hola, ${name}`;

export { createPool, getPool, readDbConfig, type DbConfig } from "./db";
