-- migrate:up

-- Migración inicial (PLANNING §4): un schema y un rol por servicio.
-- Los roles se crean NOLOGIN y sin contraseña; scripts/db-set-role-passwords.mjs
-- les da LOGIN y contraseña desde variables de entorno, fuera del repo.
-- Las tablas son del rol que corre las migraciones (neondb_owner): los servicios
-- solo tienen DML sobre su schema, nunca DDL ni acceso a otros schemas.

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------

CREATE ROLE orders_service NOLOGIN;
CREATE ROLE kitchen_service NOLOGIN;
CREATE ROLE warehouse_service NOLOGIN;
CREATE ROLE market_service NOLOGIN;

ALTER ROLE orders_service SET search_path = orders;
ALTER ROLE kitchen_service SET search_path = kitchen;
ALTER ROLE warehouse_service SET search_path = warehouse;
ALTER ROLE market_service SET search_path = market;

-- Por si la base viene de una versión < 15: nadie crea objetos en public.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- orders
-- ---------------------------------------------------------------------------

CREATE SCHEMA orders;

CREATE TABLE orders.orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id     uuid NOT NULL,
  status       text NOT NULL DEFAULT 'PENDING'
               CHECK (status IN ('PENDING', 'WAITING_INGREDIENTS', 'BUYING', 'PREPARING', 'DELIVERED')),
  recipe_id    text NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz NULL
);

CREATE INDEX orders_status_created_at_idx ON orders.orders (status, created_at DESC);
CREATE INDEX orders_batch_id_idx ON orders.orders (batch_id);

CREATE TABLE orders.processed_messages (
  message_id   text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- kitchen
-- ---------------------------------------------------------------------------

CREATE SCHEMA kitchen;

CREATE TABLE kitchen.recipes (
  id   text PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE kitchen.recipe_ingredients (
  recipe_id  text NOT NULL REFERENCES kitchen.recipes (id),
  ingredient text NOT NULL
             CHECK (ingredient IN ('tomato', 'lemon', 'potato', 'rice', 'ketchup',
                                   'lettuce', 'onion', 'cheese', 'meat', 'chicken')),
  quantity   int NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (recipe_id, ingredient)
);

CREATE TABLE kitchen.assignments (
  order_id    uuid PRIMARY KEY,
  recipe_id   text NOT NULL REFERENCES kitchen.recipes (id),
  assigned_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kitchen.processed_messages (
  message_id   text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- warehouse
-- ---------------------------------------------------------------------------

CREATE SCHEMA warehouse;

CREATE TABLE warehouse.inventory (
  warehouse_id text NOT NULL,
  ingredient   text NOT NULL
               CHECK (ingredient IN ('tomato', 'lemon', 'potato', 'rice', 'ketchup',
                                     'lettuce', 'onion', 'cheese', 'meat', 'chicken')),
  quantity     int NOT NULL CHECK (quantity >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (warehouse_id, ingredient)
);

-- quantity siempre positiva; type indica si es entrada (INITIAL, PURCHASE) o salida (CONSUMPTION).
CREATE TABLE warehouse.movements (
  id           bigserial PRIMARY KEY,
  warehouse_id text NOT NULL,
  ingredient   text NOT NULL,
  type         text NOT NULL CHECK (type IN ('INITIAL', 'PURCHASE', 'CONSUMPTION')),
  quantity     int NOT NULL CHECK (quantity > 0),
  order_id     uuid NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (warehouse_id, ingredient) REFERENCES warehouse.inventory (warehouse_id, ingredient)
);

CREATE INDEX movements_ingredient_created_at_idx ON warehouse.movements (ingredient, created_at DESC);
CREATE INDEX movements_order_id_idx ON warehouse.movements (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE warehouse.processed_messages (
  message_id   text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- market
-- ---------------------------------------------------------------------------

CREATE SCHEMA market;

CREATE TABLE market.purchases (
  id            bigserial PRIMARY KEY,
  order_id      uuid NOT NULL,
  ingredient    text NOT NULL
                CHECK (ingredient IN ('tomato', 'lemon', 'potato', 'rice', 'ketchup',
                                      'lettuce', 'onion', 'cheese', 'meat', 'chicken')),
  requested     int NOT NULL CHECK (requested > 0),
  quantity_sold int NOT NULL CHECK (quantity_sold >= 0),
  attempt       int NOT NULL CHECK (attempt >= 1),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX purchases_ingredient_created_at_idx ON market.purchases (ingredient, created_at DESC);
CREATE INDEX purchases_order_id_idx ON market.purchases (order_id);

CREATE TABLE market.processed_messages (
  message_id   text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Permisos: cada rol solo usa su schema. Sin CREATE (el DDL va por migraciones)
-- ni DELETE (los historiales no se borran desde los servicios).
-- ---------------------------------------------------------------------------

REVOKE ALL ON SCHEMA orders, kitchen, warehouse, market FROM PUBLIC;

GRANT USAGE ON SCHEMA orders TO orders_service;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA orders TO orders_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA orders TO orders_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA orders GRANT SELECT, INSERT, UPDATE ON TABLES TO orders_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA orders GRANT USAGE, SELECT ON SEQUENCES TO orders_service;

GRANT USAGE ON SCHEMA kitchen TO kitchen_service;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA kitchen TO kitchen_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA kitchen TO kitchen_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA kitchen GRANT SELECT, INSERT, UPDATE ON TABLES TO kitchen_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA kitchen GRANT USAGE, SELECT ON SEQUENCES TO kitchen_service;

GRANT USAGE ON SCHEMA warehouse TO warehouse_service;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA warehouse TO warehouse_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA warehouse TO warehouse_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA warehouse GRANT SELECT, INSERT, UPDATE ON TABLES TO warehouse_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA warehouse GRANT USAGE, SELECT ON SEQUENCES TO warehouse_service;

GRANT USAGE ON SCHEMA market TO market_service;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA market TO market_service;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA market TO market_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA market GRANT SELECT, INSERT, UPDATE ON TABLES TO market_service;
ALTER DEFAULT PRIVILEGES IN SCHEMA market GRANT USAGE, SELECT ON SEQUENCES TO market_service;

-- migrate:down

DROP SCHEMA market CASCADE;
DROP SCHEMA warehouse CASCADE;
DROP SCHEMA kitchen CASCADE;
DROP SCHEMA orders CASCADE;

-- Con los schemas borrados, los roles ya no tienen objetos ni privilegios
-- (los default privileges eran por schema). No se usa DROP OWNED BY porque en
-- PG16+ exige ser miembro del rol, y neondb_owner solo tiene ADMIN sobre él.
DROP ROLE orders_service;
DROP ROLE kitchen_service;
DROP ROLE warehouse_service;
DROP ROLE market_service;
