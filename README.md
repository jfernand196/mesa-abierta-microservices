# Restaurant Order System — Event-Driven Serverless Microservices 🍽️

Event-driven microservices system (AWS Lambda, SNS + SQS, PostgreSQL on Neon) built for a backend technical challenge, "Free Lunch Day". The manager orders _X_ dishes with one button and everything else is automatic: the kitchen picks a random recipe, the warehouse reserves the ingredients, the farmers' market buys whatever is missing and the dish is delivered. A dashboard shows the operation live and an AI assistant answers questions about it.

- **Live demo:** <https://d3scgggtgnodnv.cloudfront.net>
- **API:** <https://apj2dfrpk1.execute-api.us-east-1.amazonaws.com>
- **Design and decisions:** [`docs/PLANNING.md`](docs/PLANNING.md) · **AI assistant:** [`docs/AI.md`](docs/AI.md) (both in Spanish)

> The dashboard UI and the detailed docs are in Spanish; this README is the English overview.

## The problem

A restaurant gives away free lunches at a mass event. Ordering dishes one by one (recipe, warehouse, market) does not scale. The goal is to automate the whole flow, from the manager's click to delivery, and give the manager, who is not technical, a real-time view of what is being ordered, consumed and bought.

Challenge constraints: 6 random recipes, 5 initial units of each of the 10 ingredients, an external farmers' market API that sometimes sells 0 units (so it must be retried), a microservices architecture without Express or similar frameworks, and a public deployment. With 5 units per ingredient the warehouse runs out after a few dishes, so **buying at the market is the normal path, not the exception**. Full requirements and recipes in [PLANNING §1 and §2](docs/PLANNING.md#1-entendimiento-del-problema).

## Demo

