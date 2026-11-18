# Asistente de IA de Mesa Abierta

Este documento explica qué hace el asistente, para qué caso de uso existe, cómo está construido y por qué aporta valor real. Las decisiones de diseño están en `docs/PLANNING.md` (§7, ADR-07, ADR-14, ADR-15 y ADR-16).

## Caso de uso

El gerente de la jornada no es técnico y está en pleno evento, muchas veces desde el celular. Necesita respuestas rápidas sin navegar tablas ni cruzar pestañas. La idea se inspira en **Alegra Bot**: preguntar en lenguaje natural por la operación del negocio y recibir el dato, en vez de buscarlo en reportes. Preguntas típicas:

- "¿Qué ingredientes están agotados?"
- "¿Qué compras fallaron hoy?"
- "¿Cuántos platos se entregaron hoy y cuánto tardan en promedio?"
- "¿Qué receta lleva más pollo?"
- "Pide 2 platos"

El botón **✨ Asistente** abre un panel lateral. Sobre el campo de texto siempre hay una fila de **preguntas sugeridas** (botones pequeños que se deslizan de lado en celular) que no repite las que el gerente ya hizo. Un botón **Nueva conversación** (ícono de reinicio, junto a la X) limpia el chat, genera otro `conversationId` y devuelve la bienvenida con todas las sugerencias; está deshabilitado si el chat está vacío o mientras el asistente responde. Cada respuesta trae un texto corto y, cuando hay una lista, una **tabla exportable a CSV**. Si el gerente pide platos, el asistente prepara un **borrador** y el pedido real solo se crea cuando él pulsa **Confirmar pedido**.

## Por qué un agente con herramientas y no un chatbot

Un chatbot que solo conversa respondería con lo que el modelo "cree" del restaurante, y en una operación en vivo eso es inventar cifras. Aquí el modelo no tiene datos propios: decide qué **herramienta** necesita, el backend la ejecuta contra las APIs reales y el modelo solo redacta con ese resultado. El prompt de sistema prohíbe responder cifras que no salgan de una tool, y la acción con efectos (pedir platos) pasa por una confirmación humana.

## Por qué aporta valor real

- **Respuestas con datos reales, no inventadas.** El modelo no tiene cifras propias: elige una tool, el backend la ejecuta contra las APIs de los servicios y el modelo redacta con ese resultado. Si un servicio falla, la tool devuelve un error y el asistente lo dice en vez de suponer.
- **Responde preguntas que la pantalla no responde de un vistazo.** El tablero muestra el estado actual; preguntas como "¿qué compras fallaron hoy?" o "¿cuánto tarda un plato en promedio?" cruzan historial, filtros y fechas. El asistente las resuelve en una frase y deja la tabla lista para exportar.
- **Acción con humano en el circuito.** La IA nunca ejecuta sola una acción con efectos: `propose_order` solo deja un borrador que vence a los 15 minutos. La confirmación es una escritura condicional en DynamoDB, así que un doble clic no crea dos pedidos.
- **Mismo lenguaje del negocio.** Habla en español, nombra ingredientes y estados como los ve el gerente y muestra horas de Bogotá.

## Enfoque

```mermaid
sequenceDiagram
    participant G as Gerente (panel)
    participant AI as ai-service (Lambda)
    participant C as Modelo (Gemini o Claude)
    participant S as APIs de los servicios
    participant D as DynamoDB (borradores)

    G->>AI: POST /ai/ask { conversationId, question, history }
    AI->>AI: valida entrada y throttling (por IP y global)
    loop hasta 6 pasos o 24 s
        AI->>C: messages + tools
        C-->>AI: tool_use (p. ej. get_inventory)
        AI->>S: GET /dashboard, /dashboard/orders/summary, /purchases, /recipes
        AI-->>C: tool_result (JSON validado)
    end
    C-->>AI: { text, table } (salida estructurada)
    AI-->>G: { text, table, draft }
    G->>AI: POST /ai/drafts/{id}/confirm
    AI->>D: PENDING → CONFIRMED (condicional, no vencido)
    AI->>S: POST /orders
```

### Agente con tool use

Bucle propio que no depende del proveedor: habla con la interfaz `LlmClient` (ADR-16). Cada paso envía el historial, el modelo pide una o varias tools, el backend las ejecuta en paralelo y devuelve todos los resultados en un solo mensaje. La respuesta final es un JSON `{ text, table }`, con `table` nulo cuando no aporta; el backend lo valida y, si no llega bien, muestra el texto sin tabla.

