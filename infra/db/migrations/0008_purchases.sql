-- 0008_purchases: suppliers, purchase bills received into stock, purchase returns,
-- payments to suppliers and the supplier ledger; batches in the stock ledger
-- (WSO-038, M06; Database-Design §purchase and §inventory; ADR-015).
--
-- A purchase bill, its lines, its goods receipt, a return and a payment are
-- documents: once written, the application cannot change or delete them.
-- A mistake is corrected by cancelling the bill and entering it again, by a
-- return, or by an adjustment on the supplier's account; never by editing history.

CREATE SCHEMA IF NOT EXISTS purchase;

-- Goods sent back to a supplier leave the shop under their own reason.
-- (The new value is used by later transactions, never inside this one.)
ALTER TYPE inventory.movement_reason ADD VALUE IF NOT EXISTS 'purchase_return';

-- ---- batches -------------------------------------------------------------------------
-- A lot of one item as it arrived: its number, dates, the MRP printed on it and what it cost.
CREATE TABLE inventory.batch (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  batch_no text NOT NULL CHECK (length(batch_no) BETWEEN 1 AND 40),
  mfg_date date,
  expiry_date date,
  mrp numeric(12,2) CHECK (mrp IS NULL OR mrp >= 0),
  cost_price numeric(14,4) CHECK (cost_price IS NULL OR cost_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, variant_id, batch_no),
  CHECK (mfg_date IS NULL OR expiry_date IS NULL OR expiry_date >= mfg_date)
);
CREATE INDEX batch_org_expiry_idx ON inventory.batch (org_id, expiry_date) WHERE expiry_date IS NOT NULL;

ALTER TABLE inventory.stock_movement
  ADD CONSTRAINT stock_movement_batch_fk FOREIGN KEY (batch_id) REFERENCES inventory.batch(id);

-- What one unit cost is kept to four decimals, as a purchase works it out:
-- 144 pieces for 479.94 cost 3.3329 each, and 3.33 each would lose 42 paise on the lot.
ALTER TABLE inventory.stock_movement ALTER COLUMN cost_price TYPE numeric(14,4);

-- ---- suppliers -----------------------------------------------------------------------
CREATE TABLE purchase.supplier (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  name_ta text CHECK (name_ta IS NULL OR length(name_ta) <= 160),
  phone text CHECK (phone IS NULL OR phone ~ '^[0-9+ -]{6,20}$'),
  gstin text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  -- How the supplier is placed under GST: decides whether their bills carry tax.
  gst_scheme core.gst_scheme NOT NULL DEFAULT 'unregistered',
  -- GST State code of the supplier: a different State from the branch makes the purchase inter-State.
  state_code text NOT NULL CHECK (state_code ~ '^[0-9]{2}$'),
  address text CHECK (address IS NULL OR length(address) <= 400),
  payment_terms_days integer NOT NULL DEFAULT 0 CHECK (payment_terms_days BETWEEN 0 AND 365),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (gst_scheme = 'unregistered' OR gstin IS NOT NULL),
  CHECK (gstin IS NULL OR substr(gstin, 1, 2) = state_code)
);
CREATE UNIQUE INDEX supplier_org_name_uq ON purchase.supplier (org_id, lower(name));
CREATE UNIQUE INDEX supplier_org_gstin_uq ON purchase.supplier (org_id, gstin) WHERE gstin IS NOT NULL;

