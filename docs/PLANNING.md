# PLANNING — Jornada de Almuerzo Gratis 🍽️

> Planificación previa al desarrollo. Este documento explica **cómo pienso el problema, qué decisiones tomo y por qué**, y cómo organizo el trabajo de los 7 días.
> Se actualiza durante el desarrollo: las decisiones que cambien quedan registradas en la sección [Registro de decisiones](#11-registro-de-decisiones-adr).

---

## 1. Entendimiento del problema

Un restaurante regala almuerzos en un evento masivo. Hoy el gerente pide platos uno por uno: la cocina elige una receta al azar, pide ingredientes a la bodega y, si faltan, alguien va a la plaza de mercado. **En un evento masivo eso no escala.**

**Objetivo:** automatizar el 100% del flujo, del clic del gerente a la entrega del plato, y darle al gerente (no técnico) una vista **en tiempo real** de la operación.

**Por qué importa:** en Colombia los restaurantes operan con márgenes bajos y el inventario es donde más se pierde dinero. Necesitan **visibilidad diaria, no un reporte a fin de mes**. Este sistema muestra en vivo qué se pide, qué se consume y qué se compra.

### 1.1 Requisitos funcionales

| #   | Requisito                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------- |
| RF1 | El gerente pide **X platos** con un botón (soporta alta demanda).                                                         |
| RF2 | La cocina asigna una **receta aleatoria** de 6 a cada plato.                                                              |
| RF3 | Cada plato pide sus ingredientes a la bodega (stock inicial: **5 de cada uno**).                                          |
| RF4 | Si falta un ingrediente, se **compra en la plaza** hasta completar (`quantitySold = 0` → no disponible, reintentar).      |
| RF5 | El plato se entrega **solo con todos los ingredientes**; al prepararlo se descuentan del inventario.                      |
| RF6 | La UI muestra: órdenes en preparación, inventario, historial de compras, historial de pedidos y recetas con ingredientes. |
| RF7 | Funcionalidad de **IA** integrada y funcional en el despliegue.                                                           |

### 1.2 Requisitos no funcionales

| #    | Requisito                                 | Cómo lo cumplo                                                                            |
| ---- | ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| RNF1 | Escalable y robusto ante muchos pedidos   | Comunicación asíncrona con colas; Lambdas que escalan solas; DLQ                          |
| RNF2 | Arquitectura de microservicios            | Servicios independientes, cada uno con su schema y su cola; solo se comunican por eventos |
| RNF3 | Automatización total                      | Ningún paso requiere intervención manual después del clic                                 |
| RNF4 | Persistencia que sobrevive reinicios      | PostgreSQL administrado (Neon)                                                            |
| RNF5 | Sin Express, Nest ni frameworks similares | Handlers de Lambda en TypeScript puro                                                     |
| RNF6 | Despliegue público sin costo              | AWS (cuotas gratuitas) + Neon (plan gratuito)                                             |
| RNF7 | Repo listo para un equipo                 | Monorepo por servicios, IaC, tests, CI, convenciones documentadas                         |

### 1.3 Supuestos

- Un solo restaurante y una sola bodega, pero el modelo incluye `warehouse_id` para soportar varias sedes a futuro.
- La plaza de mercado siempre termina vendiendo el ingrediente si se reintenta; `0` es una falta temporal, no permanente.
- Cada plato se prepara de forma independiente: no hay prioridad entre pedidos ni garantía de orden de entrega (FIFO no es requisito).
- El gerente es el único usuario de la UI; no hay autenticación de usuarios finales (ver [Seguridad](#8-seguridad)).
- Zona horaria de la operación: `America/Bogota`.

### 1.4 Fuera de alcance (trabajo futuro)

Costos y _food cost_ (la plaza no devuelve precios), pagos, mesas, meseros, múltiples sedes, WhatsApp y app móvil nativa.

---

## 2. Recetas

Seis recetas definidas por mí, todas usando solo ingredientes de la lista oficial:

| ID   | Receta                     | Ingredientes (cantidad)                                         |
| ---- | -------------------------- | --------------------------------------------------------------- |
| `R1` | Ensalada de pollo          | chicken ×1, lettuce ×2, tomato ×1, lemon ×1                     |
| `R2` | Hamburguesa con queso      | meat ×1, cheese ×1, lettuce ×1, tomato ×1, onion ×1, ketchup ×1 |
| `R3` | Arroz con pollo            | rice ×2, chicken ×1, onion ×1, tomato ×1                        |
| `R4` | Papas gratinadas con carne | potato ×2, cheese ×1, meat ×1, ketchup ×1                       |
| `R5` | Pollo al limón con papas   | chicken ×1, lemon ×2, potato ×2, onion ×1                       |
| `R6` | Papa rellena               | potato ×1, meat ×1, onion ×1, cheese ×1                         |

**Observación:** con 5 unidades iniciales por ingrediente, la bodega se agota después de pocos platos. **La plaza de mercado es parte del camino normal, no la excepción**, y el diseño lo trata así.

---

## 3. Arquitectura

### 3.1 Vista general

Microservicios **serverless orientados a eventos** en AWS. Cada servicio tiene sus propias Lambdas, su propio schema en PostgreSQL y su propia cola SQS. Los servicios **nunca leen la base de datos de otro**: se comunican solo publicando eventos.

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

**Excepción: `ai-service`.** No usa PostgreSQL ni cola: guarda los borradores en DynamoDB (ADR-15) y lee la operación por las **APIs HTTP** de dashboard, market y kitchen (ADR-14), nunca por el schema de otro servicio.

**Patrón de comunicación:** _fan-out_ con **SNS + SQS**. Cada servicio publica en un único topic y se suscribe con su propia cola, filtrando solo los eventos que le interesan (_subscription filter policies_). Agregar un servicio nuevo no obliga a modificar a quien publica.

**Lectura en clave Alegra:** cada evento es un **desencadenante** y cada servicio ejecuta una **acción**, el mismo modelo _trigger → action_ de sus integraciones.

### 3.2 Servicios y responsabilidades

| Servicio            | Responsabilidad                                                                                      | Publica                                                                                | Consume                                                                                                                                                | API (lectura para la UI)                          |
| ------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `orders-service`    | Recibir pedidos del gerente y proyectar el estado de cada orden                                      | `order.created`                                                                        | `order.recipe_assigned`, `ingredients.missing`, `order.preparing`, `order.delivered`                                                                   | `POST /orders`, `GET /orders`                     |
| `kitchen-service`   | Asignar receta aleatoria, pedir ingredientes, preparar y entregar                                    | `order.recipe_assigned`, `ingredients.requested`, `order.preparing`, `order.delivered` | `order.created`, `ingredients.reserved`                                                                                                                | `GET /recipes`                                    |
| `warehouse-service` | Inventario: reservar/descontar ingredientes de forma atómica, recibir compras                        | `ingredients.reserved`, `ingredients.missing`                                          | `ingredients.requested`, `ingredients.purchased`                                                                                                       | `GET /inventory`                                  |
| `market-service`    | Comprar en la plaza con reintentos y registrar cada intento                                          | `ingredients.purchased`                                                                | `ingredients.missing`                                                                                                                                  | `GET /purchases`                                  |
| `dashboard-service` | Proyección de lectura: mantiene, a partir de los eventos, la vista que muestra el dashboard (ADR-10) | —                                                                                      | `order.created`, `order.recipe_assigned`, `order.preparing`, `order.delivered`, `ingredients.reserved`, `ingredients.missing`, `ingredients.purchased` | `GET /dashboard`, `GET /dashboard/orders/summary` |
| `ai-service`        | Agente para el gerente (consultas en lenguaje natural + acciones con confirmación)                   | —                                                                                      | — (lee por las APIs HTTP de `dashboard`, `market` y `kitchen`, ADR-14)                                                                                 | `POST /ai/ask`, `POST /ai/drafts/:id/confirm`     |

**Formato de error de la API.** Todos los endpoints responden los errores con la misma forma, para que la UI y el agente de IA los manejen igual:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "limit debe ser un entero entre 1 y 100",
    "details": { "field": "limit" }
  }
}
```

- `code`: constante estable para el código cliente (`VALIDATION_ERROR` → 400, `NOT_FOUND` → 404, `CONFLICT` → 409, `RATE_LIMITED` → 429, `INTERNAL_ERROR` → 500).
- `message`: texto en español para mostrar a una persona.
- `details`: opcional, contexto estructurado (p. ej. el campo inválido).
- Un 500 nunca expone el error interno: el detalle va solo a los logs, con el `requestId`.

### 3.3 Flujo de un plato

```mermaid
sequenceDiagram
    actor G as Gerente
    participant O as orders
    participant K as kitchen
    participant W as warehouse
    participant M as market
    participant P as Plaza (API)

    G->>O: POST /orders { quantity: 50 }
    O->>O: crea 50 órdenes (PENDING)
    O-->>K: order.created ×50
    K->>K: receta aleatoria
    K-->>W: ingredients.requested
    alt hay stock suficiente
        W->>W: descuenta TODOS en una transacción
        W-->>K: ingredients.reserved
        K-->>O: order.preparing → order.delivered
    else falta algo
        W-->>M: ingredients.missing { tomato: 2 }
        loop hasta completar
            M->>P: comprar tomato
            P-->>M: quantitySold (0..n)
        end
        M-->>W: ingredients.purchased
        W->>W: suma stock y reintenta la reserva
    end
```

### 3.4 Estados de una orden

Inspirados en las comandas de Alegra POS Restobar (_Por iniciar → Preparando → Finalizados_), extendidos con los pasos de bodega y plaza:

```
PENDING → WAITING_INGREDIENTS → BUYING → PREPARING → DELIVERED
 (Por iniciar)                          (Preparando)  (Finalizado)
```

Las órdenes solo avanzan: nunca vuelven a un estado anterior, y un evento atrasado no pisa a uno más nuevo (SQS estándar no garantiza orden). Si la compra no alcanza, bodega emite otro `ingredients.missing` y la orden sigue en `BUYING` hasta que se complete la reserva.

---

## 4. Datos

### 4.1 Elección de base de datos por servicio

La decisión se toma **según el patrón de acceso de cada servicio**:

| Servicio    | Patrón de acceso                                                    | Base       | Por qué                                                                                                  |
| ----------- | ------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------- |
| `warehouse` | Descuentos concurrentes de varios ingredientes por plato            | PostgreSQL | Transacción: se descuentan **todos o ninguno**                                                           |
| `orders`    | Listar por estado y fecha, contar, paginar                          | PostgreSQL | Filtros, orden y agregaciones flexibles con SQL                                                          |
| `market`    | Insertar intentos de compra, agregar por ingrediente                | PostgreSQL | Reportes para el dashboard y la IA                                                                       |
| `kitchen`   | Leer recetas (catálogo fijo), registrar asignaciones                | PostgreSQL | Catálogo pequeño y relacional                                                                            |
| `dashboard` | Una consulta agregada sobre una vista ya proyectada, leída cada 2 s | PostgreSQL | Su propio schema alimentado por eventos: `GET /dashboard` es una sola consulta a un solo schema (ADR-10) |
| `ai`        | Guardar un borrador y confirmarlo por id; vence solo                | DynamoDB   | Dato temporal leído por clave, con TTL y escritura condicional (ADR-15)                                  |

**Una sola instancia, un schema y un usuario por servicio.** Cada usuario solo tiene permisos sobre su schema, así que un servicio no puede leer las tablas de otro aunque compartan instancia (patrón _database-per-service_ en versión económica).

**Evolución futura:** si el inventario se volviera un cuello de botella por concurrencia, se movería a DynamoDB con escrituras condicionales (persistencia políglota).

### 4.2 Por qué Neon y no RDS

- RDS en una VPC obliga a poner las Lambdas en la VPC, y sin **NAT Gateway** (de pago) pierden internet: `market-service` no podría llamar a la plaza.
- Dejar RDS público abierto a cualquier IP es mala práctica de seguridad.
- Neon es PostgreSQL serverless con endpoint TLS y _pooler_ incluido, plan gratuito, y se crea **en la misma región de AWS** que las Lambdas para minimizar latencia.
- **En producción real:** RDS/Aurora + RDS Proxy dentro de una VPC.

### 4.3 Modelo

```sql
-- orders
orders.orders (id uuid pk, batch_id uuid, status text, recipe_id text null,
               created_at timestamptz, updated_at timestamptz, delivered_at timestamptz null)
orders.processed_messages (message_id text pk, processed_at timestamptz)
orders.outbox (event_id uuid pk, event jsonb, created_at timestamptz,
               published_at timestamptz null)  -- ADR-11

-- kitchen
kitchen.recipes (id text pk, name text)
kitchen.recipe_ingredients (recipe_id text fk, ingredient text, quantity int)
kitchen.assignments (order_id uuid pk, recipe_id text, assigned_at timestamptz)
kitchen.processed_messages (...)
kitchen.outbox (...)

-- warehouse
warehouse.inventory (warehouse_id text, ingredient text, quantity int check (quantity >= 0),
                     version int not null default 0 check (version >= 0),
                     updated_at timestamptz, primary key (warehouse_id, ingredient))
  -- version crece con cada cambio del ingrediente (stockVersion de §4.4)
warehouse.movements (id bigserial pk, warehouse_id text, ingredient text,
                     type text /* INITIAL | PURCHASE | CONSUMPTION */, quantity int,
                     order_id uuid null, created_at timestamptz)
warehouse.reservation_requests (order_id uuid pk, recipe_id text, ingredients jsonb,
                                status text /* WAITING | RESERVED */, created_at, updated_at)
  -- lo que pidió cocina, para reintentar la reserva tras una compra (ADR-12)
warehouse.processed_messages (...)
warehouse.outbox (...)

-- market
market.purchases (id bigserial pk, order_id uuid, ingredient text, requested int,
                  quantity_sold int, attempt int, created_at timestamptz)
  -- un registro por intento, incluidos los de quantity_sold = 0, cada uno en su propia
  -- transacción corta, sin processOnce ni eventos (ADR-11, "Compras en la plaza")
market.processed_messages (...)
market.outbox (...)

-- dashboard (proyección de lectura, ADR-10; no publica, sin outbox)
dashboard.orders (order_id uuid pk, batch_id uuid null, status text, recipe_id text null,
                  created_at timestamptz, updated_at timestamptz, delivered_at timestamptz null)
  -- la crea el primer evento que llegue y solo avanza; created_at converge al de order.created
dashboard.inventory (ingredient text pk, quantity int, stock_version int, updated_at timestamptz)
  -- backfill desde warehouse.inventory en la migración (ADR-10); aplica un stockAfter solo si su stockVersion es mayor
dashboard.purchases (id bigserial pk, order_id uuid, ingredient text, quantity int,
                     purchased_at timestamptz)  -- compras logradas (ingredients.purchased)
dashboard.processed_messages (...)
```

`warehouse.movements` replica la idea de **"Ajustes de inventario" de Alegra**: no solo el stock actual, sino cada entrada y salida. Sirve de historial, auditoría y fuente de datos para la IA.

### 4.4 Formato de los eventos

```json
{
  "eventId": "uuid",
  "type": "ingredients.missing",
  "version": 1,
  "occurredAt": "2026-11-13T15:04:05.000Z",
  "correlationId": "orderId",
  "payload": {
    "orderId": "uuid",
    "missing": [{ "ingredient": "tomato", "quantity": 1 }],
    "stock": [
      { "ingredient": "chicken", "stockAfter": 3, "stockVersion": 7 },
      { "ingredient": "lettuce", "stockAfter": 4, "stockVersion": 5 },
      { "ingredient": "tomato", "stockAfter": 0, "stockVersion": 9 },
      { "ingredient": "lemon", "stockAfter": 2, "stockVersion": 4 }
    ]
  }
}
```

`correlationId` permite seguir un plato a través de todos los servicios en los logs.

**Stock en los eventos (_event-carried state transfer_).** Los eventos de bodega llevan el stock resultante, así `dashboard-service` (ADR-10) proyecta el inventario sin consultar a bodega. El contrato está fijado en los tipos de `packages/shared/src/events.ts`:

| Evento                  | Publica   | `payload`                                                                                                            |
| ----------------------- | --------- | -------------------------------------------------------------------------------------------------------------------- |
| `order.created`         | orders    | `orderId`, `batchId`                                                                                                 |
| `order.recipe_assigned` | kitchen   | `orderId`, `recipeId`                                                                                                |
| `ingredients.requested` | kitchen   | `orderId`, `recipeId`, `ingredients: [{ ingredient, quantity }]` (bodega no lee el schema de cocina)                 |
| `order.preparing`       | kitchen   | `orderId` (la hora es `occurredAt`)                                                                                  |
| `order.delivered`       | kitchen   | `orderId` (la hora es `occurredAt`)                                                                                  |
| `ingredients.reserved`  | warehouse | `orderId`, `reserved: [{ ingredient, quantity }]`, `stock: [{ ingredient, stockAfter, stockVersion }]`               |
| `ingredients.missing`   | warehouse | `orderId`, `missing: [{ ingredient, quantity }]` (lo que falta), `stock: [{ ingredient, stockAfter, stockVersion }]` |
| `ingredients.purchased` | market    | `orderId`, `purchased: [{ ingredient, quantity }]`, **sin** `stockAfter`                                             |

- **`stock` cubre todos los ingredientes de la receta**, no solo los faltantes, con el valor al cerrar la transacción. En `ingredients.missing` no se descuenta nada (todo o nada), así que es el stock vigente.
- **`ingredients.purchased` no lleva stock:** la plaza no es dueña del inventario y no puede conocerlo sin leer el schema de bodega. Bodega suma la compra y reintenta la reserva **en la misma transacción**, y el `ingredients.reserved` o `ingredients.missing` que publica ya trae el stock posterior a la compra.
- **`stockVersion`** es un entero que crece con cada cambio de ese ingrediente (columna `version` de `warehouse.inventory`, incrementada en el mismo `UPDATE`; la crea la migración de `warehouse-service`). SQS estándar no garantiza orden: la proyección solo aplica un `stockAfter` si su `stockVersion` es mayor que la guardada, así un evento atrasado no pisa uno más nuevo.

---

## 5. Decisiones clave de robustez

| Riesgo                                          | Solución                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dos platos gastan el mismo stock al tiempo      | `UPDATE ... SET quantity = quantity - $n WHERE quantity >= $n` dentro de **una transacción por plato**; ingredientes en **orden alfabético** para evitar _deadlocks_; `CHECK (quantity >= 0)` como red de seguridad                                                                                                                                                   |
| SQS entrega un mensaje dos veces                | **Idempotencia**: `INSERT INTO processed_messages ... ON CONFLICT DO NOTHING` con el `eventId`, en la **misma transacción** que el trabajo (`processOnce`)                                                                                                                                                                                                            |
| El evento no sale aunque el trabajo se confirmó | **Outbox transaccional** por schema, publicación tras el COMMIT y barrido de paso + respaldo cada hora (ADR-11)                                                                                                                                                                                                                                                       |
| Un mensaje falla siempre                        | **DLQ** por cola (`maxReceiveCount: 3`; 20 en market, ADR-11) + alarma                                                                                                                                                                                                                                                                                                |
| La plaza devuelve 0 o menos de lo necesario     | **Diseño mixto** (ADR-11): por invocación, hasta 3 intentos rápidos con backoff corto. Si se compró algo (aunque sea parcial), se registra y se publica `ingredients.purchased`; bodega pide lo que falte con un nuevo `ingredients.missing`. Si no se compró nada, `ChangeMessageVisibility` con backoff creciente (5, 10, 20, 40 s, hasta 60) y `batchItemFailures` |
| Saturar la API de la plaza con la avalancha     | **Máximo 5 invocaciones simultáneas** de `market-service` desde su cola (`maxConcurrency` de la fuente de eventos; ADR-13)                                                                                                                                                                                                                                            |
| Un lote de mensajes con uno malo                | `reportBatchItemFailures`: solo se reintenta el mensaje que falló                                                                                                                                                                                                                                                                                                     |
| Agotar conexiones de PostgreSQL                 | Pool fuera del handler con `max: 1` + URL _pooled_ de Neon                                                                                                                                                                                                                                                                                                            |
| Pedido masivo bloquea la API                    | `POST /orders` solo inserta y publica en lote (`PublishBatch`), responde `202 Accepted`                                                                                                                                                                                                                                                                               |

### 5.1 Validación de la API de la plaza (12 de noviembre)

Pruebas con `scripts/probe-farmers-market.mjs` (secuenciales y 30 en paralelo, desde Colombia):

| Caso                     | Resultado                         |
| ------------------------ | --------------------------------- |
| `GET ?ingredient=tomato` | `200 { "quantitySold": N }`       |
| Sin `ingredient`         | `400 {}`                          |
| Ingrediente inválido     | `400`                             |
| `POST`                   | `403`                             |
| 30 llamadas en paralelo  | 30 × `200`, sin 429 ni 5xx        |
| `quantitySold`           | 0 a 4, promedio ≈ 2.5; ≈ 17% en 0 |
| Latencia                 | p50 ≈ 608 ms, p95 ≈ 647 ms        |

**Decisiones:**

- 4xx (excepto 429) = no reintentable → DLQ. 429, 5xx, timeout y red = reintentable.
- `quantitySold = 0` es un resultado válido de negocio, no un error.
- Timeout HTTP 3 s; Lambda 30 s; visibility timeout de la cola 180 s (6× la Lambda); `batchSize: 1`; `maxReceiveCount: 20` (reintentar por ceros es normal; ADR-11).
- Concurrencia máxima de `market-service`: 5 (≈ 8 compras/s) con `maxConcurrency` en la fuente de eventos SQS (ADR-13). Se ajusta en la prueba de carga.
- La plaza es el paso más lento del flujo (~0.6 s por compra): el diseño minimiza llamadas
  aprovechando que el excedente de cada compra queda en bodega.

---

## 6. Interfaz (dashboard del gerente)

Principio rector, tomado de Alegra: **"lo hacemos fácil y práctico"**. Una acción principal, estados claros, nada técnico a la vista.

```
┌────────────────────────────────────────────────────────┐
│ Mesa Abierta ● Actualizado hace 2 s  [✨ Asistente] [🍽 Pedir platos] │  ← encabezado
├─────────────┬─────────────┬─────────────┬─────────────┤
│ En curso    │ Entregados  │ Compras hoy │ Agotados    │  ← KPIs
│             │ en 15 s prom│             │             │
├─────────────┴─────────────┴─────────────┴─────────────┤
│ Órdenes en vivo (kanban de 5 columnas)                 │
├────────────────────────────────────────────────────────┤
│ Inventario (barras, escala fija de 0 a 20)             │
├────────────────────────────────────────────────────────┤
│ Historial: Compras | Pedidos | Recetas (tabs)          │
└────────────────────────────────────────────────────────┘

Diálogo de "Pedir platos" (una sola pregunta):
┌────────────────────────────────────────┐
│ ¿Cuántos platos quieres pedir?         │
│ [10] [50] [100] [200]  ← cantidades rápidas │
│ [ 50                                 ] │
│ (más de 100: aviso de que puede tardar)│
│              [Cancelar] [Pedir 50 platos] │
└────────────────────────────────────────┘
```

- **Kanban** de órdenes por estado; las tarjetas se mueven solas y muestran el tiempo relativo ("hace 12 s", "listo en 7 s"). En Entregado solo se ven las últimas 3; "Ver todos los entregados" abre Pedidos filtrado por estado.
- **Color solo para estados:** el inventario va en barras neutras, con ámbar (poco stock) y rojo (agotado) y una etiqueta solo en esos dos; la compra exitosa o fallida usa verde y rojo.
- **Indicador en vivo** junto al título ("Actualizado hace N s"); pasa a gris con "Sin conexión, reintentando..." si falla el _polling_.
- **Estados vacíos con acción** ("Aún no hay pedidos. Pide tu primer lote").
- Historiales con **filtro, paginación y exportar CSV**, y un resumen sobre la tabla que sigue al filtro.
- **Mobile-first**: el gerente puede estar mirando desde el celular en pleno evento.
- **Tiempo real:** un solo `GET /dashboard` devuelve todo lo que muestra la pantalla (KPIs, órdenes activas, inventario, últimas compras y pedidos), consultado por _polling_ cada 2 s que se pausa cuando la pestaña no se ve (`document.hidden`). No hay un endpoint por tabla: ver nota del ADR-06. Mejora futura: API Gateway WebSocket.
- Stack: React + Vite + TypeScript, desplegado en S3 + CloudFront.

---

## 7. Inteligencia artificial

### 7.1 Problema que resuelve

El gerente no técnico necesita respuestas rápidas en pleno evento ("¿qué se está agotando?", "¿por qué hay pedidos esperando?") sin navegar tablas. Inspirado en **Alegra Bot** (IA dentro del producto) y **Alegra MCP** (IA fuera del producto).

### 7.2 Diseño

- **Agente con _tool use_:** el modelo no inventa cifras; elige una herramienta, el backend la ejecuta contra los servicios y el modelo redacta con datos reales.
- **Tools de lectura:** `get_inventory`, `get_orders_summary(from, to)`, `get_purchase_history(ingredient?, onlyFailed?, todayOnly?)`, `get_recipes`. `get_inventory` devuelve ya calculadas las listas `outOfStock` (stock 0) y `lowStock` (1 o 2): las calcula el código, no el modelo.
- **Tool de acción con confirmación (_human-in-the-loop_):** `propose_order(dishes)` crea un **borrador**; el pedido real solo se crea cuando el gerente confirma con un clic (`POST /ai/drafts/:id/confirm`). La IA nunca ejecuta sola una acción con efectos.
- **Respuestas estructuradas:** `{ text, table? }` → la UI pinta tablas exportables.
- **Sugerencias** de preguntas siempre visibles: una fila de botones sobre el campo de texto, que se desliza de lado en celular y omite las que el gerente ya hizo.
- **Conversación:** el panel reenvía las últimas 10 preguntas con sus respuestas (20 turnos) y un botón "Nueva conversación" limpia el chat y genera otro `conversationId`.
- **Trazabilidad:** cada _tool call_ queda en logs (tool, input, duración, `conversationId`).
- **Alcance acotado:** solo datos del restaurante; límites de tamaño de entrada y de pasos del agente.

### 7.3 Bonus (solo si el núcleo está desplegado)

**Servidor MCP** que expone las **mismas tools** (una sola fuente de verdad), para consultar la operación desde Claude, Cursor u otro cliente MCP. El SDK de MCP es una librería de protocolo, no un framework HTTP.

---

## 8. Seguridad

- Secretos (URL de la base, API key del modelo) en **SSM Parameter Store**, nunca en el repo.
- Un usuario de base de datos **por servicio**, con permisos solo sobre su schema.
- Roles IAM de **mínimo privilegio** por Lambda: políticas explícitas con las acciones y los recursos exactos (no `grantRead`), y `grantPublish` solo sobre el topic.
- Validación de entrada en cada endpoint (`quantity` entero entre 1 y 500).
- **Rate limiting / throttling** en API Gateway para proteger el botón de pedidos y el endpoint de IA.
- CORS restringido al dominio de CloudFront.
- La app es pública por requisito del reto; en producción iría detrás de autenticación (p. ej. Cognito).

### 8.1 Revisión de seguridad (16 de noviembre)

| Área       | Resultado                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IAM        | Mínimo privilegio en todos los roles: `ssm:GetParameter` solo sobre la contraseña de su servicio (o la API key del proveedor activo en `ai`), `sns:Publish` solo sobre el topic, permisos de SQS solo sobre la cola propia, DynamoDB con las acciones exactas de cada Lambda. Sin `*` salvo `cloudfront:CreateInvalidation` del `BucketDeployment` de CDK (solo en despliegue).                     |
| CORS       | Probado contra la API: un origen ajeno no recibe `access-control-allow-origin`; el dominio de CloudFront sí, con `GET, POST` y solo `content-type`.                                                                                                                                                                                                                                                 |
| Secretos   | Ninguno en el árbol ni en el historial de git (URLs con contraseña, llaves de AWS, Gemini, Anthropic, Neon y llaves privadas). Todos en SSM; los scripts leen la URL directa de SSM o de la terminal.                                                                                                                                                                                               |
| Throttling | Stage `$default` a 20 req/s con ráfaga de 50; `POST /ai/ask` además con 10/min por IP y 60/min global. **Riesgo conocido, aceptado:** `POST /orders` acepta hasta 500 platos por petición con el mismo límite de 20 req/s, así que un cliente podría pedir miles de platos por segundo. No se agrega _throttling_ por ruta en el reto (§13); en producción, AWS WAF con una regla de límite por IP. |

---

## 9. Calidad, pruebas y observabilidad

- **TypeScript estricto**, ESLint + Prettier, _conventional commits_.
- **Unitarias (Vitest):** selección de receta, cálculo de faltantes, backoff, validaciones.
- **Integración:** transacción de inventario contra PostgreSQL real (contenedor local), idempotencia, concurrencia (N reservas simultáneas no dejan stock negativo).
- **E2E:** pedir X platos en el entorno desplegado y esperar que todos lleguen a `DELIVERED`.
- **Prueba de carga:** 200 platos de golpe; medir tiempo hasta la última entrega y revisar que la DLQ quede vacía.
- **CI (GitHub Actions):** en cada push y PR corre `npm run check` (lockfile, formato, lint, tipos, tests y CDK) y, en otro job, los tests de integración contra PostgreSQL 17.
- **Observabilidad:** logs JSON estructurados con `correlationId`; duración por invocación con las métricas de Lambda en CloudWatch (`Duration`, `Errors`, `Throttles`, `ConcurrentExecutions`) y las líneas `REPORT` de cada invocación (duración, arranque en frío, memoria), consultables con Logs Insights; alarma si la DLQ recibe mensajes.
- **Mejora futura:** medir por separado el tiempo en la base y en la plaza dentro de cada invocación (campos `dbMs` y `marketMs` en los logs), para saber qué parte de la duración de market es la plaza y cuál PostgreSQL.

### 9.1 Resultados de las pruebas (16 de noviembre)

| Prueba      | Cómo se corre                                                                             | Qué verifica                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| E2E         | `npm run e2e` (contra lo desplegado)                                                      | 3 platos llegan a `DELIVERED` en menos de 3 min y pasan las verificaciones de abajo                                                           |
| Carga       | `npm run load-test [-- N]` (200 por defecto)                                              | Tiempo total, p50 y p95 por plato, compras e intentos en 0, y las verificaciones de abajo                                                     |
| Integración | `npm run test:integration` (PostgreSQL 17 en Docker; en la CI, un servicio de PostgreSQL) | Dos reservas simultáneas del mismo ingrediente no dejan stock negativo; el mismo mensaje entregado dos veces a la vez se procesa una sola vez |

**Verificaciones al cerrar un lote** (`scripts/lib/batch-run.mjs`, solo lectura, URL directa desde SSM): ninguna orden del lote fuera de `DELIVERED`, ninguna reserva del lote sin `RESERVED`, ningún ingrediente negativo, inventario igual a la suma de `warehouse.movements`, las cinco DLQ vacías y ningún outbox con eventos sin publicar.

**Prueba de carga, 16 de noviembre (lote `ed98a02f`, 200 platos en un solo `POST /orders`):**

| Métrica                                                | Valor                                                                                            |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Tiempo total (primera orden creada → última entregada) | **33,1 s**                                                                                       |
| Por plato p50 / p95 / máx.                             | **23,9 s / 32,4 s** / 33,1 s                                                                     |
| Intentos en la plaza                                   | 656: **522 con compra**, **134 en 0** (20 %, coherente con el ≈ 17 % de §5.1)                    |
| Unidades compradas                                     | 1 372                                                                                            |
| Errores y throttles de Lambda en la ventana            | 0 y 0 (concurrencia máxima de la cuenta: 13)                                                     |
| Verificaciones                                         | Todas OK: 200 `DELIVERED`, sin negativos, inventario cuadrado, DLQ vacías, outbox sin pendientes |

E2E del mismo día: 3 platos en 7,6 s, verificaciones OK.

**Logs y métricas de la prueba de carga** (CloudWatch Logs Insights sobre los grupos `FreeLunch*`, 14:51:30–14:56 UTC):

| Consumidor | Invocaciones | Duración media / p95 / máx. | Arranques en frío | Memoria máx. (de 256 MB) |
| ---------- | ------------ | --------------------------- | ----------------- | ------------------------ |
| orders     | 677          | 31 / 59 / 1 016 ms          | 2                 | 116 MB                   |
| dashboard  | 588          | 43 / 122 / 1 096 ms         | 2                 | 117 MB                   |
| kitchen    | 187          | 122 / 534 / 1 301 ms        | 2                 | 117 MB                   |
| warehouse  | 175          | 219 / 593 / 1 364 ms        | 2                 | 123 MB                   |
| market     | 417          | 229 / 829 / 2 755 ms        | 5                 | 143 MB                   |

- **0 logs `warn` o `error`, 0 _timeouts_** (`Task timed out` / `Runtime exited`), 0 errores y 0 throttles de Lambda.
- market: 413 invocaciones con `ingredients purchased` y solo 4 con `nothing bought, retrying later` (backoff con `ChangeMessageVisibility`, ADR-11): los intentos en 0 casi siempre se resuelven con los reintentos rápidos dentro de la misma invocación.
- Colas: el mensaje más viejo nunca pasó de 5 s (market) ni de 2 s en las demás; ninguna acumula backlog. Las cinco alarmas de DLQ siguen en `OK`.
- Los máximos de ~1 s coinciden con los arranques en frío (los primeros mensajes del lote); los p95 caben con holgura en los timeouts (10 s, 30 s en market) y la memoria usa a lo sumo el 56 % de 256 MB.

**Sin ajustes de concurrencia.** El cuello de botella es la plaza (la mayor parte del tiempo los platos están en `BUYING`), no la base ni las colas: sin errores, sin throttles y sin mensajes en DLQ. Subir `maxConcurrency` de market por encima de 5 (ADR-13) bajaría el p95, pero la plaza solo se validó con 30 llamadas en paralelo y 33 s para 200 platos ya es aceptable.

**Los tests de integración detectan lo que prueban:** un pool de prueba espera 200 ms después de leer el stock para que las dos transacciones se solapen siempre. Al quitar el `FOR UPDATE` de `lockStock`, el test de reservas falla (la segunda transacción intenta descontar stock que ya no existe); al romper la marca de `processed_messages`, el del duplicado falla (el tomate se descuenta dos veces).

---

## 10. Estructura del repositorio

```
.
├── docs/
│   ├── PLANNING.md            ← este documento
│   └── AI.md                  ← anexo de IA
├── infra/                     ← AWS CDK (TypeScript), un stack por servicio
├── services/
│   ├── orders/   (src/handlers, src/domain, src/infra, test/)
│   ├── kitchen/
│   ├── warehouse/
│   ├── market/
│   ├── dashboard/             ← proyección de lectura (ADR-10)
│   └── ai/
├── packages/
│   └── shared/                ← tipos de eventos, logger, cliente de DB, errores
├── web/                       ← dashboard (React + Vite)
├── db/migrations/             ← SQL por schema
├── scripts/                   ← migraciones, build del dashboard, E2E, carga, integración y limpieza
├── .claude/                   ← configuración de Claude Code: permisos y skills del proyecto
├── .github/workflows/ci.yml
├── CLAUDE.md                  ← convenciones del repo
└── README.md
```

Cada servicio separa **dominio** (reglas puras, testeables sin AWS) de **infraestructura** (SQS, SNS, PostgreSQL). Así la lógica se prueba rápido y el proveedor se puede cambiar sin tocar las reglas.

---

## 11. Registro de decisiones (ADR)

| #      | Decisión                                                                              | Alternativas                                                            | Motivo                                                                                                                          |
| ------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| ADR-01 | Serverless en AWS                                                                     | Microservicios en Docker sobre EC2                                      | PLUS del reto, stack de Alegra, escala sola, menor riesgo de costo                                                              |
| ADR-02 | SNS + SQS (fan-out)                                                                   | Llamadas HTTP directas; EventBridge                                     | Desacople, absorbe picos, cada servicio con su cola y DLQ. EventBridge es alternativa válida                                    |
| ADR-03 | PostgreSQL en Neon                                                                    | DynamoDB; RDS                                                           | Transacciones y SQL para reportes; evita VPC + NAT de pago                                                                      |
| ADR-04 | Un schema y usuario por servicio                                                      | Una base por servicio                                                   | Aislamiento real sin multiplicar costos                                                                                         |
| ADR-05 | AWS CDK en TypeScript                                                                 | Serverless Framework                                                    | Deseable en la vacante, mismo lenguaje que el código                                                                            |
| ADR-06 | Polling cada 2 s                                                                      | API Gateway WebSocket; SSE                                              | Lambda no mantiene conexiones; suficiente para un gerente                                                                       |
| ADR-07 | Agente con tools + confirmación                                                       | Chatbot sin datos; IA que ejecuta sola                                  | Respuestas con datos reales; ninguna acción sin aprobación humana                                                               |
| ADR-08 | TypeScript 6 en todo el repo                                                          | TS 7; TS 7 + alias a TS 6 para ESLint                                   | Una sola versión del compilador; typescript-eslint aún no soporta TS 7 (ver nota)                                               |
| ADR-09 | Migraciones con dbmate (SQL puro)                                                     | node-pg-migrate; Prisma/Drizzle; Flyway                                 | Un binario sin ORM ni JVM, SQL plano versionado, transacción por migración (ver nota)                                           |
| ADR-10 | Proyección de lectura en `dashboard-service`                                          | Una Lambda que lee varios schemas; agregador HTTP sobre las APIs        | Un solo `GET /dashboard` sin romper el aislamiento ni multiplicar invocaciones (ver nota)                                       |
| ADR-11 | Outbox transaccional con barrido de paso                                              | Publicar antes o después del COMMIT; barrido programado cada 1 o 15 min | Solo se publica lo confirmado, sin eventos perdidos ni fantasma y sin gastar la cuota de Neon (ver nota)                        |
| ADR-12 | Bodega guarda la solicitud de cada orden                                              | Agregar la receta a `ingredients.purchased`; consultar a cocina         | El contrato de §4.4 no cambia y bodega no depende de otro servicio para reintentar (ver nota)                                   |
| ADR-13 | `maxConcurrency` en la fuente de eventos (2 por defecto, 5 en market)                 | Concurrencia reservada de 5 en market; consumidores sin límite          | Limita las llamadas a la plaza y la carga en Neon sin _throttling_; con 1000 ejecuciones la API siempre tiene libres (ver nota) |
| ADR-14 | Tools de lectura del agente sobre las APIs HTTP de los servicios                      | Proyectar intentos de compra y recetas en dashboard                     | La proyección no tiene las compras fallidas; leer por API respeta el aislamiento sin cambiar el contrato de eventos (ver nota)  |
| ADR-15 | Persistencia políglota: borradores de la IA en DynamoDB con TTL                       | Schema `ai` en Neon                                                     | PostgreSQL para lo transaccional; DynamoDB para datos temporales que se leen por id (ver nota)                                  |
| ADR-16 | Interfaz `LlmClient` con Gemini (plan gratuito) por defecto y Claude como alternativa | Solo Claude; solo Gemini                                                | Demo sin costo sin atar el agente a un proveedor; respaldo de modelos ante 429 o falta de respuesta en 10 s (ver nota)          |

**Nota ADR-06 (13 de noviembre).** El dashboard no consulta un endpoint por tabla: un solo `GET /dashboard` devuelve todo lo que muestra la pantalla (KPIs, órdenes activas, inventario, últimas compras y pedidos), con _polling_ cada 2 s que se pausa cuando la pestaña no se ve (`document.hidden`). **Motivo:** con la pestaña abierta todo el día, cada endpoint consultado cada 2 s son ~1.3 millones de invocaciones al mes (30 días × 86 400 s ÷ 2 s), más que la capa gratuita de Lambda (1 millón). Con un solo endpoint el costo y la carga en la base se dividen entre el número de endpoints que habría tenido la pantalla.

**Nota ADR-08 (12 de noviembre).** El repo empezó con TypeScript 7, pero TS 7 todavía no expone una API de JavaScript (se espera en 7.1) y typescript-eslint la necesita para el lint con tipos; con TS 7 falla con _"typescript-eslint does not support TS 7.0"_. Se evaluó la solución oficial de Microsoft (TS 7 para `tsc` y un alias de `typescript` a `@typescript/typescript6` para las herramientas), pero implica dos compiladores con versiones y comportamientos distintos entre CI, editor y lint. Para un proyecto de este tamaño la velocidad de TS 7 no compensa esa complejidad. Se usa `typescript@~6.0.3` (solo parches, porque typescript-eslint soporta `<6.1.0`). **Se revisa** cuando typescript-eslint soporte TS 7.1+.

**Nota ADR-09 (13 de noviembre).** Las migraciones viven en `db/migrations/` como SQL con secciones `-- migrate:up` / `-- migrate:down` y se aplican con `npm run db:migrate -- <status|migrate|rollback>`, que valida que `DATABASE_URL_DIRECT` sea la URL **directa** de Neon (sin `-pooler`, con `sslmode`) y bloquea `create`/`drop`/`up`. Los roles de servicio se crean `NOLOGIN`; `npm run db:set-passwords` les da `LOGIN` y contraseña desde variables de entorno cargadas desde SSM, así que ninguna contraseña queda en el repo. Los roles se crean por SQL y no desde la consola de Neon, porque los de la consola entran a `neon_superuser`.

**TLS hacia Neon.** `pg` v8 hoy trata `sslmode=require` como `verify-full` y avisa que eso cambia en `pg` v9 (pasaría a cifrar sin verificar el certificado). El cliente de DB de los servicios declara la verificación explícita (`sslmode=verify-full` o `ssl: { rejectUnauthorized: true }`) para no depender de ese valor por defecto.

**Nota ADR-10 (13 de noviembre).** `GET /dashboard` (nota del ADR-06) necesita datos de `orders`, `warehouse` y `market`. Leer los tres schemas desde una Lambda rompería la regla de que ningún servicio lee el schema de otro, y un agregador que llame a las tres APIs multiplicaría las invocaciones por consulta (1 + 3), justo lo que el ADR-06 quiere evitar. Por eso se crea `dashboard-service`: un servicio con **su propio schema** y su cola SQS, que consume los eventos existentes y mantiene una vista lista para leer (KPIs, órdenes activas, inventario, últimas compras y pedidos). `GET /dashboard` es una sola consulta a un solo schema.

- **Consecuencias:** un consumidor más, idempotente con `processed_messages` como los demás; la vista es eventualmente consistente (cientos de milisegundos de atraso, imperceptibles con _polling_ cada 2 s). Para proyectar el inventario, los eventos de bodega llevan el stock resultante de cada ingrediente (contrato en §4.4).
- **Stock inicial:** los 5 por ingrediente se cargan antes de que exista cualquier evento, así que la proyección no puede enterarse de ellos. `warehouse.inventory` se siembra en la migración de bodega (5 por ingrediente, versión 0, del enunciado). **Excepción de una sola vez:** `dashboard-service` se desplegó el 15 de noviembre, cuando bodega ya había procesado pedidos (10 platos el 14 de noviembre), así que sembrar otra vez 5 con versión 0 habría dejado mal los ingredientes que ningún evento posterior tocara. La migración de `dashboard` hace un _backfill_ (`INSERT … SELECT ingredient, quantity, version FROM warehouse.inventory WHERE warehouse_id = 'main'`). Es válido porque la corre el rol administrador (`neondb_owner`) y solo una vez: `dashboard_service` sigue sin permisos sobre el schema `warehouse` y ninguna Lambda lee otro schema. Como todo cambio real de bodega incrementa la versión, los eventos posteriores (versión mayor) reemplazan lo copiado y los atrasados se descartan. Las órdenes y compras anteriores al despliegue no se copian: `orders` y `market` siguen siendo su fuente (`GET /orders`, `GET /purchases`).
- **Endpoints por servicio:** se mantienen para consultas puntuales que no van por _polling_ (historiales con filtro, paginación y CSV).
- **IA (ADR-07):** las tools de lectura del agente (`get_inventory`, `get_orders_summary`, `get_purchase_history`) podían leer de esta misma proyección a través de la API de `dashboard-service`. El ADR-14 lo precisó: `get_inventory` y `get_orders_summary` sí leen de ella, pero las compras fallidas y las recetas se leen por las APIs de market y kitchen.

**Nota ADR-11 (13 de noviembre).** Confirmar el trabajo en PostgreSQL y publicar el evento en SNS son dos sistemas sin una transacción común. Opciones evaluadas:

| Opción                                                | Qué falla                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Publicar después del COMMIT, sin outbox               | Si SNS falla después del COMMIT, el reintento de SQS ve el mensaje como procesado (`processOnce`) y **el evento se pierde**.                                                                                                                  |
| Publicar antes del COMMIT, con `eventId` determinista | Si el COMMIT falla después de publicar, el evento publicado describe un trabajo revertido (**fantasma**). El reintento puede calcular otro resultado (el stock cambió) y, con el mismo `eventId`, los consumidores **descartan el correcto**. |
| **Outbox transaccional** (elegida)                    | Solo se publica lo que quedó confirmado. Costo: una tabla por schema y un mecanismo de barrido para los pendientes.                                                                                                                           |

- **Tabla:** `<svc>.outbox (event_id uuid pk, event jsonb, created_at, published_at null)`, con índice parcial sobre los pendientes; `event` es el sobre completo de §4.4. Cada servicio que publica la crea en su propia migración.
- **Escritura:** el evento se inserta dentro de `processOnce`, en la misma transacción que el trabajo y la marca de `processed_messages`. `POST /orders` igual: las órdenes y sus `order.created` van en una sola transacción.
- **Publicación normal:** justo después del COMMIT (`PublishBatch`) y luego se marca `published_at`.
- **Si esa publicación falla:** el consumidor reporta el mensaje en `batchItemFailures`. SQS lo reintenta, `processOnce` lo ve como duplicado y no repite el trabajo, y el barrido de paso publica el evento atascado. `POST /orders` responde `202` igual (el trabajo quedó confirmado) y su evento sale en el siguiente barrido.
- **Barrido de paso:** cada invocación de una Lambda del servicio, al empezar, publica los pendientes de su propio outbox con la conexión que ya tiene (`FOR UPDATE SKIP LOCKED`, solo filas con más de 30 s para no competir con la publicación normal de otra invocación en curso).
- **Respaldo:** un mismo cron de EventBridge Scheduler cada hora en el minuto 0 (`cron(0 * * * ? *)`) para todos los servicios, que corre el mismo barrido. Cubre el caso sin actividad posterior, por ejemplo un `POST /orders` cuya publicación falló y después del cual nada más toca `orders`.
- **Nunca llamadas de red lentas dentro de una transacción.** Una transacción abierta retiene los bloqueos de fila (p. ej. el inventario) y la única conexión del pool. `market-service` compra en la plaza **fuera** de la transacción y después registra la compra y el `ingredients.purchased` con `processOnce`. Antes de comprar consulta si el `eventId` ya está en `processed_messages`, para no volver a comprar en una reentrega ya procesada. Si la Lambda muere entre la compra y el registro, el reintento compra de nuevo: la plaza no tiene clave de idempotencia y el excedente entra al inventario, así que se acepta. **Excepción aceptada:** publicar en SNS dentro del barrido (`sweepOutbox`), porque es rápido (decenas de ms) y solo bloquea filas del outbox con `SKIP LOCKED`, que los demás saltan en vez de esperar.
- **Compras en la plaza (diseño mixto).** Cada mensaje de `ingredients.missing` se atiende así:
  - **Por invocación:** hasta 3 intentos rápidos por ingrediente faltante, con backoff corto (cientos de ms, con _jitter_). **Los ingredientes se compran en paralelo**: en secuencia, una receta de 6 ingredientes llegaría a 18 llamadas × 3 s = 54 s, más que el timeout. En paralelo son unos 2 s por mensaje en el caso típico (3 × 0.6 s) y menos de 10 s en el peor (3 × timeout HTTP de 3 s más los backoffs), sin importar cuántos falten. Caben en los 30 s de la Lambda con `batchSize: 1`. Con concurrencia máxima de 5 (ADR-13) y hasta 6 ingredientes son ~30 llamadas simultáneas, lo que la plaza aguantó en §5.1.
  - **Cada intento se registra en `market.purchases`**, incluidos los de `quantity_sold = 0`, cada uno en **su propia transacción corta** justo después de la llamada, sin `processOnce` ni eventos. Así el historial y la IA pueden mostrar las compras fallidas. `market.purchases` es un historial de intentos, no la fuente de verdad del stock: si la Lambda muere y el mensaje se reintenta, los intentos ya registrados quedan y se suman los nuevos.
  - **Si se compró algo, aunque sea parcial:** se emite `ingredients.purchased` con lo conseguido, con `processOnce` (marca el mensaje y escribe el outbox; los intentos ya quedaron registrados). Bodega suma el stock y reintenta la reserva; si todavía falta algo, emite un **nuevo** `ingredients.missing` (otro `eventId`) y empieza otro ciclo. No hace falta que market recuerde compras parciales entre reintentos.
  - **Si no se compró nada:** los intentos quedan en `market.purchases`, pero no se publica nada y el mensaje no queda marcado en `processed_messages`. La Lambda llama a `ChangeMessageVisibility` con un backoff según `ApproximateReceiveCount` (recepción _n_ → `min(5 × 2^(n−1), 60)` s: 5, 10, 20, 40, 60, 60…) y reporta el mensaje en `batchItemFailures`.
  - **El backoff corto aplica solo cuando no se compró nada.** Si se compró algo pero la publicación falló después del COMMIT, la visibilidad **no** se toca: el mensaje vuelve con el visibility timeout de la cola (180 s), mayor que los 30 s del barrido, y el reintento sale como duplicado mientras el barrido publica el evento.
  - **`maxReceiveCount: 20` solo en la cola de market**, porque reintentar por ceros es normal. Antes de la DLQ son 19 esperas (5 + 10 + 20 + 40 + 15 × 60 = 975 s ≈ 16 min) y hasta 60 llamadas. Con ≈ 17 % de ceros por llamada (§5.1), agotarlas por mala suerte es despreciable: la DLQ solo recibe fallas reales. Se mantienen `batchSize: 1`, timeout de 30 s y concurrencia máxima de 5 (ADR-13).
  - **Permiso `sqs:ChangeMessageVisibility`:** CDK ya se lo concede a todo consumidor sobre **su propia** cola (`SqsEventSource` usa `grantConsumeMessages`, que lo incluye). Se acepta así: solo market lo usa, y un test de CDK verifica que la política de cada consumidor apunta solo a la cola de su servicio. Se descartó un `Deny` explícito en los demás: es frágil si el poller de Lambda o CDK empiezan a usar ese permiso.

**Costo en Neon.** Plan Free: 100 CU-h por proyecto al mes, y el cómputo se suspende tras 5 min sin actividad. Cálculos con el mínimo de 0,25 CU y un mes de 30 días (720 h):

| Barrido                | Tiempo encendido por el barrido           | CU-h al mes                              | Decisión                                                                                                                                 |
| ---------------------- | ----------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Programado cada minuto | 720 h: la base nunca pasa 5 min inactiva  | 720 × 0,25 = **180** (180 % de la cuota) | Descartado: la cuota se agota hacia la mitad del mes (100 ÷ 0,25 = 400 h encendida) y la base queda suspendida el resto del mes.         |
| Programado cada 15 min | ~5 de cada 15 min: 240 h                  | 240 × 0,25 = **60** (60 % de la cuota)   | Descartado: gasta la mayoría de la cuota sin nada que barrer, deja 40 CU-h para el uso real y recupera en hasta 15 min.                  |
| De paso (elegido)      | 0: corre cuando la base ya está despierta | **0**                                    | Una consulta por invocación sobre el índice parcial. Recupera en el siguiente reintento de SQS.                                          |
| Respaldo cada hora     | ~5 min por hora en el peor caso: 60 h     | 60 × 0,25 = **15** (15 % de la cuota)    | Elegido como red de seguridad. Alineado para que todos los servicios compartan un solo despertar; si la base ya está despierta, no suma. |

- **Consecuencias:** la entrega es _al menos una vez_. Si la Lambda muere entre publicar y marcar `published_at`, o el barrido coincide con una publicación en curso, el evento sale dos veces con el mismo `eventId` y `processOnce` descarta la copia. Con el outbox, un mismo `eventId` siempre describe el mismo trabajo confirmado.
- **Peor caso de atraso:** una hora, solo si SNS falla justo después del COMMIT y no hay más actividad en el servicio.
- **Permisos:** todas las Lambdas del servicio barren, incluidas las de lectura, así que todas necesitan `sns:Publish` sobre el topic.
- **Retención:** los servicios no tienen `DELETE`, así que las filas publicadas se acumulan. El índice parcial mantiene barato el barrido; la limpieza queda como trabajo futuro.

**Nota ADR-12 (14 de noviembre).** `ingredients.purchased` solo trae `orderId` y lo comprado (§4.4), pero bodega debe reintentar la reserva de **toda** la receta en la misma transacción. Como no lee el schema de cocina, guarda lo pedido al recibir `ingredients.requested` en `warehouse.reservation_requests` (`WAITING` → `RESERVED`). Al llegar una compra: bloquea la solicitud, bloquea en orden alfabético todos los ingredientes involucrados (compra ∪ receta), suma la compra (movimiento `PURCHASE`) y reintenta la reserva. Una compra para una orden ya reservada o desconocida solo suma al inventario: la mercancía existe y queda para otras órdenes.

**Nota ADR-13 (14 de noviembre).** La cuenta de AWS tiene un límite de 10 ejecuciones concurrentes de Lambda (`UnreservedConcurrentExecutions: 10`) y AWS exige dejar al menos 10 sin reservar, así que la concurrencia reservada de 5 que pedía §5.1 no se puede desplegar. Se usa `maxConcurrency` en la fuente de eventos SQS: limita igual las invocaciones simultáneas (y por tanto las llamadas a la plaza) y, a diferencia de la reservada, no provoca _throttling_ de la Lambda, que con SQS incrementa `ApproximateReceiveCount` sin trabajo real.

- **Todas las colas con `maxConcurrency: 2`** (valor por defecto de `ServiceQueue`): con 4 consumidores (orders, kitchen, warehouse, market) suman como máximo 8 de las 10 ejecuciones, y siempre quedan al menos 2 para las Lambdas de la API (`POST /orders`, lecturas). `maxConcurrency` no admite menos de 2. Un servicio nuevo con cola (p. ej. `dashboard`, 15 de noviembre) obliga a revisar esta suma.
- **Market sube a 5** cuando AWS apruebe el aumento de cuota de ejecuciones concurrentes que se va a solicitar; entonces se revisa también el límite del resto. Con 2, la plaza recibe ≈ 3 compras/s: el flujo es más lento pero cada mensaje cabe igual en el timeout.

**Actualización ADR-13 (15 de noviembre).** AWS aprobó el aumento de cuota: la cuenta pasa a **1000 ejecuciones concurrentes**. Market sube a `maxConcurrency: 5` (≈ 8 compras/s, ~30 llamadas simultáneas a la plaza en el peor caso, lo que aguantó en §5.1). Los demás consumidores (orders, kitchen, warehouse y el nuevo `dashboard`) se quedan en 2: con 1000 ejecuciones ya no los limita la cuenta, sino no saturar las conexiones de Neon (plan Free) con trabajo que solo es de DB; se revisan en la prueba de carga (16 de noviembre). La suma máxima de consumidores es 2 × 4 + 5 = 13, muy lejos del límite, así que la API siempre tiene ejecuciones libres. Se mantiene `maxConcurrency` y no concurrencia reservada por la misma razón de antes: la reservada provoca _throttling_ con SQS.

**Nota ADR-14 (15 de noviembre).** `dashboard.purchases` solo guarda las compras logradas (`ingredients.purchased`); los intentos fallidos viven en `market.purchases` y las recetas en `kitchen`. Para que el agente responda "¿qué compras fallaron hoy?" sin cambiar el contrato de §4.4, sus tools leen por las **APIs HTTP** de cada servicio, nunca otro schema: `get_inventory` y `get_orders_summary` vía `dashboard-service` (`GET /dashboard` y un nuevo `GET /dashboard/orders/summary?from&to`), `get_purchase_history` vía `GET /purchases` de market (últimos 100 intentos, incluidos los de `quantitySold = 0`) y `get_recipes` vía `GET /recipes` de kitchen. Confirmar un borrador llama a `POST /orders`.

**Nota ADR-15 (15 de noviembre).** Los borradores de `propose_order` son temporales y se leen por id, así que van en una tabla **DynamoDB on-demand** con TTL de **15 minutos**, con permisos IAM solo para `ai-service`. `POST /ai/drafts/:id/confirm` hace una **escritura condicional** (`status = PENDING` y no vencido, porque el TTL de DynamoDB borra con atraso): un doble clic no crea dos pedidos. PostgreSQL sigue siendo la base de todo lo transaccional.

**Nota ADR-16 (15 de noviembre).** Para la demo el asistente usa **Gemini en su plan gratuito**, sin costo. El agente y sus tools no dependen del proveedor: hablan con la interfaz `LlmClient` (`services/ai/src/domain/llm.ts`), con dos implementaciones en `src/infra/llm`: Gemini (REST `generateContent`) y Claude (SDK de Anthropic, se conserva). Se elige con `LLM_PROVIDER` (por defecto `gemini`); el stack `FreeLunchAi` solo da `ssm:GetParameter` sobre la key del proveedor activo (`/alegra-free-lunch/ai/gemini-api-key`).

- **Modelos (`GEMINI_MODELS`):** `gemini-3.5-flash-lite` primero y `gemini-3-flash-preview` de respaldo (orden invertido el 16 de noviembre: Flash se colgó dos veces en el paso final y Flash-Lite respondió en 1 a 3 s; el respaldo también se activa si un modelo no responde en 10 s). Verificados el 15 de noviembre de 2026 en la página de precios de Google AI Studio (plan gratuito) y con la key del proyecto (≈ 1,5 s por llamada; el 18 de noviembre se midieron de 0,8 a 9 s, ver §13.1). `gemini-3.8-flash` y `gemini-3.6-flash` también figuran como gratuitos, pero no respondieron en 30 s, más que el límite del agente.
- **429 y timeout:** si un modelo responde 429, o no responde en 10 s habiendo otro de respaldo, se marca agotado por un minuto (en la Lambda caliente) y se pasa al siguiente. Solo esos dos casos cambian de modelo: los demás errores, incluido un 503, se reportan (ver §13.1). Sin modelos libres, o si se acaban los 24 s del agente, el gerente ve "El asistente está ocupado, intenta en un minuto." (429). El log registra qué modelo respondió cada pregunta (`agent answered`).
- **Privacidad:** en el plan gratuito **Google usa el contenido para mejorar sus productos**. Se acepta **solo porque son datos de prueba** de una demo (inventario, órdenes y compras ficticias, sin datos personales). Con datos reales se usaría el plan de pago de Gemini o Claude, que no entrenan con el contenido.
- **Formato de respuesta:** con Claude se usa salida estructurada (`{ text, table }`); con Gemini la respuesta se exige con `responseJsonSchema` (`responseMimeType: application/json`) y `parseAnswer` la valida; si no llega bien, se muestra el texto sin tabla.

---

## 12. Plan de trabajo (7 días)

> «Día 1» a «Día 7» son **etapas del plan, no fechas**. Cada etapa indica la fecha en que se completó; las referencias a «el día N» dentro de esta sección apuntan a esas etapas.

### Día 1 — Planificación y base desplegada

_Completada el 13 de noviembre (el plan, el monorepo y el CI, el 12; Neon y la base desplegada, el 13)._

- [x] `PLANNING.md` (este documento) — **primer commit del repo**
- [x] Probar la API de la plaza (método, respuesta, ceros, rate limit) y documentar resultados
- [x] Monorepo: workspaces, TypeScript, ESLint, Prettier, Vitest
- [x] Neon: proyecto en la misma región que AWS, schemas, usuarios y migraciones
- [x] CDK: stack base (API Gateway + una Lambda que lee de PostgreSQL) **desplegado**
- [x] CI con GitHub Actions

### Día 2 — Pedidos y cocina

_Completada el 14 de noviembre._

- [x] `packages/shared`: tipos de eventos, logger, cliente de DB, idempotencia
- [x] SNS topic
- [x] Colas con DLQ y filtros (`ServiceQueue`: cada servicio que consume tiene su cola con DLQ, alarma y filtro por tipo de evento)
- [x] `orders-service`: `POST /orders` (202 + publicación en lote con outbox, ADR-11)
- [x] `orders-service`: `GET /orders`, proyección de estados (cola con DLQ y consumidor que solo avanza: `order.recipe_assigned` → `WAITING_INGREDIENTS`, `ingredients.missing` → `BUYING`)
- [x] `kitchen-service`: catálogo de recetas, asignación aleatoria, `GET /recipes`
- [x] Tests unitarios del dominio

### Día 3 — Bodega y plaza (flujo completo)

_Completada el 14 de noviembre (los tests de integración, el 16)._

- [x] `warehouse-service`: transacción de reserva, movimientos, recepción de compras, `GET /inventory`; migración con columna `version` y siembra de 5 por ingrediente con versión 0 (§4.4, ADR-10)
- [x] `market-service`: compra con backoff + jitter, concurrencia máxima 5 (ADR-13), `GET /purchases`
  - **Diseño mixto de reintentos** (ADR-11, "Compras en la plaza"): hasta 3 intentos rápidos por invocación; compra parcial → `ingredients.purchased`; sin compra → `ChangeMessageVisibility` con backoff creciente y `batchItemFailures`.
  - **`batchSize: 1`, timeout de 30 s, `maxReceiveCount: 20` y concurrencia máxima de 5** (§5.1, ADR-13). El consumidor procesa en secuencia: ≈ 2 s por mensaje en el caso típico y menos de 10 s en el peor. El visibility timeout sale solo de `ServiceQueue` (6 × 30 s = 180 s) y supera los 30 s del barrido.
- [x] Tests de integración: concurrencia sin stock negativo, idempotencia (hechos el día 6 contra PostgreSQL real, §9.1)
- [x] **Hito:** pedir 50 platos y verlos llegar a `DELIVERED` (10 platos verificados el día 3: todos `DELIVERED` en < 30 s, inventario sin negativos y cuadrado con los movimientos, DLQ y outbox vacíos; los 50 quedan para la prueba de carga; el día 6 llegaron 200 en 33 s, §9.1)

### Día 4 — Dashboard

_Completada el 15 de noviembre._

- [x] `dashboard-service` (ADR-10): schema, rol y migración propios (con el _backfill_ del inventario desde `warehouse.inventory`, cantidad y versión actuales; ADR-10); consumidor idempotente de los eventos; `GET /dashboard` (desplegado el 15 de noviembre: 5 platos `DELIVERED` en ~6 s en `GET /dashboard`, inventario idéntico a `GET /inventory` en cantidad y versión, DLQ vacías)
- [x] KPIs, botón de pedido (diálogo de una sola pregunta), kanban de órdenes con conteo por columna y "+N más", inventario en barras (neutras; ámbar con poco stock, rojo agotado)
- [x] Historiales (compras y pedidos) con filtro, paginación y CSV; vista de recetas (filtro y paginación en el navegador sobre los últimos 100 de `GET /orders` y `GET /purchases`; paginar en el servidor queda como mejora)
- [x] Polling, estados vacíos, responsive
- [x] Despliegue en S3 + CloudFront (`FreeLunchWeb`, bucket privado con OAC; CORS de la API restringido a ese dominio). Identidad **Mesa Abierta**: Tailwind, shadcn/ui (pestañas, tablas, diálogo, avisos), lucide-react, Inter; índigo como único color de acción y verde/ámbar/rojo solo para estados. Verificado el 15 de noviembre: 3 platos pedidos desde la página llegaron a `DELIVERED` en el kanban.

### Día 5 — IA

_Completada el 16 de noviembre (el agente y el panel se desplegaron el 15)._

- [x] `ai-service`: agente con tools de lectura y `propose_order` con confirmación (Gemini por defecto, ADR-16). Verificado el 16 de noviembre: "Pide 2 platos" dejó un borrador, la primera confirmación creó el lote y sus 2 platos llegaron a `DELIVERED`, y la segunda sobre el mismo borrador respondió 409 sin crear otro pedido
- [x] Panel del asistente en la UI con sugerencias y tablas exportables (Gemini responde con el schema `{ text, table }`, igual que Claude; antes las listas llegaban sin tabla)
- [x] Logs de trazabilidad de _tool calls_, límites y validaciones
- [x] `docs/AI.md`

### Día 6 — Calidad

_Completada el 16 de noviembre, salvo la prueba de usuario con otra persona._

- [x] E2E y prueba de carga (200 platos); ajustar concurrencia y tiempos: 200 platos en 33,1 s (p50 23,9 s, p95 32,4 s), todas las verificaciones OK y sin ajustes de concurrencia (§9.1)
- [x] Alarma de DLQ, revisión de logs y métricas: alarmas en `OK`; en la prueba de carga, 0 `warn`/`error`, 0 timeouts y colas sin backlog (§9.1)
- [ ] Prueba de usuario con otra persona y correcciones de UX
- [x] Revisión de seguridad (IAM, CORS, throttling, secretos), §8.1

### Día 7 — Documentación y entrega

_En curso: el README y la limpieza de datos se hicieron el 16 de noviembre; faltan la revisión final y la entrega._

- [x] `README.md`: problema, demo, arquitectura, cómo correrlo, decisiones, uso de IA en el desarrollo (con Claude Code, `CLAUDE.md`, skills y permisos), riesgos conocidos y mejoras futuras
- [x] Limpiar los datos de prueba en Neon (órdenes que quedaron en `PENDING` de los lotes del día 2, con sus asignaciones y outbox), con una migración o script revisado y mi confirmación
  - Incluye las órdenes de prueba de los días 3 y 4 (también en `dashboard.orders` y `dashboard.purchases`, que no recibieron backfill: ADR-10). Debe dejar la bodega y la proyección del dashboard en el **mismo estado inicial, con las mismas versiones**: `warehouse.inventory` y `dashboard.inventory` en 5 por ingrediente con versión 0, `warehouse.movements` solo con los `INITIAL`, y los `processed_messages` y outbox de ambos servicios vacíos, para que los eventos nuevos (versión ≥ 1) apliquen de cero.
  - Hecho el 16 de noviembre con `npm run db:reset-data -- --yes` (`scripts/sql/reset-demo-data.sql`, una transacción que se verifica antes del COMMIT; el script exige las 10 colas vacías y sin mensajes en vuelo). Quedaron 0 órdenes, compras, asignaciones, reservas, `processed_messages` y outbox; bodega y dashboard en 5 por ingrediente con versión 0; solo los 10 movimientos `INITIAL`; las 6 recetas intactas. Desde aquí no se corren el E2E ni la prueba de carga contra lo desplegado.
- [ ] Revisión final con el enunciado (checklist de entregables)
- [ ] Repo privado + `scouting@alegra.com` como colaborador
- [ ] Entrega **por el formulario del correo**
- [ ] _Opcional:_ servidor MCP

**Colchón:** si un día se atrasa, se recorta primero el bonus (MCP), luego WebSocket y luego la prueba de carga formal. El núcleo (flujo completo + UI + IA funcional + despliegue) no se negocia.

---

## 13. Riesgos

| Riesgo                                              | Probabilidad | Impacto | Mitigación                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------- | ------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuración de AWS/CDK consume tiempo             | Media        | Alto    | Despliegue de punta a punta en la etapa «Planificación y base desplegada»                                                                                                                                                                                                                      |
| La plaza tiene límites o comportamiento inesperado  | Media        | Alto    | Probarla en la etapa «Planificación y base desplegada»; concurrencia máxima (ADR-13); backoff                                                                                                                                                                                                  |
| Costos inesperados en AWS                           | Baja         | Alto    | Alarma de presupuesto (AWS Budgets) en la etapa «Planificación y base desplegada»; sin NAT ni recursos por hora                                                                                                                                                                                |
| La base "dormida" hace lenta la primera carga       | Alta         | Bajo    | Aceptado; documentado; "despertar" antes de la demo                                                                                                                                                                                                                                            |
| El alcance de la IA crece demasiado                 | Media        | Medio   | Tools acotadas; MCP solo como bonus                                                                                                                                                                                                                                                            |
| Abuso de `POST /orders` (riesgo conocido, aceptado) | Baja         | Medio   | Hoy: `quantity` ≤ 500, throttling del stage (20 req/s, ráfaga 50) y market con concurrencia máxima de 5, que protege a la plaza aunque lleguen miles de platos. En producción: AWS WAF delante de la API con una regla _rate-based_ por IP (p. ej. 10 pedidos cada 5 min) y autenticación (§8) |

### 13.1 Deuda técnica conocida

Hallazgos de la revisión de SOLID, DRY (regla de tres) y clean code del 17 de noviembre de 2026 que se dejan documentados y no se arreglan, porque el sistema ya está entregado y el riesgo supera la ganancia. Cada uno se extrae cuando llegue su tercera copia o su siguiente cambio.

| Deuda                                                                                                                                                                                                                                                                                                                                                                                                                                       | Dónde                                                                                                                      | Propuesta                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `try/catch` → `logger.error` → `errorResponse("INTERNAL_ERROR")` repetido 7 veces. El contrato ya está centralizado en `errorResponse`; cada copia son ~4 líneas con mensajes distintos                                                                                                                                                                                                                                                     | `list-recipes`, `list-inventory`, `list-purchases`, `list-orders`, `create-orders`, `get-dashboard`, `get-orders-summary`  | Helper `internalError(event, logMsg, publicMsg)` en `shared/http`                                                                                                   |
| La medianoche de Bogotá y la zona `America/Bogota` están en varios sitios: `startOfBogotaDay` duplicado en dashboard y ai, la zona en 5 archivos y la medianoche también en SQL                                                                                                                                                                                                                                                             | `dashboard/domain/orders-summary.ts`, `ai/domain/tools.ts`, `ai/domain/agent.ts`, `dashboard-view.ts`, `web/src/labels.ts` | `BOGOTA_TIME_ZONE` y `startOfBogotaDay` en `shared`                                                                                                                 |
| `required(env, name)` en dos sitios, y `ai/infra/llm/index.ts` lo importa desde `runtime.ts`, que arrastra DynamoDB                                                                                                                                                                                                                                                                                                                         | `shared/db/pool.ts`, `ai/infra/runtime.ts`                                                                                 | Moverlo a `shared` al aparecer la tercera copia                                                                                                                     |
| `gemini.ts` (250 líneas) mezcla el pool de modelos, el mapeo del protocolo y el fallback por timeout o 429                                                                                                                                                                                                                                                                                                                                  | `ai/infra/llm/gemini.ts`                                                                                                   | Separar `model-pool.ts` y el mapeo del protocolo                                                                                                                    |
| `StockLevel` de `web/src/lib/stock.ts` (ok, low, out) choca por nombre con `StockLevel` de `shared/events.ts`, que significa otra cosa                                                                                                                                                                                                                                                                                                      | `web/src/lib/stock.ts`                                                                                                     | Renombrar a `StockStatus`                                                                                                                                           |
| El helper `sqs(...)` de los tests de consumidores está copiado en 5 archivos y `published` en 3                                                                                                                                                                                                                                                                                                                                             | `services/*/test/consume-events.test.ts`                                                                                   | Helper compartido de tests                                                                                                                                          |
| `normalizeQuantities` se aplica hasta 3 veces al mismo dato y el `.sort()` de `receivePurchase` es redundante con el `ORDER BY` de `lockStock`. Se deja: es concurrencia y su test de integración necesita PostgreSQL real                                                                                                                                                                                                                  | `warehouse/handlers/consume-events.ts`, `domain/stock.ts`                                                                  | Solo comentarlo; no tocar sin correr `test:integration`                                                                                                             |
| `shared/src/api.ts` mezcla temas (contratos de la API, límites de la IA, tope de pedidos y estados) en un solo archivo, y por eso cambian los bundles de Lambdas que no usan lo modificado: subir `AI_LIMITS.historyMaxTurns` cambió `CreateOrders`, `ConsumeEvents` de orders y las 3 Lambdas de dashboard                                                                                                                                 | `packages/shared/src/api.ts`                                                                                               | Partir en módulos por tema (`api/orders.ts`, `api/ai.ts`, `limits.ts`) y marcar `shared` con `sideEffects: false`                                                   |
| El asistente tarda de 5 a 9 s por pregunta por la latencia del plan gratuito de Gemini. Medido el 18 de noviembre de 2026: el tiempo está en las llamadas al modelo (de 0,8 a 9 s cada una, la mediana subió a ~8,5 s en las pruebas locales), no en las herramientas (de 0,04 a 0,5 s) ni en el razonamiento: `gemini-3.5-flash-lite` usa 0 tokens de razonamiento con cualquier nivel, y `thinkingLevel: "minimal"` no cambió los tiempos | `ai/infra/llm/gemini.ts`, `infra/lib/ai-stack.ts`                                                                          | Un plan de pago de Gemini o un modelo más rápido (`GEMINI_MODELS`); registrar la duración de cada llamada al modelo en el log `agent step` para medirla sin estimar |
| Un 503 de Gemini ("alta demanda") no pasa al modelo de respaldo: el cliente solo cambia de modelo con un 429 o un timeout, así que el 503 llega al gerente como "El asistente no está disponible" (500). Se vio en `gemini-3-flash-preview` y varias veces en `gemini-3.5-flash-lite` el 18 de noviembre de 2026                                                                                                                            | `ai/infra/llm/gemini.ts`                                                                                                   | Tratar el 503 como el 429: pasar al siguiente modelo, darlo por agotado un minuto y, sin más modelos, `LlmBusyError`                                                |

**Duplicación intencional que no es deuda:** el SQL "solo hacia adelante" de orders y dashboard (cada servicio es dueño de su schema), `orderTransition` y `projectEvent` (mismas reglas de estado desacopladas por eventos), el consumidor propio de market (la compra no cabe en `processOnce`, ADR-11), la función de `AiStack` frente a `ServiceFunction` (ai no usa PostgreSQL), los stacks por servicio, y las copias de dos (`parseListLimit`, `bodyOf`, `fetchPassword` frente a `cachedApiKey`).

---

## 14. Uso de IA en el desarrollo

Uso asistentes de IA (Claude) como parte del flujo de trabajo: investigación del dominio y del producto de Alegra, revisión de decisiones de arquitectura, generación y revisión de tests, y documentación. Las decisiones finales y la revisión del código son mías. El README documenta dónde aportó más y dónde hubo que corregirla.

---

## 15. Checklist de entregables

- [ ] URL de la aplicación desplegada
- [ ] URL del repositorio privado (con `scouting@alegra.com` como colaborador)
- [ ] `docs/PLANNING.md`
- [ ] Anexo: `docs/AI.md`
- [ ] Enviado por el formulario del correo inicial
