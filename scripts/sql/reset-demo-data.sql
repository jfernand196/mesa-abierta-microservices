-- scripts/sql/reset-demo-data.sql
-- Deja la base en el estado inicial para la entrega (PLANNING §12, día 7). Una sola transacción:
-- si algo falla o la verificación final no cuadra, no cambia nada.
-- No toca el catálogo de recetas (kitchen.recipes, kitchen.recipe_ingredients) ni los
-- movimientos INITIAL. Se corre con `npm run db:reset-data -- --yes`, con las colas vacías.
BEGIN;

-- Si un consumidor escribe mientras tanto, falla al instante en vez de esperar al TRUNCATE.
SET LOCAL lock_timeout = '5s';

-- Órdenes, asignaciones, solicitudes de reserva, compras, idempotencia y outbox de todos los
-- servicios. Ninguna tabla que se conserva tiene llaves foráneas hacia estas.
TRUNCATE
  orders.orders, orders.outbox, orders.processed_messages,
  kitchen.assignments, kitchen.outbox, kitchen.processed_messages,
  warehouse.reservation_requests, warehouse.outbox, warehouse.processed_messages,
  market.purchases, market.outbox, market.processed_messages,
  dashboard.orders, dashboard.purchases, dashboard.processed_messages
RESTART IDENTITY;

-- Bodega: solo los movimientos INITIAL y 5 por ingrediente con versión 0.
DELETE FROM warehouse.movements WHERE type <> 'INITIAL';
UPDATE warehouse.inventory SET quantity = 5, version = 0, updated_at = now();

-- Proyección del dashboard igual a la bodega, con la misma versión: los eventos nuevos
-- (versión >= 1) aplican de cero (ADR-10).
UPDATE dashboard.inventory SET quantity = 5, stock_version = 0, updated_at = now();

-- Verificación antes del COMMIT: cualquier diferencia aborta la transacción.
DO $$
DECLARE
  bad int;
BEGIN
  SELECT count(*) INTO bad
    FROM warehouse.inventory i
    LEFT JOIN (SELECT warehouse_id, ingredient, sum(quantity) AS initial
                 FROM warehouse.movements GROUP BY 1, 2) m USING (warehouse_id, ingredient)
   WHERE i.quantity <> 5 OR i.version <> 0 OR m.initial IS DISTINCT FROM 5;
  IF bad > 0 THEN
    RAISE EXCEPTION 'warehouse.inventory no cuadra con los movimientos INITIAL (% ingredientes)', bad;
  END IF;

  SELECT count(*) INTO bad
    FROM warehouse.inventory w
    FULL JOIN dashboard.inventory d USING (ingredient)
   WHERE w.quantity IS DISTINCT FROM d.quantity OR w.version IS DISTINCT FROM d.stock_version;
  IF bad > 0 THEN
    RAISE EXCEPTION 'dashboard.inventory no coincide con warehouse.inventory (% ingredientes)', bad;
  END IF;

  IF (SELECT count(*) FROM kitchen.recipes) = 0 THEN
    RAISE EXCEPTION 'El catálogo de recetas quedó vacío';
  END IF;
END $$;

COMMIT;
