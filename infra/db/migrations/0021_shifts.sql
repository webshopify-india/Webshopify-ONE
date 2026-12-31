-- 0021: shifts of the counters: what should be in the drawer and what was (WSO-056; ADR-033, AC-POS-012).
-- Made at the counter and final there, like its bills: the cloud receives a shift when it is closed, and never changes it.

-- Which shift a bill belongs to. No reference: the bill comes first, the shift when it is closed.
ALTER TABLE sales.bill ADD COLUMN shift_id uuid;
CREATE INDEX bill_org_shift_idx ON sales.bill (org_id, shift_id) WHERE shift_id IS NOT NULL;

CREATE TABLE sales.shift (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  terminal_id uuid NOT NULL REFERENCES core.terminal(id),
  opened_at timestamptz NOT NULL,
  opened_by_name text,
  closed_at timestamptz NOT NULL,
  closed_by_name text,
  -- As the counter counted them; whether all of them have arrived is another question.
  bills integer NOT NULL CHECK (bills >= 0),
  sales numeric(14,2) NOT NULL,
  by_mode jsonb NOT NULL,
  opening numeric(14,2) NOT NULL CHECK (opening >= 0),
  cash_sales numeric(14,2) NOT NULL,
  moved numeric(14,2) NOT NULL,
  expected numeric(14,2) NOT NULL,
  counted numeric(14,2) NOT NULL CHECK (counted >= 0),
  first_count numeric(14,2) NOT NULL CHECK (first_count >= 0),
  reason text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  CONSTRAINT shift_adds_up_ck CHECK (opening + cash_sales + moved = expected),
  CONSTRAINT shift_reason_ck CHECK (counted = expected OR reason IS NOT NULL)
);
CREATE INDEX shift_org_branch_closed_idx ON sales.shift (org_id, branch_id, closed_at DESC);

CREATE TABLE sales.cash_move (
  org_id uuid NOT NULL,
  shift_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  at timestamptz NOT NULL,
  by_name text,
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  reason text NOT NULL,
  PRIMARY KEY (org_id, shift_id, line_no),
  FOREIGN KEY (org_id, shift_id) REFERENCES sales.shift (org_id, id)
);

GRANT SELECT, INSERT ON sales.shift, sales.cash_move TO wso_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shift', 'cash_move'] LOOP
    EXECUTE format('ALTER TABLE sales.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE sales.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON sales.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
