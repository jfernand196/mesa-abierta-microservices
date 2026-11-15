-- migrate:up

-- market-service (PLANNING §3.2): outbox para ingredients.purchased (ADR-11). El schema, el rol
-- y market.purchases (un registro por intento) vienen de la migración inicial.

-- Mismo patrón que orders.outbox (20261113190000_orders_outbox.sql).
CREATE TABLE market.outbox (
  event_id     uuid PRIMARY KEY,
  event        jsonb NOT NULL CHECK (event->>'eventId' = event_id::text),
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NULL
);

CREATE INDEX outbox_pending_idx ON market.outbox (created_at) WHERE published_at IS NULL;

-- GET /purchases lista los intentos más recientes.
CREATE INDEX purchases_created_at_idx ON market.purchases (created_at DESC);

GRANT SELECT, INSERT, UPDATE ON market.outbox TO market_service;

-- migrate:down

DROP INDEX market.purchases_created_at_idx;
DROP TABLE market.outbox;
