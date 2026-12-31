-- 0017: bills from the counters (WSO-052 part 2; ADR-027, Offline-Sync-Architecture §6 and §11).
--
-- A bill is made and numbered at the counter and is final there. The cloud receives it; it does not approve it. What the
-- database holds to, whatever the application does:
--   - a message is taken once (the key), and a bill number belongs to one bill of a shop;
--   - a bill adds up: its lines to its value, its payments to its total;
--   - a bill, its lines, its payments and what was answered to a counter are written once and never changed or deleted:
--     the application's role has no right to. A correction is another document.

CREATE SCHEMA IF NOT EXISTS sales;

CREATE TABLE sales.bill (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- The counter's own id of the bill, 26 characters (ULID), written as the 128 bits it stands for.
  id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  terminal_id uuid NOT NULL REFERENCES core.terminal(id),
  doc_type text NOT NULL CHECK (doc_type IN ('I', 'B', 'M', 'S')),
  number text NOT NULL CHECK (length(number) <= 16),
  financial_year text NOT NULL CHECK (financial_year ~ '^[0-9]{2}$'),
  sequence integer NOT NULL CHECK (sequence > 0),
  bill_date date NOT NULL,
  taxable_value numeric(14,2) NOT NULL,
  cgst numeric(14,2) NOT NULL,
  sgst numeric(14,2) NOT NULL,
  cess numeric(14,2) NOT NULL,
  round_off numeric(4,2) NOT NULL CHECK (abs(round_off) <= 0.50),
  grand_total numeric(14,2) NOT NULL CHECK (grand_total >= 0),
  -- Who sold and who bought, in the words of that day: the shop's own copy of the document (rule 48).
  shop jsonb NOT NULL,
  recipient jsonb,
  -- The counter's clock, and ours when the bill arrived.
  made_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  CONSTRAINT bill_number_uq UNIQUE (org_id, number),
  CONSTRAINT bill_series_uq UNIQUE (org_id, terminal_id, doc_type, financial_year, sequence),
  CONSTRAINT bill_adds_up_ck CHECK (taxable_value + cgst + sgst + cess + round_off = grand_total)
);
CREATE INDEX bill_org_branch_date_idx ON sales.bill (org_id, branch_id, bill_date DESC);

CREATE TABLE sales.bill_line (
  org_id uuid NOT NULL,
  bill_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  -- As printed: the catalogue may say something else tomorrow.
  name text NOT NULL,
  name_ta text,
  unit text NOT NULL,
  hsn_code text,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  mrp numeric(12,2),
  discount numeric(14,2) NOT NULL CHECK (discount >= 0),
  tax_rate_percent numeric(5,2) NOT NULL,
  cess_percent numeric(5,2) NOT NULL,
  taxable_value numeric(14,2) NOT NULL,
  cgst numeric(14,2) NOT NULL,
  sgst numeric(14,2) NOT NULL,
  cess numeric(14,2) NOT NULL,
  line_total numeric(14,2) NOT NULL,
  PRIMARY KEY (org_id, bill_id, line_no),
  FOREIGN KEY (org_id, bill_id) REFERENCES sales.bill (org_id, id),
  CONSTRAINT bill_line_adds_up_ck CHECK (taxable_value + cgst + sgst + cess = line_total)
);
CREATE INDEX bill_line_org_variant_idx ON sales.bill_line (org_id, variant_id);

CREATE TABLE sales.bill_payment (
  org_id uuid NOT NULL,
  bill_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  mode text NOT NULL CHECK (mode IN ('cash', 'upi', 'card', 'kadan')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  tendered numeric(14,2) CHECK (tendered >= amount),
  -- Taken on the shop's own printed QR: nobody has seen the money in the bank yet (Offline-Sync-Architecture §9).
  unverified boolean NOT NULL DEFAULT false,
  PRIMARY KEY (org_id, bill_id, line_no),
  FOREIGN KEY (org_id, bill_id) REFERENCES sales.bill (org_id, id)
);

-- What counters sent and what they were told. A message comes again when its answer was lost, and is known by its key.
CREATE TABLE sales.counter_message (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  key text NOT NULL CHECK (length(key) <= 80),
  terminal_id uuid NOT NULL REFERENCES core.terminal(id),
  status text NOT NULL CHECK (status IN ('applied', 'refused')),
  reason text,
  -- A refused message is kept whole: a person has to look at it, and it may be the only copy there is.
  body jsonb,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, key),
  CHECK ((status = 'refused') = (reason IS NOT NULL AND body IS NOT NULL))
);
CREATE INDEX counter_message_refused_idx ON sales.counter_message (org_id, received_at) WHERE status = 'refused';

-- ---- a bill whose parts do not add up is not kept -------------------------------------------
-- Looked at when the transaction ends, when lines and payments are all there.
CREATE FUNCTION sales.bill_is_whole() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  lines numeric;
  paid numeric;
BEGIN
  SELECT sum(line_total) INTO lines FROM sales.bill_line WHERE org_id = NEW.org_id AND bill_id = NEW.id;
  SELECT coalesce(sum(amount), 0) INTO paid FROM sales.bill_payment WHERE org_id = NEW.org_id AND bill_id = NEW.id;
  IF lines IS DISTINCT FROM NEW.grand_total - NEW.round_off OR paid <> NEW.grand_total THEN
    RAISE EXCEPTION 'bill % does not add up', NEW.number USING ERRCODE = 'check_violation', CONSTRAINT = 'bill_is_whole';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER bill_is_whole AFTER INSERT ON sales.bill DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sales.bill_is_whole();

-- ---- grants: written once ---------------------------------------------------------------------
GRANT USAGE ON SCHEMA sales TO wso_app;
GRANT SELECT, INSERT ON sales.bill, sales.bill_line, sales.bill_payment, sales.counter_message TO wso_app;

-- ---- row-level security -------------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bill', 'bill_line', 'bill_payment', 'counter_message'] LOOP
    EXECUTE format('ALTER TABLE sales.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE sales.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON sales.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
