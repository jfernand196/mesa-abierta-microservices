---
name: nuevo-servicio
description: Procedimiento para agregar un microservicio al monorepo (carpetas, workspace, migración, schema y rol, contraseña en SSM, stack de CDK, cola SQS, consumidor idempotente, tests y despliegue con confirmación). Úsala cuando haya que crear un servicio nuevo en services/ (p. ej. kitchen, warehouse, market, dashboard) o cuando falte alguna de estas piezas en uno existente. No sirve para agregar un endpoint a un servicio que ya existe.
---

# Nuevo servicio

Referencia viva: `services/orders` e `infra/lib/orders-stack.ts`. Diseño: `docs/PLANNING.md` (§3.2 eventos por servicio, §4.3 modelo, §4.4 contrato, §5 robustez). Convenciones: `CLAUDE.md`. `<svc>` es el nombre corto (`kitchen`, `warehouse`…).

> **Pendiente del día 2:** el paso 6 (colas y consumidores) y el uso de `shared/db` (hoy solo `getPool` para lecturas, sin transacciones) se actualizan con el primer consumidor real del día 2. Hasta entonces, no los tomes como un patrón probado.

1. **Carpetas**: `services/<svc>/src/{domain,infra,handlers}` y `services/<svc>/test`. El dominio no importa `pg`, `@aws-sdk/*`, `infra` ni `handlers` (ESLint lo bloquea). Los handlers se escriben como fábrica con dependencias inyectadas (`createListOrdersHandler`) y exportan `handler` ya cableado.
2. **Workspace**: `services/<svc>/package.json` con `"name": "@alegra-free-lunch/<svc>"`, `"private": true` y `"type": "module"`. Después, `npm install -w services/<svc> @alegra-free-lunch/shared@0.0.0` y `npm install -D -w services/<svc> @types/aws-lambda`. Las respuestas HTTP usan `jsonResponse` y `errorResponse` de `shared`.
3. **Migración nueva** en `db/migrations/<YYYYMMDDHHMMSS>_<svc>_schema.sql`, con `-- migrate:up` / `-- migrate:down`. **Nunca edites una migración aplicada.** Copia el patrón de `20261113000000_initial_schema.sql`:
   - `CREATE ROLE <svc>_service NOLOGIN` y `ALTER ROLE … SET search_path = <svc>`.
   - Schema y tablas de §4.3, con `<svc>.processed_messages`.
   - `REVOKE ALL ON SCHEMA <svc> FROM PUBLIC`, y para el rol: `USAGE` sobre el schema; `SELECT, INSERT, UPDATE` sobre tablas y `USAGE, SELECT` sobre secuencias; los mismos permisos en `ALTER DEFAULT PRIVILEGES`. Sin `CREATE` ni `DELETE`.
   - Prueba `up`, `down` y otra vez `up` en PGlite antes de aplicarla. Solo se aplica en Neon (`npm run db:migrate -- migrate`) **con mi confirmación**.
4. **Contraseña**: agrega `<svc>_service` al mapa `ROLES` de `scripts/db-set-role-passwords.mjs`. Yo genero la contraseña, la guardo en SSM como `/alegra-free-lunch/db/<svc>-password` (SecureString) y corro `npm run db:set-passwords`. Nunca la escribas en archivos.
5. **CDK**: agrega `<svc>` a `ServiceName` en `infra/lib/config.ts`. Crea `infra/lib/<svc>-stack.ts` con `ServiceFunction` (`service`, `handler`) y una `HttpRoute` en el stack del servicio, que recibe `api` (así depende de `ApiStack` y no al revés). Regístralo en `infra/bin/app.ts`. No pases opciones nuevas a `ServiceFunction` si un solo servicio las necesita.
6. **Cola y consumidor** (aún no existen en el repo: la primera implementación es del día 2; cuando exista, sigue ese patrón y actualiza este paso):
   - Cola SQS propia suscrita al topic SNS con un filtro solo para los eventos de §3.2, con DLQ (`maxReceiveCount: 3`) y visibility timeout de 6× el timeout de la Lambda.
   - El consumidor valida cada mensaje, registra `INSERT INTO <svc>.processed_messages … ON CONFLICT DO NOTHING` en la misma transacción que el efecto, y usa `reportBatchItemFailures`.
7. **Tests**: dominio y handler en `services/<svc>/test`; aserciones de CDK en `infra/test/stacks.test.ts`, con runtime, IAM (solo `ssm:GetParameter` sobre su contraseña) y rutas.
8. **Cierre**: `npm run check` y `npm run lockfile:check`. Después `npm run cdk -- diff`, y muéstrame el diff. `cdk deploy` solo con mi confirmación. Si el servicio cambia el diseño, registra un ADR en `docs/PLANNING.md`.
