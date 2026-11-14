-- migrate:up

-- kitchen-service (PLANNING §3.2): outbox para sus eventos (ADR-11) y catálogo de recetas (§2).
-- El schema, el rol y las tablas de recetas y asignaciones vienen de la migración inicial.

-- Mismo patrón que orders.outbox (20261113190000_orders_outbox.sql).
CREATE TABLE kitchen.outbox (
  event_id     uuid PRIMARY KEY,
  event        jsonb NOT NULL CHECK (event->>'eventId' = event_id::text),
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NULL
);

CREATE INDEX outbox_pending_idx ON kitchen.outbox (created_at) WHERE published_at IS NULL;

GRANT SELECT, INSERT, UPDATE ON kitchen.outbox TO kitchen_service;

-- Las seis recetas de PLANNING §2; deben coincidir con esa tabla.
INSERT INTO kitchen.recipes (id, name) VALUES
  ('R1', 'Ensalada de pollo'),
  ('R2', 'Hamburguesa con queso'),
  ('R3', 'Arroz con pollo'),
  ('R4', 'Papas gratinadas con carne'),
  ('R5', 'Pollo al limón con papas'),
  ('R6', 'Papa rellena');

INSERT INTO kitchen.recipe_ingredients (recipe_id, ingredient, quantity) VALUES
  ('R1', 'chicken', 1), ('R1', 'lettuce', 2), ('R1', 'tomato', 1), ('R1', 'lemon', 1),
  ('R2', 'meat', 1), ('R2', 'cheese', 1), ('R2', 'lettuce', 1), ('R2', 'tomato', 1),
  ('R2', 'onion', 1), ('R2', 'ketchup', 1),
  ('R3', 'rice', 2), ('R3', 'chicken', 1), ('R3', 'onion', 1), ('R3', 'tomato', 1),
  ('R4', 'potato', 2), ('R4', 'cheese', 1), ('R4', 'meat', 1), ('R4', 'ketchup', 1),
  ('R5', 'chicken', 1), ('R5', 'lemon', 2), ('R5', 'potato', 2), ('R5', 'onion', 1),
  ('R6', 'potato', 1), ('R6', 'meat', 1), ('R6', 'onion', 1), ('R6', 'cheese', 1);

-- migrate:down

-- Sin assignments: borrar recetas ya asignadas fallaría por la FK, y eso es lo correcto.
DELETE FROM kitchen.recipe_ingredients;
DELETE FROM kitchen.recipes;
DROP TABLE kitchen.outbox;
