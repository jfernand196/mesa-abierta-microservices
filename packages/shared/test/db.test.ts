import { describe, expect, it } from "vitest";
import { readDbConfig } from "../src/db/pool";

const valid = {
  DB_HOST: "ep-example-123-pooler.us-east-1.aws.neon.tech",
  DB_NAME: "neondb",
  DB_USER: "orders_service",
  DB_PASSWORD_PARAM: "/alegra-free-lunch/db/orders-password",
};

describe("readDbConfig", () => {
  it("lee la configuración completa", () => {
    expect(readDbConfig(valid)).toEqual({
      host: valid.DB_HOST,
      database: "neondb",
      user: "orders_service",
      passwordParameter: valid.DB_PASSWORD_PARAM,
    });
  });

  it("falla si falta una variable", () => {
    expect(() => readDbConfig({ ...valid, DB_USER: " " })).toThrow("DB_USER");
  });

  it("rechaza el host directo de Neon", () => {
    expect(() =>
      readDbConfig({ ...valid, DB_HOST: "ep-example-123.us-east-1.aws.neon.tech" }),
    ).toThrow("-pooler");
  });

  it("rechaza un parámetro de SSM sin ruta", () => {
    expect(() => readDbConfig({ ...valid, DB_PASSWORD_PARAM: "orders-password" })).toThrow("SSM");
  });
});
