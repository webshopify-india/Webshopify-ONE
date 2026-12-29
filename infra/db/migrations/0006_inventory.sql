-- 0006_inventory: locations, the stock ledger and on-hand snapshots (WSO-026, M06).
-- Database-Design §inventory. The ledger is append-only for the application: every
-- stock change is a row with a reason and a reference, and nobody edits history.

CREATE SCHEMA IF NOT EXISTS inventory;

CREATE TYPE inventory.movement_reason AS ENUM (
  'opening', 'purchase', 'sale', 'return', 'adjustment', 'transfer_in', 'transfer_out', 'count', 'wastage'
);

-- Where stock sits inside a branch (shop floor, godown, kitchen). One default location per branch in R1.
CREATE TABLE inventory.location (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  name text NOT NULL,
  name_ta text,
  type text NOT NULL DEFAULT 'floor' CHECK (type IN ('floor', 'godown', 'kitchen')),
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, branch_id, name)
);
CREATE UNIQUE INDEX location_default_per_branch_uq ON inventory.location (org_id, branch_id) WHERE is_default;

CREATE TABLE inventory.stock_movement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  location_id uuid NOT NULL REFERENCES inventory.location(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  batch_id uuid,
  qty_delta numeric(14,3) NOT NULL CHECK (qty_delta <> 0),
  unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  reason inventory.movement_reason NOT NULL,
  ref_type text,
  ref_id uuid,
  note text,
  cost_price numeric(12,2),
  terminal_id uuid,
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movement_org_variant_time_idx ON inventory.stock_movement (org_id, variant_id, created_at DESC);
CREATE INDEX stock_movement_org_location_variant_idx ON inventory.stock_movement (org_id, location_id, variant_id);

CREATE TABLE inventory.stock_snapshot (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  location_id uuid NOT NULL REFERENCES inventory.location(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  qty_on_hand numeric(14,3) NOT NULL DEFAULT 0,
  as_of timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, location_id, variant_id)
);

-- ---- permissions (manager already holds inventory.stock.adjust; owners hold everything) ----
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'inventory.stock.view'),
  ('cashier', 'inventory.stock.view'),
  ('accountant', 'inventory.stock.view'),
  ('staff', 'inventory.stock.view')
ON CONFLICT DO NOTHING;

-- ---- grants: the ledger is append-only for the application -------------------------
GRANT USAGE ON SCHEMA inventory TO wso_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA inventory TO wso_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA inventory GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wso_app;
REVOKE UPDATE, DELETE ON inventory.stock_movement FROM wso_app;

-- ---- row-level security ------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['location', 'stock_movement', 'stock_snapshot'] LOOP
    EXECUTE format('ALTER TABLE inventory.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE inventory.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON inventory.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