-- ---- purchase bills ------------------------------------------------------------------
CREATE TABLE purchase.purchase_bill (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  supplier_id uuid NOT NULL REFERENCES purchase.supplier(id),
  -- The number printed on the supplier's own bill.
  supplier_invoice_no text NOT NULL CHECK (length(supplier_invoice_no) BETWEEN 1 AND 40),
  bill_date date NOT NULL,
  -- April to March, written "2026-27": a supplier's numbers start again each year.
  financial_year text NOT NULL CHECK (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  -- "gst": a tax invoice with tax lines. "none": a bill of supply or an unregistered supplier's bill.
  tax_treatment text NOT NULL CHECK (tax_treatment IN ('gst', 'none')),
  prices_include_tax boolean NOT NULL DEFAULT false,
  inter_state boolean NOT NULL DEFAULT false,
  gross_value numeric(14,2) NOT NULL CHECK (gross_value >= 0),
  discount_total numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  taxable_value numeric(14,2) NOT NULL CHECK (taxable_value >= 0),
  cgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (cgst >= 0),
  sgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (sgst >= 0),
  igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (cess >= 0),
  -- The paise a supplier adds or drops to reach a round figure.
  round_off numeric(6,2) NOT NULL DEFAULT 0 CHECK (round_off BETWEEN -1 AND 1),
  grand_total numeric(14,2) NOT NULL CHECK (grand_total >= 0),
  note text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- A bill entered by mistake is cancelled, never edited. These three columns are the
  -- only ones the application may write after the bill is saved, and only once.
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES core."user"(id),
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason) BETWEEN 3 AND 300),
  CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL))
);
-- The same bill of the same supplier cannot be entered twice; a cancelled one can be entered again.
CREATE UNIQUE INDEX purchase_bill_supplier_invoice_uq
  ON purchase.purchase_bill (org_id, supplier_id, financial_year, lower(supplier_invoice_no))
  WHERE cancelled_at IS NULL;
CREATE INDEX purchase_bill_org_date_idx ON purchase.purchase_bill (org_id, bill_date DESC, created_at DESC);

CREATE TABLE purchase.purchase_line (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  bill_id uuid NOT NULL REFERENCES purchase.purchase_bill(id),
  line_no integer NOT NULL CHECK (line_no >= 1),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  batch_id uuid REFERENCES inventory.batch(id),
  -- The item's name and HSN as they were on the day of the bill.
  description text NOT NULL,
  hsn_code text,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  -- The price of one unit as the supplier's bill states it (with or without tax, per the bill).
  unit_cost numeric(14,4) NOT NULL CHECK (unit_cost >= 0),
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  taxable_value numeric(14,2) NOT NULL CHECK (taxable_value >= 0),
  tax_rate_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate_percent >= 0),
  cess_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (cess_percent >= 0),
  cgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (cgst >= 0),
  sgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (sgst >= 0),
  igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (cess >= 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0),
  -- What one unit cost the shop: without tax when the shop can take credit for it, with tax when it cannot (ADR-015).
  stock_unit_cost numeric(14,4) NOT NULL CHECK (stock_unit_cost >= 0),
  -- The item's cost price just before this line replaced it: cancelling the bill puts it back.
  cost_price_before numeric(12,2),
  UNIQUE (bill_id, line_no)
);
CREATE INDEX purchase_line_org_variant_idx ON purchase.purchase_line (org_id, variant_id);

-- When and where the goods of a bill were taken into stock. One per bill today.
CREATE TABLE purchase.goods_receipt (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  bill_id uuid NOT NULL REFERENCES purchase.purchase_bill(id),
  location_id uuid NOT NULL REFERENCES inventory.location(id),
  received_at timestamptz NOT NULL DEFAULT now(),
  received_by uuid REFERENCES core."user"(id)
);
CREATE INDEX goods_receipt_bill_idx ON purchase.goods_receipt (bill_id);

