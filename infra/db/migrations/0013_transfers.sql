-- 0013_transfers: stock moved between two branches of one shop (WSO-041, ADR-020; F-INV-011, AC-INV-010).
--
-- A transfer is a document. Sending it takes the goods out of the source branch
-- at once; they are then on their way, in neither branch's stock, until the
-- destination says what arrived. Then all of it enters the destination's
-- records, and what was short is written off there in the same step, so that a
-- transfer never makes stock appear or vanish without a row that says why. A
-- transfer that should not have been sent is cancelled while it is on its way,
-- and the goods are back at the source.
--
-- Both branches are places of one registered person (ADR-019), so nothing is
-- sold. The document carries a number of its own for the delivery challan that
-- may travel with the goods (CGST Rule 55; RC-081): at most sixteen characters.
--
-- After it is received or cancelled nothing on a transfer can change: the
-- database refuses it, whatever the application does.

CREATE TABLE inventory.transfer (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- T<branch prefix>/<year>/<sequence>, for example TMUR/27/000001: the challan's number.
  doc_no text NOT NULL CHECK (char_length(doc_no) BETWEEN 8 AND 16 AND doc_no ~ '^T[A-Z0-9]{2,3}/[0-9]{2}/[0-9]{6,}$'),
  -- The financial year of the day it was sent (2026-27) and its place in the source branch's series for that year.
  financial_year text NOT NULL CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  sequence integer NOT NULL CHECK (sequence > 0),
  from_branch_id uuid NOT NULL REFERENCES core.branch(id),
  to_branch_id uuid NOT NULL REFERENCES core.branch(id),
  from_location_id uuid NOT NULL REFERENCES inventory.location(id),
  to_location_id uuid NOT NULL REFERENCES inventory.location(id),
  status text NOT NULL DEFAULT 'in_transit' CHECK (status IN ('in_transit', 'received', 'cancelled')),
  note text CHECK (note IS NULL OR length(note) BETWEEN 1 AND 300),
  sent_by uuid REFERENCES core."user"(id),
  sent_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES core."user"(id),
  closed_at timestamptz,
  -- Why it was cancelled, or why less arrived than was sent.
  close_reason text CHECK (close_reason IS NULL OR length(close_reason) BETWEEN 3 AND 300),
  CONSTRAINT transfer_two_branches_ck CHECK (from_branch_id <> to_branch_id),
  CONSTRAINT transfer_closed_ck CHECK ((status = 'in_transit') = (closed_at IS NULL)),
  CONSTRAINT transfer_cancel_reason_ck CHECK (status <> 'cancelled' OR close_reason IS NOT NULL),
  CONSTRAINT transfer_doc_no_uq UNIQUE (org_id, doc_no),
  CONSTRAINT transfer_series_uq UNIQUE (org_id, from_branch_id, financial_year, sequence)
);
CREATE INDEX transfer_org_from_idx ON inventory.transfer (org_id, from_branch_id, sent_at DESC);
CREATE INDEX transfer_org_to_idx ON inventory.transfer (org_id, to_branch_id, sent_at DESC);
-- What is on its way to a branch is asked for on every stock list.
CREATE INDEX transfer_on_its_way_idx ON inventory.transfer (org_id, to_branch_id) WHERE status = 'in_transit';

CREATE TABLE inventory.transfer_line (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  transfer_id uuid NOT NULL REFERENCES inventory.transfer(id),
  line_no integer NOT NULL CHECK (line_no > 0),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  -- Which part of the item's stock was sent: the item as a whole, one batch, or its stock without a batch.
  part text NOT NULL CHECK (part IN ('item', 'batch', 'none')),
  batch_id uuid,
  qty_sent numeric(14,3) NOT NULL CHECK (qty_sent > 0),
  -- What arrived; null while the transfer is on its way. Never more than was sent.
  qty_received numeric(14,3) CHECK (qty_received IS NULL OR (qty_received >= 0 AND qty_received <= qty_sent)),
  -- The item's cost price on the day it was sent: what the challan states as its value.
  cost_price numeric(14,4) CHECK (cost_price IS NULL OR cost_price >= 0),
  CONSTRAINT transfer_line_part_ck CHECK ((part = 'batch') = (batch_id IS NOT NULL)),
  CONSTRAINT transfer_line_batch_fk FOREIGN KEY (org_id, variant_id, batch_id) REFERENCES inventory.batch (org_id, variant_id, id),
  -- A part of an item is on a transfer once.
  CONSTRAINT transfer_line_part_uq UNIQUE NULLS NOT DISTINCT (transfer_id, variant_id, part, batch_id),
  CONSTRAINT transfer_line_no_uq UNIQUE (transfer_id, line_no)
);
CREATE INDEX transfer_line_org_transfer_idx ON inventory.transfer_line (org_id, transfer_id);

