# CLAUDE.md

Convenciones técnicas del proyecto. El diseño completo y las decisiones están en `docs/PLANNING.md`.

## Stack

- Node.js + TypeScript estricto: TypeScript 6, no TS 7 (ver ADR-08)
- AWS Lambda, SNS + SQS (fan-out), PostgreSQL en Neon, AWS CDK en TypeScript
- Vitest para tests, ESLint (typescript-eslint con tipos) y Prettier
- **Prohibido** Express, Nest.js o cualquier framework HTTP: handlers de Lambda en TypeScript puro

## Estructura del monorepo

- `packages/` — código compartido (`shared`: tipos de eventos, logger, cliente de DB, errores)
- `services/` — un microservicio por carpeta (`orders`, `kitchen`, `warehouse`, `market`, `dashboard`, `ai`)
- `infra/` — AWS CDK, un stack por servicio
- `web/` — dashboard (React + Vite)
- `docs/` — planning y anexos (`AI.md`)
- `db/migrations/` — SQL por schema
- `scripts/` — migraciones, build del dashboard, E2E, carga, integración y limpieza de datos
- `.claude/` — permisos y skills del proyecto

## Reglas

- Ejecuta siempre los comandos desde la raíz del repo.
- Corre `npm run check:fast` (lockfile, formato, lint, typecheck y tests unitarios, sin los de CDK) antes de cada commit. No filtres su salida con `grep`, `head` ni `tail` antes de decidir un commit: lee el resultado completo y el código de salida (un filtro puede ocultar un fallo). `npm run check` (todo, con los tests de CDK) lo corre la CI; no lo corras en local antes de un deploy: haz push, saca el `cdk diff` mientras la CI corre y despliega solo si la CI del último commit está en verde.
- Código nuevo: escribe solo el test del caso normal y el del caso borde más importante; el resto de la cobertura queda para la fase de calidad.
- Commits pequeños con conventional commits (`feat:`, `fix:`, `refactor:`, `chore:`, `docs:`, `test:`, `ci:`).
- Dependencias con `npm install`, nunca editando `package.json` a mano.
- Después de cualquier cambio de dependencias, corre `npm run lockfile:check` antes del commit. npm en Windows poda del lockfile dependencias de otras plataformas y `npm ci` falla en CI (Linux); si falla, regenera borrando `node_modules` y `package-lock.json` y corriendo `npm install`.
- Cada servicio separa `src/domain` (reglas puras, sin AWS) de `src/infra` (SQS, SNS, PostgreSQL); los handlers van en `src/handlers` y los tests en `test/`.
- Los servicios solo se comunican por eventos; ninguno lee el schema de otro. Única excepción: `ai` lee por las APIs HTTP de dashboard, market y kitchen (ADR-14), nunca por un schema.
- Nunca publiques directo a SNS: todo evento sale por el outbox (`transactWithOutbox` o `processOnce`, que lo escriben en la misma transacción que el trabajo) y lo publica `shared`.
- Todo consumidor de SQS es idempotente (`processed_messages`).
- Valida toda entrada externa (requests, mensajes de SQS, respuestas de la plaza) antes de usarla.
- Secretos solo en SSM Parameter Store, nunca en el repo ni en archivos `.env` versionados.
- No ejecutes `cdk deploy`, `cdk destroy` ni cambios en Neon sin pedirme confirmación.
- Las decisiones que cambien el planning se registran como ADR en `docs/PLANNING.md`.
- SOLID, DRY y clean code con la regla de tres: no abstraigas nada que hoy no se repita o no se vaya a repetir en la tarea siguiente; duplicar dos veces es aceptable, a la tercera se extrae a `packages/shared` o a una construcción de CDK.
