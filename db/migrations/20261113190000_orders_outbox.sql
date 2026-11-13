-- migrate:up

-- Outbox transaccional de orders (PLANNING ADR-11). El evento se inserta en la misma
-- transacción que el trabajo, se publica en SNS después del COMMIT y se marca published_at;
-- lo que quede sin publicar lo recoge el barrido de paso o el respaldo de cada hora.

CREATE TABLE orders.outbox (
  event_id     uuid PRIMARY KEY,
  -- Sobre completo de §4.4, tal como se publica; el tipo para el filtro de SNS es event->>'type'.
  event        jsonb NOT NULL CHECK (event->>'eventId' = event_id::text),
  created_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NULL
);

-- El barrido de paso corre en cada invocación: solo indexa los pendientes, que son pocos
-- aunque las filas publicadas se acumulen (los servicios no tienen DELETE).
CREATE INDEX outbox_pending_idx ON orders.outbox (created_at) WHERE published_at IS NULL;

-- Ya lo cubren los DEFAULT PRIVILEGES de la migración inicial si corre el mismo rol;
-- explícito para no depender de eso.
GRANT SELECT, INSERT, UPDATE ON orders.outbox TO orders_service;

-- migrate:down

DROP TABLE orders.outbox;