-- ---- a transfer that is received or cancelled is final ---------------------------------------
CREATE FUNCTION inventory.transfer_is_final() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'in_transit' THEN
    RAISE EXCEPTION 'transfer % is % and cannot be changed', OLD.doc_no, OLD.status USING ERRCODE = 'check_violation';
  END IF;
  -- While it is on its way the one change is its end.
  IF NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.doc_no <> OLD.doc_no OR NEW.financial_year <> OLD.financial_year
     OR NEW.sequence <> OLD.sequence OR NEW.from_branch_id <> OLD.from_branch_id OR NEW.to_branch_id <> OLD.to_branch_id
     OR NEW.from_location_id <> OLD.from_location_id OR NEW.to_location_id <> OLD.to_location_id
     OR NEW.note IS DISTINCT FROM OLD.note OR NEW.sent_by IS DISTINCT FROM OLD.sent_by OR NEW.sent_at <> OLD.sent_at THEN
    RAISE EXCEPTION 'what a transfer says cannot be changed after it has been sent' USING ERRCODE = 'check_violation';
  END IF;
  -- Received means every line says what arrived.
  IF NEW.status = 'received' AND EXISTS (SELECT 1 FROM inventory.transfer_line l WHERE l.transfer_id = NEW.id AND l.qty_received IS NULL) THEN
    RAISE EXCEPTION 'transfer % cannot be received while a line does not say what arrived', OLD.doc_no USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER transfer_is_final
  BEFORE UPDATE ON inventory.transfer
  FOR EACH ROW EXECUTE FUNCTION inventory.transfer_is_final();

CREATE FUNCTION inventory.transfer_line_follows_its_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state text;
BEGIN
  -- The same shop as its transfer, and the transfer still on its way. The lock makes a line and the end of its transfer wait for each other.
  SELECT status INTO state FROM inventory.transfer WHERE id = NEW.transfer_id AND org_id = NEW.org_id FOR SHARE;
  IF state IS DISTINCT FROM 'in_transit' THEN
    RAISE EXCEPTION 'a line can be written only while its transfer is on its way' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.transfer_id <> OLD.transfer_id OR NEW.line_no <> OLD.line_no
     OR NEW.variant_id <> OLD.variant_id OR NEW.unit_id <> OLD.unit_id OR NEW.part <> OLD.part OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.qty_sent <> OLD.qty_sent OR NEW.cost_price IS DISTINCT FROM OLD.cost_price) THEN
    RAISE EXCEPTION 'a transfer line keeps what was sent; only what arrived is written afterwards' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER transfer_line_follows_its_transfer
  BEFORE INSERT OR UPDATE ON inventory.transfer_line
  FOR EACH ROW EXECUTE FUNCTION inventory.transfer_line_follows_its_transfer();

-- ---- grants ---------------------------------------------------------------------------------
-- No new permission: sending, receiving and cancelling a transfer change stock, and stay with
-- inventory.stock.adjust (managers; owners hold everything). A transfer and its lines are never deleted.
GRANT SELECT, INSERT, UPDATE ON inventory.transfer TO wso_app;
REVOKE DELETE ON inventory.transfer FROM wso_app;
GRANT SELECT, INSERT, UPDATE ON inventory.transfer_line TO wso_app;
REVOKE DELETE ON inventory.transfer_line FROM wso_app;

-- ---- row-level security -----------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['inventory.transfer', 'inventory.transfer_line'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
