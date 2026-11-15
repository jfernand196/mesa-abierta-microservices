-- migrate:up

-- warehouse-service (PLANNING §3.2): outbox (ADR-11), versión de stock (§4.4), solicitudes de
-- reserva (ADR-12) y siembra del inventario. El schema, el rol, inventory y movements vienen
-- de la migración inicial.

-- Crece con cada cambio del ingrediente, en el mismo UPDATE: es el stockVersion de los eventos.
ALTER TABLE warehouse.inventory
  ADD COLUMN version int NOT NULL DEFAULT 0 CHECK (version >= 0);

-- Mismo patrón que orders.outbox (20261113190000_orders_outbox.sql).
CREATE TABLE warehouse.outbox (
  event_id     uuid PRIMARY KEY,
  event        jsonb NOT NULL CHECK (event->>'eventId' = event_id::text),
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NULL
);

CREATE INDEX outbox_pending_idx ON warehouse.outbox (created_at) WHERE published_at IS NULL;

-- Lo que pidió cocina para cada orden (ADR-12): ingredients.purchased solo trae lo comprado,
-- y bodega no lee el schema de cocina, así que guarda la receta pedida para reintentar.
CREATE TABLE warehouse.reservation_requests (
  order_id    uuid PRIMARY KEY,
  recipe_id   text NOT NULL,
  -- [{ "ingredient": "tomato", "quantity": 1 }, ...] en orden alfabético.
  ingredients jsonb NOT NULL CHECK (jsonb_typeof(ingredients) = 'array'),
  status      text NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'RESERVED')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON warehouse.outbox, warehouse.reservation_requests
  TO warehouse_service;

-- Stock inicial: 5 por ingrediente, del enunciado. Debe coincidir con la siembra de la
-- migración de dashboard (ADR-10). Versión 0: el primer cambio real (versión ≥ 1) la reemplaza.
INSERT INTO warehouse.inventory (warehouse_id, ingredient, quantity, version)
SELECT 'main', ingredient, 5, 0
  FROM unnest(ARRAY['tomato', 'lemon', 'potato', 'rice', 'ketchup',
                    'lettuce', 'onion', 'cheese', 'meat', 'chicken']) AS ingredient;

INSERT INTO warehouse.movements (warehouse_id, ingredient, type, quantity)
SELECT warehouse_id, ingredient, 'INITIAL', quantity FROM warehouse.inventory;

-- migrate:down

DELETE FROM warehouse.movements;
DELETE FROM warehouse.inventory;
DROP TABLE warehouse.reservation_requests;
DROP TABLE warehouse.outbox;
ALTER TABLE warehouse.inventory DROP COLUMN version;