| Proveedor (`LLM_PROVIDER`)            | Modelos                                                                     | Detalles                                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `gemini` (por defecto, plan gratuito) | `GEMINI_MODELS`: `gemini-3.5-flash-lite`, respaldo `gemini-3-flash-preview` | Ante un 429, o si no responde en 10 s habiendo respaldo, pasa al siguiente modelo y lo da por agotado un minuto (log `gemini model skipped`). |
| `claude`                              | `claude-opus-5-5`, esfuerzo `low`                                           | Salida estructurada (`output_config.format`) y respaldo del servidor si el modelo rechaza la solicitud (`fallbacks: "default"`).              |

**Privacidad:** en el plan gratuito de Gemini, Google usa el contenido para mejorar sus productos. Se acepta solo porque son datos de prueba sin datos personales; con datos reales se usaría un plan de pago.

| Tool                   | Fuente (ADR-14)                         | Para qué                                                                                 |
| ---------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------- |
| `get_inventory`        | `GET /dashboard` (dashboard-service)    | Stock de los 10 ingredientes, con las listas `outOfStock` y `lowStock` ya calculadas     |
| `get_orders_summary`   | `GET /dashboard/orders/summary?from&to` | Órdenes por estado y por receta, y tiempo promedio de entrega, por rango                 |
| `get_purchase_history` | `GET /purchases` (market-service)       | Intentos de compra, incluidos los fallidos; filtros por ingrediente, solo fallidos y hoy |
| `get_recipes`          | `GET /recipes` (kitchen-service)        | Recetas con sus ingredientes                                                             |
| `propose_order`        | DynamoDB (borrador)                     | Deja un borrador de pedido para confirmar con un clic                                    |

Las tools leen por las **APIs HTTP** de los servicios y nunca por el schema de otro servicio. La proyección de dashboard no tiene las compras fallidas, que solo viven en market; leerlas por su API evita cambiar el contrato de eventos (ADR-14).

### Límites y seguridad

- **Entrada:** pregunta de 1 a 500 caracteres; historial de máximo 20 turnos (las últimas 10 preguntas con sus respuestas) de 2000 caracteres cada uno; `conversationId` UUID. Todo se valida antes de llamar al modelo.
- **Pasos del agente:** máximo 6 llamadas al modelo por pregunta y 24 s en total, porque API Gateway corta a los 30 s. Si se agota, el asistente lo dice y sugiere una pregunta más concreta.
- **Respuestas de las tools y del modelo:** se validan antes de usarse. Una tabla malformada se descarta y se muestra solo el texto.
- **Throttling de `POST /ai/ask`:** contadores atómicos en DynamoDB por ventana de un minuto: 10 preguntas por IP y 60 en total (protege la cuota del modelo), además del límite general del stage de API Gateway. Responde 429 con el formato de error común.
- **Cálculos exactos en el código, no en el modelo:** fechas, sumas y conteos los hace el backend. Las tools entregan las horas ya en hora de Bogotá (`createdAtBogota`, `from`/`to` del resumen, vencimiento del borrador), filtran "hoy" con la medianoche de Bogotá y traen `count` y `total` calculados. `get_inventory` devuelve además `outOfStock` (stock 0) y `lowStock` (1 o 2): sin ellas, el texto de la respuesta a veces omitía ingredientes con poco stock. El prompt le pide al modelo usar esos valores y listas tal cual. Un modelo pequeño se equivoca convirtiendo zonas horarias: Flash-Lite mostró una compra de las 8:08 a. m. como "1:08 p. m." (la hora UTC) antes de esta regla.
- **Alcance:** el prompt de sistema limita al asistente a la operación del restaurante.
- **Modelo ocupado:** si todos los modelos responden 429 o se acaban los 24 s, el gerente ve "El asistente está ocupado, intenta en un minuto." (429).
- **Secretos:** la API key del proveedor activo vive en SSM (`/alegra-free-lunch/ai/gemini-api-key`, SecureString) y solo la Lambda de `ask` puede leerla.
- **IAM:** `ask` solo puede `PutItem`/`UpdateItem` sobre su tabla; `confirm` solo `UpdateItem`.

### Trazabilidad

Cada tool call deja una línea JSON en CloudWatch con `tool`, `input`, `durationMs`, `ok` y `conversationId`; cada paso del agente registra el resultado, el modelo y el uso de tokens, y `agent answered` dice qué modelo respondió cada pregunta. Con Logs Insights se reconstruye una conversación completa filtrando por `conversationId`.

### Latencia

Una pregunta tarda de 5 a 9 s, y el tiempo no está en la arquitectura. Medido el 18 de noviembre de 2026:

| Pregunta (producción)              | Total | Modelo, paso 1 | Herramienta | Modelo, paso 2 |
| ---------------------------------- | ----- | -------------- | ----------- | -------------- |
| ¿Qué ingredientes están agotados?  | 8,5 s | ~6,7 s         | 42 ms       | ~1,3 s         |
| ¿Cuántos platos se entregaron hoy? | 8,4 s | ~1,7 s         | 476 ms      | ~5,8 s         |
| ¿Qué compras fallaron hoy?         | 9,1 s | ~7,7 s         | 209 ms      | ~0,8 s         |

- **El tiempo está en las llamadas al modelo** (de 0,8 a 9 s cada una); las herramientas tardan de 0,04 a 0,5 s y la API responde en ~0,1 s. Las cifras salen de las marcas de tiempo de los logs.
- **No es el razonamiento interno:** `gemini-3.5-flash-lite` usa 0 tokens de razonamiento con cualquier nivel, y fijar `thinkingLevel: "minimal"` no cambió los tiempos (mediana por llamada de 8,6 s por defecto contra 8,4 s con `minimal`, en una prueba local alternando ambas configuraciones). Se probó, no mejoró nada y se revirtió. `thinkingBudget: 0` no es válido en este modelo.
- **Es la latencia del plan gratuito de Gemini**, que además responde 503 por alta demanda; hoy un 503 no pasa al modelo de respaldo (riesgo conocido en el README).
- **Para mejorar:** un plan de pago o un modelo más rápido (`GEMINI_MODELS`), y registrar la duración de cada llamada al modelo en el log `agent step`.

### Borradores (ADR-15)

Tabla DynamoDB on-demand con TTL en `expiresAt` (15 minutos). Confirmar hace `UpdateItem` con la condición `status = PENDING AND expiresAt > ahora`: el TTL de DynamoDB borra con atraso, así que la condición también revisa el vencimiento. Si la condición falla, la respuesta distingue borrador inexistente (404), vencido (404) o ya confirmado (409). Si `POST /orders` falla, el borrador vuelve a `PENDING` para reintentar.

## Ejemplos reales

Respuestas del asistente desplegado (Gemini), tomadas de `POST /ai/ask` el 16 de noviembre de 2026.

**"¿Cuánto stock hay de cada ingrediente?"** → `get_inventory`

> Aquí tienes el estado actual de la bodega. Varios ingredientes están agotados (pollo, kétchup, limón, carne y tomate) y otros tienen stock bajo (queso y arroz), lo que podría afectar la preparación de algunos platos.

| Ingrediente | Cantidad | Estado     |
| ----------- | -------- | ---------- |
| Queso       | 1        | Poco stock |
| Pollo       | 0        | Agotado    |
| Kétchup     | 0        | Agotado    |
| Limón       | 0        | Agotado    |
| Lechuga     | 3        | Disponible |
| Carne       | 0        | Agotado    |
| Cebolla     | 3        | Disponible |
| Papa        | 3        | Disponible |
| Arroz       | 1        | Poco stock |
| Tomate      | 0        | Agotado    |

**"¿Qué compras fallaron hoy?"** → `get_purchase_history` con `onlyFailed` y `todayOnly`

> Hoy solo se ha registrado una compra fallida en la plaza: se intentó comprar cebolla pero no hubo disponibilidad.

| Ingrediente | Cantidad pedida | Hora (Bogotá) |
| ----------- | --------------- | ------------- |
| cebolla     | 1               | 8:08:23 a. m. |

**"Pide 2 platos"** → `propose_order`

> He preparado una propuesta para pedir 2 platos. Por favor, confírmela con el botón 'Confirmar pedido' en su pantalla; recuerde que esta propuesta vencerá a las 8:23 a. m.

La respuesta trae `draft: { id, dishes: 2, expiresAt }`. El primer `POST /ai/drafts/{id}/confirm` respondió 200 con el `batchId` y los 2 platos llegaron a `DELIVERED`; el segundo, sobre el mismo borrador, respondió 409 "Este pedido ya fue confirmado." y no creó otro pedido.

**Cuota agotada:** cuando los dos modelos de Gemini responden 429, el gerente ve "El asistente está ocupado, intenta en un minuto." en vez de un error técnico.

## Trabajo futuro

- **Servidor MCP** con las mismas tools, para consultar la operación desde Claude, Cursor u otro cliente MCP (PLANNING §7.3).
- **WhatsApp:** el mismo agente detrás de un número de WhatsApp Business, para que el gerente pregunte sin abrir el tablero.
- **Reportes programados:** un resumen al cierre de la jornada (platos entregados, compras fallidas, ingredientes agotados) enviado por correo o WhatsApp, con las mismas tools y EventBridge Scheduler.
- **Respuestas en streaming** para mostrar el texto mientras se genera.
- **Respaldo de modelo ante un 503** de Gemini, tratándolo como un 429.
- **Historial completo de compras con filtro por fecha** en market, para no depender de los últimos 100 intentos.