-- ---- purchase returns ----------------------------------------------------------------
CREATE TABLE purchase.purchase_return (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  supplier_id uuid NOT NULL REFERENCES purchase.supplier(id),
  bill_id uuid NOT NULL REFERENCES purchase.purchase_bill(id),
  return_date date NOT NULL,
  -- The number of the debit note or the supplier's credit note, when there is one.
  reference text CHECK (reference IS NULL OR length(reference) <= 40),
  reason text CHECK (reason IS NULL OR length(reason) <= 300),
  taxable_value numeric(14,2) NOT NULL CHECK (taxable_value >= 0),
  cgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (cgst >= 0),
  sgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (sgst >= 0),
  igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (cess >= 0),
  total numeric(14,2) NOT NULL CHECK (total >= 0),
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_return_bill_idx ON purchase.purchase_return (bill_id);

CREATE TABLE purchase.purchase_return_line (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  return_id uuid NOT NULL REFERENCES purchase.purchase_return(id),
  bill_line_id uuid NOT NULL REFERENCES purchase.purchase_line(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  batch_id uuid REFERENCES inventory.batch(id),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  taxable_value numeric(14,2) NOT NULL CHECK (taxable_value >= 0),
  cgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (cgst >= 0),
  sgst numeric(14,2) NOT NULL DEFAULT 0 CHECK (sgst >= 0),
  igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  cess numeric(14,2) NOT NULL DEFAULT 0 CHECK (cess >= 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total >= 0)
);
CREATE INDEX purchase_return_line_bill_line_idx ON purchase.purchase_return_line (bill_line_id);

-- ---- payments to suppliers -----------------------------------------------------------
CREATE TABLE purchase.supplier_payment (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  supplier_id uuid NOT NULL REFERENCES purchase.supplier(id),
  paid_on date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  mode text NOT NULL CHECK (mode IN ('cash', 'upi', 'bank', 'cheque', 'other')),
  reference text CHECK (reference IS NULL OR length(reference) <= 60),
  note text CHECK (note IS NULL OR length(note) <= 300),
  -- The bill the payment was made against, when the person says so; dues are kept per supplier.
  bill_id uuid REFERENCES purchase.purchase_bill(id),
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_payment_org_supplier_idx ON purchase.supplier_payment (org_id, supplier_id, paid_on);

-- ---- the supplier ledger ---------------------------------------------------------------
-- One row per event. A positive amount is money the shop owes more; a negative amount,
-- money it owes less. What is owed to a supplier is the sum of their rows (AC-PUR-003).
CREATE TABLE purchase.supplier_ledger_entry (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  supplier_id uuid NOT NULL REFERENCES purchase.supplier(id),
  entry_date date NOT NULL,
  type text NOT NULL CHECK (type IN ('opening', 'bill', 'payment', 'return', 'cancellation', 'adjustment')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  ref_type text,
  ref_id uuid,
  note text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (type = 'bill' AND amount > 0)
    OR (type IN ('payment', 'return', 'cancellation') AND amount < 0)
    OR type IN ('opening', 'adjustment')
  )
);
CREATE INDEX supplier_ledger_org_supplier_idx ON purchase.supplier_ledger_entry (org_id, supplier_id, entry_date, created_at);

-- ---- a cancellation is final -----------------------------------------------------------
-- The application may set the three cancellation columns of a bill (see the grants below).
-- Once they are set, nothing on the bill can be written again, by anyone.
CREATE FUNCTION purchase.cancellation_is_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'A cancelled purchase bill cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER purchase_bill_cancellation_is_final
  BEFORE UPDATE ON purchase.purchase_bill
  FOR EACH ROW EXECUTE FUNCTION purchase.cancellation_is_final();

-- ---- permissions (managers already hold purchase.bill.create; owners hold everything) ----
-- purchase.ledger.adjust (a correction on a supplier's account) is given to no role: owners only.
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'purchase.view'),
  ('manager', 'purchase.supplier.manage'),
  ('manager', 'purchase.payment.record'),
  ('accountant', 'purchase.view')
ON CONFLICT DO NOTHING;

-- ---- grants: documents are append-only for the application -----------------------------
GRANT USAGE ON SCHEMA purchase TO wso_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA purchase TO wso_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA purchase GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wso_app;
REVOKE DELETE ON purchase.supplier FROM wso_app;
REVOKE UPDATE, DELETE ON
  purchase.purchase_bill, purchase.purchase_line, purchase.goods_receipt,
  purchase.purchase_return, purchase.purchase_return_line,
  purchase.supplier_payment, purchase.supplier_ledger_entry
FROM wso_app;
-- Cancelling a bill is the one thing the application may write on it afterwards. Holding
-- this right on a column also lets it lock the bill's row while a return or a cancellation is written.
GRANT UPDATE (cancelled_at, cancelled_by, cancel_reason) ON purchase.purchase_bill TO wso_app;
-- A batch keeps its number and dates; only what it cost and its MRP may be brought up to date.
REVOKE DELETE ON inventory.batch FROM wso_app;

-- ---- row-level security ------------------------------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'purchase.supplier', 'purchase.purchase_bill', 'purchase.purchase_line', 'purchase.goods_receipt',
    'purchase.purchase_return', 'purchase.purchase_return_line', 'purchase.supplier_payment',
    'purchase.supplier_ledger_entry', 'inventory.batch'
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %s USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