1. Open the [demo](https://d3scgggtgnodnv.cloudfront.net) and click **Pedir platos** ("Order dishes", from 1 to 500).
2. Watch the dishes move across the kanban: `Por iniciar → Esperando ingredientes → Comprando en la plaza → Preparando → Entregado` (Not started → Waiting for ingredients → Buying at the market → Preparing → Delivered). Inventory, purchases and KPIs refresh every 2 s.
3. Check the order and purchase histories (with filters and CSV export) and the recipes view.
4. Open **✨ Asistente** and ask, for example, "¿Qué compras fallaron hoy?" ("Which purchases failed today?") or "Pide 2 platos" ("Order 2 dishes"). To order dishes, the assistant prepares a draft and the order is only created when you click **Confirmar pedido** ("Confirm order"). The button in the panel's corner starts a new conversation.

The database is clean: 5 units of each ingredient and no orders. Neon suspends compute after 5 minutes of inactivity, so the first load may take a few extra seconds.

## Architecture

Serverless microservices on AWS. Each service has its own Lambdas, its own PostgreSQL schema and user, and its own SQS queue subscribed to a single SNS topic (_fan-out_ with filters by event type). **No service reads another service's schema**: they communicate only through events.

```mermaid
flowchart LR
    UI[Dashboard<br/>S3 + CloudFront] -->|HTTP| APIGW[API Gateway]

    APIGW --> ORD[orders-service]
    APIGW --> WH[warehouse-service]
    APIGW --> MKT[market-service]
    APIGW --> KIT[kitchen-service]
    APIGW --> AI[ai-service]
    APIGW --> DASH[dashboard-service]

    ORD -- order.created --> BUS((SNS<br/>event bus))
    KIT -- order.recipe_assigned<br/>ingredients.requested<br/>order.preparing / order.delivered --> BUS
    WH  -- ingredients.reserved<br/>ingredients.missing --> BUS
    MKT -- ingredients.purchased --> BUS

    BUS --> QK[[kitchen-queue]] --> KIT
    BUS --> QW[[warehouse-queue]] --> WH
    BUS --> QM[[market-queue]] --> MKT
    BUS --> QO[[orders-queue]] --> ORD
    BUS --> QD[[dashboard-queue]] --> DASH

    MKT -->|HTTP + retries| FM[(Farmers' market<br/>external API)]
    AI -->|tool use| LLM[(Gemini / Claude)]
    AI -->|read via API| DASH
    AI -->|read via API| MKT
    AI -->|read via API| KIT

    ORD --- DB[(PostgreSQL · Neon<br/>schema per service)]
    KIT --- DB
    WH --- DB
    MKT --- DB
    DASH --- DB
```

| Service     | Responsibility                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| `orders`    | `POST /orders` (responds `202`) and a projection of each order's status                                            |
| `kitchen`   | Random recipe, ingredient request, preparation and delivery                                                        |
| `warehouse` | Atomic reservation of all the dish's ingredients (all or nothing) and receipt of purchases                         |
| `market`    | Market purchases with retries and backoff; records every attempt, including the ones that sold 0                   |
| `dashboard` | Read projection: a single `GET /dashboard` with everything the screen shows                                        |
| `ai`        | Agent with read tools (through the dashboard, market and kitchen APIs) and `propose_order` with human confirmation |

A dish's flow, the event contracts and the data model: [PLANNING §3 and §4](docs/PLANNING.md#3-arquitectura).

## Key decisions

| Topic                 | Decision                                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Compute               | Serverless on AWS (Lambda + API Gateway HTTP), infrastructure with AWS CDK in TypeScript, one stack per service                                                                   |
| Communication         | SNS + SQS: each service with its own queue, filter, DLQ (with an alarm) and `reportBatchItemFailures`                                                                             |
| Data                  | PostgreSQL on Neon with one schema and one user per service; avoids the VPC and paid NAT that RDS would require. AI drafts in DynamoDB with TTL                                   |
| Warehouse concurrency | One transaction per dish that locks the ingredients in alphabetical order (`FOR UPDATE`) and deducts all or nothing; `CHECK (quantity >= 0)` as a safety net                      |
| Duplicate messages    | Every consumer is idempotent: it records the `eventId` in `processed_messages` in the same transaction as the work                                                                |
| No lost events        | Transactional outbox per service, published after COMMIT, plus an inline sweep and an hourly backup sweep                                                                         |
| Farmers' market       | Up to 3 quick attempts per invocation; if nothing is bought, `ChangeMessageVisibility` with increasing backoff. At most 5 concurrent invocations so the market is not overwhelmed |
| Dashboard             | Its own projection fed by events, with _polling_ every 2 s (Lambda does not keep connections open)                                                                                |
| AI                    | Agent with tools over the real APIs (it does not make up numbers), Gemini on the free tier by default and Claude as an alternative behind the same interface                      |

All 16 decisions, with alternatives and reasons, are in the [ADR log](docs/PLANNING.md#11-registro-de-decisiones-adr).

## Quality

- **Load test:** 200 dishes in a single order reached `DELIVERED` in **33.1 s** (p50 of 23.9 s and p95 of 32.4 s per dish), with 656 market attempts (522 with a purchase and 134 that sold 0). At the end: no negative ingredients, inventory reconciled with the movements, empty DLQs, no pending outbox rows, and 0 errors, 0 _throttles_ and 0 Lambda _timeouts_. Details in [PLANNING §9.1](docs/PLANNING.md#91-resultados-de-las-pruebas-16-de-noviembre).
- **Tests:** unit and handler tests with Vitest (PGlite for the SQL); integration tests against a real PostgreSQL for warehouse concurrency and idempotency; CDK tests for the infrastructure. CI (GitHub Actions) runs everything on every push and PR.
- **Security:** least-privilege IAM per Lambda, CORS restricted to the CloudFront domain, _throttling_ on API Gateway and secrets only in SSM Parameter Store. Review in [PLANNING §8.1](docs/PLANNING.md#81-revisión-de-seguridad-16-de-noviembre).

## Repository structure

```
packages/shared/   event types, logger, DB client, idempotency and outbox
services/<svc>/    src/domain (pure rules) · src/infra (SQS, SNS, PostgreSQL) · src/handlers · test/
infra/             AWS CDK: one stack per service + API, events and web
web/               dashboard (React + Vite + Tailwind)
db/migrations/     SQL per schema (dbmate)
scripts/           migrations, dashboard build, E2E, load, integration and cleanup
docs/              PLANNING.md and AI.md
.claude/           Claude Code permissions and skills for this repo
CLAUDE.md          repo conventions for the agent
```

## How to run it

### Requirements

- Node.js 22 or later (CI uses Node 24) and npm.
- Docker, only for the integration tests.
- To deploy or run the scripts against the environment: AWS CLI v2 with the account's credentials (region `us-east-1`) and a Neon project in the same region.

> On Windows with Git Bash, prefix `aws` commands that take SSM paths (`/alegra-free-lunch/...`) with `MSYS_NO_PATHCONV=1`; otherwise Git Bash converts them into Windows paths.

### Local checks and tests

```bash
npm ci
npm run check:fast         # lockfile, formatting, lint, typecheck and unit tests
npm run check              # the same plus the CDK tests (what CI runs)
npm run test:integration   # concurrency and idempotency against PostgreSQL 17 in Docker
```

### Dashboard locally

Against the deployed API (Vite forwards `/api` to that URL, so CORS is not needed):

```bash
API_PROXY_TARGET=https://apj2dfrpk1.execute-api.us-east-1.amazonaws.com npm run dev -w web
```

### Deploying from scratch

1. **Neon:** create a project in `us-east-1` and apply the migrations with the **direct** URL (without `-pooler`, with `sslmode=require`), set only in the terminal:

   ```bash
   export DATABASE_URL_DIRECT='postgresql://neondb_owner:...@ep-xxx.us-east-1.aws.neon.tech/neondb?sslmode=require'
   npm run db:migrate -- migrate
   npm run db:migrate -- status
   ```

2. **Secrets in SSM Parameter Store** (region `us-east-1`):

   | Parameter                                  | Type           | Content                                                                                   |
   | ------------------------------------------ | -------------- | ----------------------------------------------------------------------------------------- |
   | `/alegra-free-lunch/db/pooled-host`        | `String`       | Neon _pooled_ host (with `-pooler`)                                                       |
   | `/alegra-free-lunch/db/<service>-password` | `SecureString` | Password of each service's role (`orders`, `kitchen`, `warehouse`, `market`, `dashboard`) |
   | `/alegra-free-lunch/db/direct-url`         | `SecureString` | Neon direct URL (used by the scripts)                                                     |
   | `/alegra-free-lunch/ai/gemini-api-key`     | `SecureString` | Gemini API key                                                                            |

   ```bash
   aws ssm put-parameter --region us-east-1 --type SecureString \
     --name /alegra-free-lunch/db/orders-password --value "$(openssl rand -base64 32)"
   ```

3. **Database roles:** the migration creates them without login; this script gives them login with the SSM passwords, which are passed through environment variables and never printed:

   ```bash
   export ORDERS_DB_PASSWORD="$(aws ssm get-parameter --region us-east-1 --with-decryption \
     --name /alegra-free-lunch/db/orders-password --query Parameter.Value --output text)"
   # ... same for KITCHEN_, WAREHOUSE_, MARKET_ and DASHBOARD_DB_PASSWORD
   npm run db:set-passwords
   ```

4. **AWS:** the web stack needs a dashboard build, and the build needs the API URL, which only exists after the first deployment. So the first time it is built with a placeholder URL and rebuilt at the end:

   ```bash
   npm run cdk -- bootstrap
   VITE_API_URL=https://example.com npm run build:web   # first time only
   npm run cdk -- deploy --all
   npm run build:web                                    # now reads ApiUrl from FreeLunchApi
   npm run cdk -- deploy FreeLunchWeb
   ```

   For later deployments, `npm run build:web` and `npm run cdk -- deploy --all` are enough. Before deploying, review the changes with `npm run cdk -- diff`.

### Scripts against the deployed environment

These scripts create real orders or delete data. Use them only on your own deployment: the public demo is already clean.

| Command                          | What it does                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run e2e`                    | Orders 3 dishes, waits for them to reach `DELIVERED` (3 min max) and checks the system: no stuck orders or negative stock, reconciled inventory, empty DLQs and no pending outbox |
| `npm run load-test [-- N]`       | Load test with N dishes (200 by default, 500 max): total time, p50 and p95 per dish, purchases and attempts that sold 0, and the same checks                                      |
| `npm run db:reset-data -- --yes` | Returns the database to its initial state in a single transaction (5 per ingredient, version 0, no orders or purchases). Requires all 10 queues to be empty                       |

`e2e` and `load-test` read the API URL from CloudFormation and the database URL from SSM (or from `DATABASE_URL_DIRECT`), and only query the database in read mode. `db:reset-data` uses `DATABASE_URL_DIRECT`.

## Use of AI in development

I built the project with **Claude Code**, Anthropic's agent that works in the terminal on the repository: it reads the code, runs commands and proposes or applies changes. I used it to research the domain, compare architecture decisions, write and review code and tests, and draft the documentation. The final decisions and the code review are mine, and every change went through the formatting, lint, type and test checks before the commit, and through CI after the push.

**How I configured it for this repo:**

- **[`CLAUDE.md`](CLAUDE.md):** the conventions the agent reads at the start of each session: stack and versions (TypeScript 6, no HTTP frameworks), monorepo structure, `domain` / `infra` / `handlers` separation, idempotent consumers, validation of all external input, secrets only in SSM, small commits with _conventional commits_, `npm run check:fast` before every commit (reading its full output, without filtering it), publishing events only through the outbox, and the rule of asking me for confirmation before any `cdk deploy`, `cdk destroy` or change in Neon.
- **Project skills** ([`.claude/skills/`](.claude/skills)), procedures the agent follows step by step:
  - **`nuevo-servicio`** (new service): how to add a complete microservice (folders, workspace, migration with schema and role, password in SSM, CDK stack, queue with DLQ, idempotent consumer with outbox, tests and deployment with confirmation), using `orders` and `kitchen` as a living reference. That is how `warehouse`, `market` and `dashboard` came out with the same shape.
  - **`revisar-cambios`** (review changes): the end-of-day review. It runs the checks, reviews the diff since the last `revision/*` tag against a fixed list taken from `CLAUDE.md` and reports a table of finding, priority and proposal. It is read-only: it changes nothing without my approval.
- **Permissions** ([`.claude/settings.json`](.claude/settings.json)): the agent is **blocked** from `cdk destroy`, migration `rollback`, `push --force` and AWS commands that delete resources (`delete-*`, `remove-*`, `terminate-*`, `purge-*`, `s3 rm`, `s3 rb`, `delete-stack`), and **must ask me for confirmation** before each `cdk deploy`, before applying migrations (`db:migrate -- migrate`) and before changing the database passwords. Before each deployment I review the `cdk diff`.

**Where it helped most:** exploring alternatives before deciding (for example, the ways of publishing events that led to the outbox in ADR-11), writing tests and verification scripts (E2E, load, integration and cleanup) and keeping PLANNING and the ADRs up to date with every change.

**Where it had to be corrected:**

- **Ghost events → outbox (ADR-11).** Publishing the event before COMMIT, with a deterministic `eventId`, seemed to solve lost events; on review, if the COMMIT failed after publishing, an event remained that described rolled-back work. It was changed to a transactional outbox: only what was committed gets published.
- **Dashboard backfill (ADR-10).** The first `dashboard` migration seeded the projection's inventory with 5 per ingredient and version 0, but when it was deployed the warehouse had already processed orders: ingredients not touched by any later event would have been wrong. It was changed to a _backfill_ from `warehouse.inventory`, with the real quantity and version, and a test that covers it.
- **UTC time in the assistant.** Gemini Flash-Lite showed UTC times as if they were Bogotá times when it had to convert them. Now the tools return times already converted to `America/Bogota` and the prompt forbids the model from computing dates, sums or counts on its own.
- **A concurrency test that tested nothing.** The first simultaneous-reservation test passed even with the `FOR UPDATE` removed, because the two transactions almost never overlapped. The overlap had to be forced and the test checked to fail without the lock.
- **Gemini model order (ADR-16).** It was reversed after seeing in production that Flash hung on the final step while Flash-Lite answered in 1 to 3 s.

## Known risks

- **Abuse of `POST /orders`.** The API is public as the challenge requires, and `POST /orders` accepts up to 500 dishes per request. Today it is protected by `quantity` validation, API Gateway stage _throttling_ (20 req/s, burst 50) and `market-service`'s maximum concurrency of 5, which protects the market even if thousands of dishes arrive; even so, a client could create many dishes in a short time. **In production:** AWS WAF in front of the API with a per-IP _rate-based_ rule (e.g. 10 orders every 5 minutes) and authentication (e.g. Cognito). Details in [`docs/PLANNING.md` §8.1 and §13](docs/PLANNING.md).
- **Histories paginated in the browser.** The order and purchase histories fetch the last 100 records from `GET /orders` and `GET /purchases` and filter and paginate in the browser. With more than 100 orders or purchase attempts, the oldest ones do not appear in those views (they remain in the database and count in the dashboard KPIs). **In production:** server-side pagination and filters (see future improvements).
- **Gemini free tier.** The assistant uses Gemini on its free tier (ADR-16). **Quota:** if a model responds 429, or does not respond within 10 s, the agent moves to the next one in `GEMINI_MODELS`; if all are exhausted, the manager sees "El asistente está ocupado, intenta en un minuto." ("The assistant is busy, try again in a minute."). **Data:** on the free tier Google uses the content to improve its products; this is accepted only because it is fictitious demo data with no personal data. **In production:** a paid Gemini or Claude plan (already implemented behind the same `LlmClient` interface), which do not train on the content.
- **Assistant latency.** Each question takes 5 to 9 s. Measured on November 18, 2026: the time is spent in the Gemini calls (0.8 to 9 s each), not in the tools (0.04 to 0.5 s) or in reasoning: `gemini-3.5-flash-lite` uses 0 reasoning tokens and setting `thinkingLevel: "minimal"` did not change the timings. It is the free tier's latency. **In production:** a paid Gemini plan or a faster model.
- **A Gemini 503 does not fall back to the backup model.** The agent only switches models on a 429 or a 10 s timeout; a 503 due to high demand (seen on November 18) reaches the manager as "El asistente no está disponible" ("The assistant is unavailable"). It is not solved; the proposal is to treat it like a 429 (see future improvements).

## Future improvements

- **MCP server** exposing the same tools as the assistant, to query the operation from Claude, Cursor or another MCP client with a single source of truth ([PLANNING §7.3](docs/PLANNING.md#73-bonus-solo-si-el-núcleo-está-desplegado)).
- **WebSocket** (API Gateway WebSocket) instead of _polling_ every 2 s, to push changes to the dashboard as soon as they happen (ADR-06).
- **Server-side pagination and filters** for the order and purchase histories, with a cursor and date range, instead of the last 100 in the browser.
- **AWS WAF and authentication:** a per-IP _rate-based_ rule in front of the API and manager login (e.g. Cognito), which close the `POST /orders` abuse risk.
- **Model fallback on a Gemini 503** and **logging the duration of each model call** in the `agent step` log, to measure the assistant's latency without estimating it from timestamps.
- **`dbMs` and `marketMs` in the logs**, to separate, within each invocation, the time spent in PostgreSQL from the time spent at the market; today the duration comes from Lambda metrics ([PLANNING §9](docs/PLANNING.md#9-calidad-pruebas-y-observabilidad)).
- **Scheduled reports:** an end-of-day summary (dishes delivered, average time, purchases and failed attempts, ingredients out of stock) generated with EventBridge Scheduler from the dashboard projection.
- **WhatsApp:** send that summary and the alerts (ingredient out of stock, purchases not progressing) to the manager via WhatsApp, and let them query the assistant from there.
