# Jornada de Almuerzo Gratis 🍽️

Sistema de microservicios orientado a eventos (AWS Lambda, SNS + SQS, PostgreSQL en Neon) para el reto de Alegra. El gerente pide _X_ platos con un botón y todo lo demás es automático: la cocina asigna una receta al azar, la bodega reserva los ingredientes, la plaza de mercado compra lo que falta y el plato se entrega. Un dashboard muestra la operación en vivo y un asistente de IA responde preguntas sobre ella.

- **Demo:** <https://d3scgggtgnodnv.cloudfront.net>
- **API:** <https://apj2dfrpk1.execute-api.us-east-1.amazonaws.com>
- **Diseño y decisiones:** [`docs/PLANNING.md`](docs/PLANNING.md) · **Asistente de IA:** [`docs/AI.md`](docs/AI.md)

## El problema

Un restaurante regala almuerzos en un evento masivo. Pedir platos uno por uno (receta, bodega, plaza) no escala. El objetivo es automatizar el flujo completo, desde el clic del gerente hasta la entrega, y darle al gerente, que no es técnico, una vista en tiempo real de qué se pide, qué se consume y qué se compra.

Restricciones del reto: 6 recetas al azar, 5 unidades iniciales de cada uno de los 10 ingredientes, una plaza de mercado externa que a veces vende 0 (hay que reintentar), arquitectura de microservicios sin Express ni frameworks similares, y despliegue público. Con 5 unidades por ingrediente la bodega se agota en pocos platos, así que **comprar en la plaza es el camino normal, no la excepción**. Requisitos completos y recetas en [PLANNING §1 y §2](docs/PLANNING.md#1-entendimiento-del-problema).

## Demo

1. Abre la [demo](https://d3scgggtgnodnv.cloudfront.net) y pulsa **Pedir platos** (de 1 a 500).
2. Mira cómo avanzan los platos en el kanban: `Por iniciar → Esperando ingredientes → Comprando en la plaza → Preparando → Entregado`. El inventario, las compras y los KPIs se actualizan cada 2 s.
3. Revisa los historiales de pedidos y compras (con filtros y exportación a CSV) y la vista de recetas.
4. Abre **✨ Asistente** y pregunta, por ejemplo, "¿Qué compras fallaron hoy?" o "Pide 2 platos". Para pedir platos, el asistente prepara un borrador y el pedido solo se crea cuando pulsas **Confirmar pedido**. El botón de la esquina del panel empieza una conversación nueva.

La base está limpia: 5 unidades de cada ingrediente y ningún pedido. Neon suspende el cómputo tras 5 minutos sin uso, así que la primera carga puede tardar unos segundos más.

## Arquitectura

Microservicios serverless en AWS. Cada servicio tiene sus propias Lambdas, su propio schema y usuario en PostgreSQL y su propia cola SQS suscrita a un único topic SNS (_fan-out_ con filtros por tipo de evento). **Ningún servicio lee el schema de otro**: solo se comunican con eventos.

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

    MKT -->|HTTP + reintentos| FM[(Plaza de mercado<br/>API externa)]
    AI -->|tool use| LLM[(Gemini / Claude)]
    AI -->|lectura vía API| DASH
    AI -->|lectura vía API| MKT
    AI -->|lectura vía API| KIT

    ORD --- DB[(PostgreSQL · Neon<br/>schema por servicio)]
    KIT --- DB
    WH --- DB
    MKT --- DB
    DASH --- DB
```

| Servicio    | Responsabilidad                                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------------------------- |
| `orders`    | `POST /orders` (responde `202`) y proyección del estado de cada orden                                                      |
| `kitchen`   | Receta aleatoria, pedido de ingredientes, preparación y entrega                                                            |
| `warehouse` | Reserva atómica de todos los ingredientes del plato (todo o nada) y recepción de compras                                   |
| `market`    | Compras en la plaza con reintentos y backoff; registra cada intento, incluidos los de 0                                    |
| `dashboard` | Proyección de lectura: un solo `GET /dashboard` con todo lo que muestra la pantalla                                        |
| `ai`        | Agente con herramientas de lectura (por las APIs de dashboard, market y kitchen) y `propose_order` con confirmación humana |

Flujo de un plato, contrato de los eventos y modelo de datos: [PLANNING §3 y §4](docs/PLANNING.md#3-arquitectura).

## Decisiones clave

| Tema                       | Decisión                                                                                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cómputo                    | Serverless en AWS (Lambda + API Gateway HTTP), infraestructura con AWS CDK en TypeScript, un stack por servicio                                                  |
| Comunicación               | SNS + SQS: cada servicio con su cola, filtro, DLQ (con alarma) y `reportBatchItemFailures`                                                                       |
| Datos                      | PostgreSQL en Neon con un schema y un usuario por servicio; evita la VPC y el NAT de pago que exigiría RDS. Borradores de la IA en DynamoDB con TTL              |
| Concurrencia en la bodega  | Una transacción por plato que bloquea los ingredientes en orden alfabético (`FOR UPDATE`) y descuenta todo o nada; `CHECK (quantity >= 0)` como red de seguridad |
| Mensajes duplicados        | Todo consumidor es idempotente: marca el `eventId` en `processed_messages` en la misma transacción que el trabajo                                                |
| Eventos sin perder ninguno | Outbox transaccional por servicio, publicado tras el COMMIT, más un barrido de paso y otro de respaldo cada hora                                                 |
| Plaza de mercado           | Hasta 3 intentos rápidos por invocación; si no compra nada, `ChangeMessageVisibility` con backoff creciente. Máximo 5 invocaciones simultáneas para no saturarla |
| Dashboard                  | Proyección propia alimentada por eventos y _polling_ cada 2 s (Lambda no mantiene conexiones abiertas)                                                           |
| IA                         | Agente con herramientas sobre las APIs reales (no inventa cifras), Gemini en plan gratuito por defecto y Claude como alternativa detrás de la misma interfaz     |

Las 16 decisiones, con alternativas y motivos, están en el [registro de ADR](docs/PLANNING.md#11-registro-de-decisiones-adr).

## Calidad

- **Prueba de carga:** 200 platos en un solo pedido llegaron a `DELIVERED` en **33,1 s** (p50 de 23,9 s y p95 de 32,4 s por plato), con 656 intentos en la plaza (522 con compra y 134 en 0). Al terminar: ningún ingrediente negativo, inventario cuadrado con los movimientos, DLQ vacías, outbox sin pendientes, y 0 errores, 0 _throttles_ y 0 _timeouts_ de Lambda. Detalle en [PLANNING §9.1](docs/PLANNING.md#91-resultados-de-las-pruebas-16-de-noviembre).
- **Tests:** unitarios y de handlers con Vitest (PGlite para el SQL); integración contra PostgreSQL real para la concurrencia de la bodega y la idempotencia; tests de CDK sobre la infraestructura. La CI (GitHub Actions) corre todo en cada push y PR.
- **Seguridad:** IAM de mínimo privilegio por Lambda, CORS restringido al dominio de CloudFront, _throttling_ en API Gateway y secretos solo en SSM Parameter Store. Revisión en [PLANNING §8.1](docs/PLANNING.md#81-revisión-de-seguridad-16-de-noviembre).

## Estructura del repositorio

```
packages/shared/   tipos de eventos, logger, cliente de DB, idempotencia y outbox
services/<svc>/    src/domain (reglas puras) · src/infra (SQS, SNS, PostgreSQL) · src/handlers · test/
infra/             AWS CDK: un stack por servicio + API, eventos y web
web/               dashboard (React + Vite + Tailwind)
db/migrations/     SQL por schema (dbmate)
scripts/           migraciones, build del dashboard, E2E, carga, integración y limpieza
docs/              PLANNING.md y AI.md
.claude/           permisos y skills de Claude Code para este repo
CLAUDE.md          convenciones del repo para el agente
```

## Cómo correrlo

### Requisitos

- Node.js 22 o superior (la CI usa Node 24) y npm.
- Docker, solo para los tests de integración.
- Para desplegar o usar los scripts contra el entorno: AWS CLI v2 con credenciales de la cuenta (región `us-east-1`) y un proyecto de Neon en la misma región.

> En Windows con Git Bash, antepón `MSYS_NO_PATHCONV=1` a los comandos de `aws` que reciben rutas de SSM (`/alegra-free-lunch/...`); si no, Git Bash las convierte en rutas de Windows.

### Checks y tests locales

```bash
npm ci
npm run check:fast         # lockfile, formato, lint, typecheck y tests unitarios
npm run check              # lo mismo más los tests de CDK (lo que corre la CI)
npm run test:integration   # concurrencia e idempotencia contra un PostgreSQL 17 en Docker
```

### Dashboard en local

Contra la API desplegada (Vite reenvía `/api` a esa URL, así que no hace falta CORS):

```bash
API_PROXY_TARGET=https://apj2dfrpk1.execute-api.us-east-1.amazonaws.com npm run dev -w web
```

### Despliegue desde cero

1. **Neon:** crea un proyecto en `us-east-1` y aplica las migraciones con la URL **directa** (sin `-pooler`, con `sslmode=require`), definida solo en la terminal:

   ```bash
   export DATABASE_URL_DIRECT='postgresql://neondb_owner:...@ep-xxx.us-east-1.aws.neon.tech/neondb?sslmode=require'
   npm run db:migrate -- migrate
   npm run db:migrate -- status
   ```

2. **Secretos en SSM Parameter Store** (región `us-east-1`):

   | Parámetro                                   | Tipo           | Contenido                                                                                     |
   | ------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------- |
   | `/alegra-free-lunch/db/pooled-host`         | `String`       | Host _pooled_ de Neon (con `-pooler`)                                                         |
   | `/alegra-free-lunch/db/<servicio>-password` | `SecureString` | Contraseña del rol de cada servicio (`orders`, `kitchen`, `warehouse`, `market`, `dashboard`) |
   | `/alegra-free-lunch/db/direct-url`          | `SecureString` | URL directa de Neon (la usan los scripts)                                                     |
   | `/alegra-free-lunch/ai/gemini-api-key`      | `SecureString` | API key de Gemini                                                                             |

   ```bash
   aws ssm put-parameter --region us-east-1 --type SecureString \
     --name /alegra-free-lunch/db/orders-password --value "$(openssl rand -base64 32)"
   ```

3. **Roles de base de datos:** la migración los crea sin login; este script les da login con las contraseñas de SSM, que se pasan por variables de entorno y nunca se imprimen:

   ```bash
   export ORDERS_DB_PASSWORD="$(aws ssm get-parameter --region us-east-1 --with-decryption \
     --name /alegra-free-lunch/db/orders-password --query Parameter.Value --output text)"
   # ... igual con KITCHEN_, WAREHOUSE_, MARKET_ y DASHBOARD_DB_PASSWORD
   npm run db:set-passwords
   ```

4. **AWS:** el stack web necesita un build del dashboard, y el build necesita la URL de la API, que solo existe después del primer despliegue. Por eso, la primera vez se compila con una URL provisional y se recompila al final:

   ```bash
   npm run cdk -- bootstrap
   VITE_API_URL=https://example.com npm run build:web   # solo la primera vez
   npm run cdk -- deploy --all
   npm run build:web                                    # ahora lee ApiUrl de FreeLunchApi
   npm run cdk -- deploy FreeLunchWeb
   ```

   En los despliegues siguientes basta con `npm run build:web` y `npm run cdk -- deploy --all`. Antes de desplegar, revisa los cambios con `npm run cdk -- diff`.

### Scripts contra el entorno desplegado

Estos scripts crean pedidos reales o borran datos. Úsalos solo en tu propio despliegue: la demo pública ya está limpia.

| Comando                          | Qué hace                                                                                                                                                                                 |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run e2e`                    | Pide 3 platos, espera a que lleguen a `DELIVERED` (máximo 3 min) y verifica el sistema: sin órdenes atascadas ni stock negativo, inventario cuadrado, DLQ vacías y outbox sin pendientes |
| `npm run load-test [-- N]`       | Prueba de carga con N platos (200 por defecto, máximo 500): tiempo total, p50 y p95 por plato, compras e intentos en 0, y las mismas verificaciones                                      |
| `npm run db:reset-data -- --yes` | Devuelve la base al estado inicial en una sola transacción (5 por ingrediente, versión 0, sin pedidos ni compras). Exige que las 10 colas estén vacías                                   |

`e2e` y `load-test` leen la URL de la API de CloudFormation y la de la base de SSM (o de `DATABASE_URL_DIRECT`), y solo consultan la base en modo lectura. `db:reset-data` usa `DATABASE_URL_DIRECT`.

## Uso de IA en el desarrollo

Desarrollé el proyecto con **Claude Code**, el agente de Anthropic que trabaja en la terminal sobre el repositorio: lee el código, corre comandos y propone o aplica cambios. Lo usé para investigar el dominio y el producto de Alegra, contrastar decisiones de arquitectura, escribir y revisar código y tests, y redactar la documentación. Las decisiones finales y la revisión del código son mías, y cada cambio pasó por los checks de formato, lint, tipos y tests antes del commit, y por la CI después del push.

**Cómo lo configuré para este repo:**

- **[`CLAUDE.md`](CLAUDE.md):** las convenciones que el agente lee al empezar cada sesión: stack y versiones (TypeScript 6, sin frameworks HTTP), estructura del monorepo, separación `domain` / `infra` / `handlers`, consumidores idempotentes, validación de toda entrada externa, secretos solo en SSM, commits pequeños con _conventional commits_, `npm run check:fast` antes de cada commit (leyendo su salida completa, sin filtrarla), publicar eventos solo por el outbox, y la regla de pedirme confirmación antes de cualquier `cdk deploy`, `cdk destroy` o cambio en Neon.
- **Skills del proyecto** ([`.claude/skills/`](.claude/skills)), procedimientos que el agente sigue paso a paso:
  - **`nuevo-servicio`:** cómo agregar un microservicio completo (carpetas, workspace, migración con schema y rol, contraseña en SSM, stack de CDK, cola con DLQ, consumidor idempotente con outbox, tests y despliegue con confirmación), tomando `orders` y `kitchen` como referencia viva. Así `warehouse`, `market` y `dashboard` salieron con la misma forma.
  - **`revisar-cambios`:** la revisión de cierre de cada día. Corre los checks, revisa el diff desde el último tag `revision/*` contra una lista fija sacada de `CLAUDE.md` y reporta una tabla de hallazgo, prioridad y propuesta. Es de solo lectura: no cambia nada sin mi aprobación.
- **Permisos** ([`.claude/settings.json`](.claude/settings.json)): el agente tiene **bloqueados** `cdk destroy`, el `rollback` de migraciones, el `push --force` y los comandos de AWS que borran recursos (`delete-*`, `remove-*`, `terminate-*`, `purge-*`, `s3 rm`, `s3 rb`, `delete-stack`), y **debe pedirme confirmación** antes de cada `cdk deploy`, de aplicar migraciones (`db:migrate -- migrate`) y de cambiar las contraseñas de la base. Antes de cada despliegue reviso el `cdk diff`.

**Dónde aportó más:** explorar alternativas antes de decidir (por ejemplo, las formas de publicar eventos que llevaron al outbox del ADR-11), escribir tests y scripts de verificación (E2E, carga, integración y limpieza) y mantener al día el PLANNING y los ADR con cada cambio.

**Dónde hubo que corregirla:**

- **Eventos fantasma → outbox (ADR-11).** Publicar el evento antes del COMMIT, con un `eventId` determinista, parecía resolver la pérdida de eventos; al revisarlo, si el COMMIT fallaba después de publicar, quedaba un evento que describía un trabajo revertido. Se cambió a un outbox transaccional: solo se publica lo que quedó confirmado.
- **Backfill del dashboard (ADR-10).** La primera migración de `dashboard` sembraba el inventario de la proyección con 5 por ingrediente y versión 0, pero cuando se desplegó la bodega ya había procesado pedidos: los ingredientes que ningún evento posterior tocara habrían quedado mal. Se cambió a un _backfill_ desde `warehouse.inventory`, con la cantidad y la versión reales, y un test que lo cubre.
- **Hora UTC en el asistente.** Gemini Flash-Lite mostraba horas en UTC como si fueran de Bogotá cuando le tocaba convertirlas. Ahora las tools entregan las horas ya convertidas a `America/Bogota` y el prompt le prohíbe al modelo calcular fechas, sumas o conteos por su cuenta.
- **Test de concurrencia que no probaba nada.** El primer test de reservas simultáneas pasaba aunque se quitara el `FOR UPDATE`, porque las dos transacciones casi nunca se solapaban. Hubo que forzar el solapamiento y comprobar que el test fallara sin el bloqueo.
- **Orden de los modelos de Gemini (ADR-16).** Se invirtió después de ver en producción que Flash se colgaba en el paso final y Flash-Lite respondía en 1 a 3 s.

## Riesgos conocidos

- **Abuso de `POST /orders`.** La API es pública por requisito del reto y `POST /orders` acepta hasta 500 platos por petición. Hoy la protegen la validación de `quantity`, el _throttling_ del stage de API Gateway (20 req/s, ráfaga 50) y la concurrencia máxima de 5 de `market-service`, que cuida a la plaza aunque lleguen miles de platos; aun así, un cliente podría crear muchos platos en poco tiempo. **En producción:** AWS WAF delante de la API con una regla _rate-based_ por IP (p. ej. 10 pedidos cada 5 minutos) y autenticación (p. ej. Cognito). Detalle en [`docs/PLANNING.md` §8.1 y §13](docs/PLANNING.md).
- **Historiales paginados en el navegador.** Los historiales de pedidos y compras traen los últimos 100 registros de `GET /orders` y `GET /purchases` y filtran y paginan en el navegador. Con más de 100 pedidos o intentos de compra, los más antiguos no aparecen en esas vistas (siguen en la base y cuentan en los KPIs del dashboard). **En producción:** paginación y filtros en el servidor (ver mejoras futuras).
- **Plan gratuito de Gemini.** El asistente usa Gemini en su plan gratuito (ADR-16). **Cuota:** si un modelo responde 429, o no responde en 10 s, el agente pasa al siguiente de `GEMINI_MODELS`; si se agotan todos, el gerente ve "El asistente está ocupado, intenta en un minuto." **Datos:** en el plan gratuito Google usa el contenido para mejorar sus productos; se acepta solo porque son datos ficticios de una demo, sin datos personales. **En producción:** plan de pago de Gemini o Claude (ya implementado detrás de la misma interfaz `LlmClient`), que no entrenan con el contenido.
- **Latencia del asistente.** Cada pregunta tarda de 5 a 9 s. Medido el 18 de noviembre de 2026: el tiempo está en las llamadas a Gemini (de 0,8 a 9 s cada una), no en las herramientas (de 0,04 a 0,5 s) ni en el razonamiento: `gemini-3.5-flash-lite` usa 0 tokens de razonamiento y fijar `thinkingLevel: "minimal"` no cambió los tiempos. Es la latencia del plan gratuito. **En producción:** un plan de pago de Gemini o un modelo más rápido.
- **Un 503 de Gemini no pasa al modelo de respaldo.** El agente solo cambia de modelo con un 429 o un timeout de 10 s; un 503 por alta demanda (visto el 18 de noviembre) llega al gerente como "El asistente no está disponible". No está resuelto; la propuesta está en [`docs/PLANNING.md` §13.1](docs/PLANNING.md).

## Mejoras futuras

- **Servidor MCP** que exponga las mismas tools del asistente, para consultar la operación desde Claude, Cursor u otro cliente MCP con una sola fuente de verdad ([PLANNING §7.3](docs/PLANNING.md#73-bonus-solo-si-el-núcleo-está-desplegado)).
- **WebSocket** (API Gateway WebSocket) en lugar del _polling_ cada 2 s, para empujar los cambios al dashboard en cuanto ocurren (ADR-06).
- **Paginación y filtros en el servidor** para los historiales de pedidos y compras, con cursor y rango de fechas, en vez de los últimos 100 en el navegador.
- **AWS WAF y autenticación:** regla _rate-based_ por IP delante de la API y login del gerente (p. ej. Cognito), que cierran el riesgo de abuso de `POST /orders`.
- **Respaldo de modelo ante un 503 de Gemini** y **registrar la duración de cada llamada al modelo** en el log `agent step`, para medir la latencia del asistente sin estimarla desde las marcas de tiempo.
- **`dbMs` y `marketMs` en los logs**, para separar dentro de cada invocación el tiempo en PostgreSQL del tiempo en la plaza; hoy la duración sale de las métricas de Lambda ([PLANNING §9](docs/PLANNING.md#9-calidad-pruebas-y-observabilidad)).
- **Reportes programados:** un resumen al cierre de la jornada (platos entregados, tiempo promedio, compras e intentos fallidos, ingredientes agotados) generado con EventBridge Scheduler a partir de la proyección del dashboard.
- **WhatsApp:** enviar ese resumen y las alertas (ingrediente agotado, compras que no avanzan) al gerente por WhatsApp, y permitirle consultar al asistente desde ahí.
