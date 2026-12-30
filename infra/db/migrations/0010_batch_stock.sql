-- 0010_batch_stock: on-hand by batch (WSO-039, ADR-017; F-INV-005, AC-INV-004).
--
-- The item's on-hand (inventory.stock_snapshot) stays the figure every decision
-- is taken on: the block on negative stock, the low-stock list, a count. This
-- table divides that figure: what the stock ledger says of each batch at each
-- location. What an item holds beyond its batches is "stock without a batch";
-- that part is worked out when asked for and is not stored.
--
-- The application keeps a row here in the same transaction as the ledger row
-- that names the batch, exactly as it keeps the item's figure. So at any moment
-- a batch's figure is the sum of its ledger rows.

-- ---- a batch belongs to one item of one shop ------------------------------------------
-- Every row that names a batch must name that same item and shop. The database
-- refuses anything else, whatever the application does: row-level security hides
-- other shops' batches from a query, but a foreign key is checked without it.
ALTER TABLE inventory.batch ADD CONSTRAINT batch_org_variant_id_uq UNIQUE (org_id, variant_id, id);

ALTER TABLE inventory.stock_movement DROP CONSTRAINT stock_movement_batch_fk;
ALTER TABLE inventory.stock_movement
  ADD CONSTRAINT stock_movement_batch_fk FOREIGN KEY (org_id, variant_id, batch_id) REFERENCES inventory.batch (org_id, variant_id, id);

ALTER TABLE purchase.purchase_line DROP CONSTRAINT purchase_line_batch_id_fkey;
ALTER TABLE purchase.purchase_line
  ADD CONSTRAINT purchase_line_batch_fk FOREIGN KEY (org_id, variant_id, batch_id) REFERENCES inventory.batch (org_id, variant_id, id);

ALTER TABLE purchase.purchase_return_line DROP CONSTRAINT purchase_return_line_batch_id_fkey;
ALTER TABLE purchase.purchase_return_line
  ADD CONSTRAINT purchase_return_line_batch_fk FOREIGN KEY (org_id, variant_id, batch_id) REFERENCES inventory.batch (org_id, variant_id, id);

-- ---- on-hand by batch ------------------------------------------------------------------
CREATE TABLE inventory.batch_stock (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  location_id uuid NOT NULL REFERENCES inventory.location(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  batch_id uuid NOT NULL,
  -- May be below zero for a while: stock sold from a shelf is put down to the batch
  -- that expires first, which is not always the one the customer picked. A count puts it right.
  qty_on_hand numeric(14,3) NOT NULL DEFAULT 0,
  as_of timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, location_id, batch_id),
  CONSTRAINT batch_stock_batch_fk FOREIGN KEY (org_id, variant_id, batch_id) REFERENCES inventory.batch (org_id, variant_id, id)
);
CREATE INDEX batch_stock_org_variant_idx ON inventory.batch_stock (org_id, variant_id);

-- What the ledger already holds: purchases have named their batch since 0008.
INSERT INTO inventory.batch_stock (org_id, location_id, variant_id, batch_id, qty_on_hand, as_of)
SELECT org_id, location_id, variant_id, batch_id, sum(qty_delta), max(created_at)
FROM inventory.stock_movement
WHERE batch_id IS NOT NULL
GROUP BY org_id, location_id, variant_id, batch_id;

-- ---- grants: a figure is raised and lowered, never removed ------------------------------
GRANT SELECT, INSERT, UPDATE ON inventory.batch_stock TO wso_app;
REVOKE DELETE ON inventory.batch_stock FROM wso_app;

-- ---- row-level security ------------------------------------------------------------------
ALTER TABLE inventory.batch_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory.batch_stock FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON inventory.batch_stock
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
