-- 0011_stock_counts: stock count sessions (WSO-040, ADR-018; F-INV-008, AC-INV-007).
--
-- A count is a document. While it is open, people write down what they find on
-- the shelf, part by part: an item as a whole, one of its batches, or its stock
-- without a batch. Each line keeps what the records said of that part at the
-- moment it was counted, so the difference is fixed then and stays right while
-- the shop goes on selling. Posting writes every difference to the stock ledger
-- once, pointing at its line. After that, or after cancelling, nothing on the
-- count can change: the database refuses it, whatever the application does.

CREATE TABLE inventory.stock_count (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  location_id uuid NOT NULL REFERENCES inventory.location(id),
  -- 1, 2, 3 … in the shop: what people call it ("count 7").
  count_no integer NOT NULL CHECK (count_no > 0),
  -- What is being counted, in the shop's words: "Rack 3", "Month end".
  name text CHECK (name IS NULL OR length(name) BETWEEN 1 AND 80),
  -- Only the items of one category; every item when null.
  category_id uuid REFERENCES catalogue.category(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'posted', 'cancelled')),
  started_by uuid REFERENCES core."user"(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES core."user"(id),
  closed_at timestamptz,
  -- Why it was cancelled.
  close_reason text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 3 AND 300),
  UNIQUE (org_id, count_no),
  CHECK ((status = 'open') = (closed_at IS NULL)),
  CHECK (status <> 'cancelled' OR close_reason IS NOT NULL)
);
-- One count at a time in a branch: two open counts of the same shelf would each post their difference.
CREATE UNIQUE INDEX stock_count_one_open_per_branch_uq ON inventory.stock_count (org_id, branch_id) WHERE status = 'open';
CREATE INDEX stock_count_org_started_idx ON inventory.stock_count (org_id, started_at DESC);

CREATE TABLE inventory.stock_count_line (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  count_id uuid NOT NULL REFERENCES inventory.stock_count(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  -- Which part of the item was counted: the item as a whole, one batch, or its stock without a batch.
  part text NOT NULL CHECK (part IN ('item', 'batch', 'none')),
  batch_id uuid,
  unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  counted_qty numeric(14,3) NOT NULL CHECK (counted_qty >= 0),
  -- What the records said of this part at the moment it was counted. The difference is counted_qty - book_qty.
  book_qty numeric(14,3) NOT NULL,
  -- How many corrections by hand the ledger held for this part at that moment. If there are more when the
  -- count is posted, the figure was put right another way in between and the part has to be counted again.
  -- A number of rows, not a time: the ledger only grows, and clocks of two transactions can cross.
  corrections_seen integer NOT NULL DEFAULT 0 CHECK (corrections_seen >= 0),
  counted_by uuid REFERENCES core."user"(id),
  counted_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((part = 'batch') = (batch_id IS NOT NULL)),
  CONSTRAINT stock_count_line_batch_fk FOREIGN KEY (org_id, variant_id, batch_id) REFERENCES inventory.batch (org_id, variant_id, id),
  -- A part is counted once in a count; counting it again replaces the earlier figure.
  CONSTRAINT stock_count_line_part_uq UNIQUE NULLS NOT DISTINCT (count_id, variant_id, part, batch_id)
);
CREATE INDEX stock_count_line_org_count_idx ON inventory.stock_count_line (org_id, count_id);

-- ---- a count that is posted or cancelled is final -------------------------------------
CREATE FUNCTION inventory.stock_count_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'stock count % is % and cannot be changed', OLD.count_no, OLD.status USING ERRCODE = 'check_violation';
  END IF;
  -- While open, only its name may change; closing it is the one other change.
  IF NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.branch_id <> OLD.branch_id OR NEW.location_id <> OLD.location_id
     OR NEW.count_no <> OLD.count_no OR NEW.category_id IS DISTINCT FROM OLD.category_id
     OR NEW.started_by IS DISTINCT FROM OLD.started_by OR NEW.started_at <> OLD.started_at THEN
    RAISE EXCEPTION 'what a stock count covers cannot be changed after it has started' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stock_count_is_final
  BEFORE UPDATE ON inventory.stock_count
  FOR EACH ROW EXECUTE FUNCTION inventory.stock_count_is_final();

CREATE FUNCTION inventory.stock_count_line_needs_open_count() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  line record;
  state text;
BEGIN
  IF TG_OP = 'DELETE' THEN line := OLD; ELSE line := NEW; END IF;
  -- The same shop as its count, and the count still open. The lock makes a line and the posting of its count wait for each other.
  SELECT status INTO state FROM inventory.stock_count WHERE id = line.count_id AND org_id = line.org_id FOR SHARE;
  IF state IS DISTINCT FROM 'open' THEN
    RAISE EXCEPTION 'a line can be written only while its stock count is open' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.count_id <> OLD.count_id OR NEW.variant_id <> OLD.variant_id
     OR NEW.part <> OLD.part OR NEW.batch_id IS DISTINCT FROM OLD.batch_id) THEN
    RAISE EXCEPTION 'a count line keeps the part it was written for' USING ERRCODE = 'check_violation';
  END IF;
  RETURN line;
END $$;
CREATE TRIGGER stock_count_line_needs_open_count
  BEFORE INSERT OR UPDATE OR DELETE ON inventory.stock_count_line
  FOR EACH ROW EXECUTE FUNCTION inventory.stock_count_line_needs_open_count();

-- ---- permissions --------------------------------------------------------------------------
-- Writing down what is on the shelf is for whoever counts (inventory.count.enter). They are not shown what
-- the records say, so that a count is a count and not a copy. Seeing the differences is for those who
-- answer for the books (inventory.count.review). Starting a count, posting its differences and cancelling
-- it stay with inventory.stock.adjust (managers; owners hold everything).
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'inventory.count.enter'),
  ('cashier', 'inventory.count.enter'),
  ('staff', 'inventory.count.enter'),
  ('manager', 'inventory.count.review'),
  ('accountant', 'inventory.count.review')
ON CONFLICT DO NOTHING;

-- ---- grants ---------------------------------------------------------------------------------
-- A count is never deleted. A line may be taken back while its count is open (the trigger above says when).
GRANT SELECT, INSERT, UPDATE ON inventory.stock_count TO wso_app;
REVOKE DELETE ON inventory.stock_count FROM wso_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON inventory.stock_count_line TO wso_app;

-- ---- row-level security -----------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory.stock_count', 'inventory.stock_count_line'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
