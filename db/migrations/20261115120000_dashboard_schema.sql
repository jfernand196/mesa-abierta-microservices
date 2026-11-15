-- migrate:up

-- dashboard-service (PLANNING ADR-10): proyección de lectura que alimenta GET /dashboard a partir
-- de los eventos. Schema y rol propios, como los demás servicios (migración inicial). No publica
-- eventos, así que no tiene outbox.

CREATE ROLE dashboard_service NOLOGIN;
ALTER ROLE dashboard_service SET search_path = dashboard;

CREATE SCHEMA dashboard;

-- Estado de cada orden. Los eventos pueden llegar en cualquier orden (SQS estándar), así que la
-- fila la crea el primero que llegue: batch_id puede faltar hasta que llega order.created, y
-- created_at converge a su occurredAt (el menor de todos).
CREATE TABLE dashboard.orders (
  order_id     uuid PRIMARY KEY,
  batch_id     uuid NULL,
  status       text NOT NULL
               CHECK (status IN ('PENDING', 'WAITING_INGREDIENTS', 'BUYING', 'PREPARING', 'DELIVERED')),
  recipe_id    text NULL,
  created_at   timestamptz NOT NULL,
  updated_at   timestamptz NOT NULL,
  delivered_at timestamptz NULL
);

CREATE INDEX orders_status_created_at_idx ON dashboard.orders (status, created_at);
CREATE INDEX orders_created_at_idx ON dashboard.orders (created_at DESC);

-- Inventario proyectado desde el stock de los eventos de bodega (§4.4). stock_version es el
-- stockVersion del último evento aplicado: uno atrasado (versión menor o igual) no lo pisa.
-- Se llena con el backfill de más abajo, no con una siembra fija.
CREATE TABLE dashboard.inventory (
  ingredient    text PRIMARY KEY
                CHECK (ingredient IN ('tomato', 'lemon', 'potato', 'rice', 'ketchup',
                                      'lettuce', 'onion', 'cheese', 'meat', 'chicken')),
  quantity      int NOT NULL CHECK (quantity >= 0),
  stock_version int NOT NULL CHECK (stock_version >= 0),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- Compras logradas (ingredients.purchased), una fila por ingrediente. Los intentos fallidos solo
-- viven en market.purchases (GET /purchases).
CREATE TABLE dashboard.purchases (
  id           bigserial PRIMARY KEY,
  order_id     uuid NOT NULL,
  ingredient   text NOT NULL,
  quantity     int NOT NULL CHECK (quantity > 0),
  purchased_at timestamptz NOT NULL
);

CREATE INDEX purchases_purchased_at_idx ON dashboard.purchases (purchased_at DESC);

CREATE TABLE dashboard.processed_messages (
  message_id   text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- Backfill del inventario (ADR-10, excepción de una sola vez). Esta proyección llega después de
-- que bodega ya procesó pedidos: sembrar 5 con versión 0 dejaría mal los ingredientes que ningún
-- evento posterior toque. Se copia el estado actual de bodega (cantidad y versión de
-- warehouse.inventory, bodega 'main'). Si todavía no hubo pedidos, bodega está en su siembra
-- (5 por ingrediente, versión 0, del enunciado) y el resultado es el mismo que sembrar.
-- Solo puede hacerlo la migración, que corre con el rol administrador (neondb_owner): el rol
-- dashboard_service sigue sin ningún permiso sobre el schema warehouse, y ninguna Lambda lee
-- otro schema. Todo cambio real de bodega incrementa la versión, así que los eventos que lleguen
-- después (versión mayor) reemplazan lo copiado y los atrasados se descartan.
INSERT INTO dashboard.inventory (ingredient, quantity, stock_version)
SELECT ingredient, quantity, version
  FROM warehouse.inventory
 WHERE warehouse_id = 'main';

-- Permisos: igual que los demás servicios, solo DML sobre su schema, sin CREATE ni DELETE.
REVOKE ALL ON SCHEMA dashboard FROM PUBLIC;

GRANT USAGE ON SCHEMA dashboard TO dashboard_service;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA dashboard TO dashboard_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA dashboard TO dashboard_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA dashboard GRANT SELECT, INSERT, UPDATE ON TABLES TO dashboard_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA dashboard GRANT USAGE, SELECT ON SEQUENCES TO dashboard_service;

-- migrate:down

DROP SCHEMA dashboard CASCADE;

-- Igual que la migración inicial: sin el schema el rol no tiene objetos ni privilegios.
DROP ROLE dashboard_service;
