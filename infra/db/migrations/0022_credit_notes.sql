-- 0022: goods that came back to a counter (WSO-057; ADR-034, AC-POS-006; CGST Act section 34, CGST Rules 53(1A)).
-- A credit note is made and numbered at the counter and final there, like a bill. The bill it is for is never changed.

CREATE TABLE sales.credit_note (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  id uuid NOT NULL,
  bill_id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  terminal_id uuid NOT NULL REFERENCES core.terminal(id),
  number text NOT NULL CHECK (length(number) <= 16),
  financial_year text NOT NULL CHECK (financial_year ~ '^[0-9]{2}$'),
  sequence integer NOT NULL CHECK (sequence > 0),
  note_date date NOT NULL,
  taxable_value numeric(14,2) NOT NULL CHECK (taxable_value >= 0),
  cgst numeric(14,2) NOT NULL CHECK (cgst >= 0),
  sgst numeric(14,2) NOT NULL CHECK (sgst >= 0),
  cess numeric(14,2) NOT NULL CHECK (cess >= 0),
  -- A part of a bill in whole rupees may be a rupee off; all parts together are not.
  round_off numeric(4,2) NOT NULL CHECK (abs(round_off) <= 1),
  grand_total numeric(14,2) NOT NULL CHECK (grand_total > 0),
  refund_mode text NOT NULL CHECK (refund_mode IN ('cash', 'upi', 'card')),
  reason text NOT NULL,
  -- False: the goods came back and could not be sold again.
  restocked boolean NOT NULL,
  shop jsonb NOT NULL,
  recipient jsonb,
  made_at timestamptz NOT NULL,
  made_by_name text,
  approved_by_name text,
  shift_id uuid,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, bill_id) REFERENCES sales.bill (org_id, id),
  CONSTRAINT credit_number_uq UNIQUE (org_id, number),
  CONSTRAINT credit_series_uq UNIQUE (org_id, terminal_id, financial_year, sequence),
  CONSTRAINT credit_adds_up_ck CHECK (taxable_value + cgst + sgst + cess + round_off = grand_total)
);
CREATE INDEX credit_note_org_bill_idx ON sales.credit_note (org_id, bill_id);
CREATE INDEX credit_note_org_branch_date_idx ON sales.credit_note (org_id, branch_id, note_date DESC);

CREATE TABLE sales.credit_line (
  org_id uuid NOT NULL,
  note_id uuid NOT NULL,
  bill_id uuid NOT NULL,
  -- The line of the bill that came back, in part or whole.
  line_no integer NOT NULL,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  taxable_value numeric(14,2) NOT NULL,
  cgst numeric(14,2) NOT NULL,
  sgst numeric(14,2) NOT NULL,
  cess numeric(14,2) NOT NULL,
  line_total numeric(14,2) NOT NULL,
  PRIMARY KEY (org_id, note_id, line_no),
  FOREIGN KEY (org_id, note_id) REFERENCES sales.credit_note (org_id, id),
  FOREIGN KEY (org_id, bill_id, line_no) REFERENCES sales.bill_line (org_id, bill_id, line_no),
  CONSTRAINT credit_line_adds_up_ck CHECK (taxable_value + cgst + sgst + cess = line_total)
);
CREATE INDEX credit_line_org_bill_idx ON sales.credit_line (org_id, bill_id, line_no);

-- What a shift gave back; shifts closed before this had nothing to give back.
ALTER TABLE sales.shift
  ADD COLUMN returns integer NOT NULL DEFAULT 0 CHECK (returns >= 0),
  ADD COLUMN returns_total numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN cash_returns numeric(14,2) NOT NULL DEFAULT 0,
  DROP CONSTRAINT shift_adds_up_ck,
  ADD CONSTRAINT shift_adds_up_ck CHECK (opening + cash_sales + moved - cash_returns = expected);

GRANT SELECT, INSERT ON sales.credit_note, sales.credit_line TO wso_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['credit_note', 'credit_line'] LOOP
    EXECUTE format('ALTER TABLE sales.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE sales.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON sales.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
