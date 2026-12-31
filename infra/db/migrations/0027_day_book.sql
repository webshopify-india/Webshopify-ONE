-- 0027: what the shop spends, and what the money taken from a drawer was for (WSO-064; ADR-040; F-FIN-001, F-FIN-006; AC-FIN-001, AC-FIN-003).
CREATE SCHEMA IF NOT EXISTS ledger;

CREATE TABLE ledger.expense (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- Given by whoever records it: a second click makes no second one.
  id uuid NOT NULL,
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  spent_on date NOT NULL,
  category text NOT NULL CHECK (category IN ('rent', 'electricity', 'wages', 'transport', 'packing', 'repairs', 'phone', 'tea', 'fees', 'other')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  mode text NOT NULL CHECK (mode IN ('cash', 'upi', 'card', 'bank', 'cheque')),
  note text CHECK (length(note) BETWEEN 1 AND 300),
  -- The money a counter took from its drawer for it: the same money, counted once.
  shift_id uuid,
  line_no integer,
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Entered by mistake: cancelled, never edited. The only columns the application may write afterwards.
  cancelled_at timestamptz,
  cancelled_by uuid REFERENCES core."user"(id),
  cancel_reason text CHECK (length(cancel_reason) BETWEEN 3 AND 300),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, shift_id, line_no) REFERENCES sales.cash_move (org_id, shift_id, line_no),
  CONSTRAINT expense_other_ck CHECK (category <> 'other' OR note IS NOT NULL),
  CONSTRAINT expense_move_ck CHECK ((shift_id IS NULL) = (line_no IS NULL) AND (shift_id IS NULL OR mode = 'cash')),
  CONSTRAINT expense_cancel_ck CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL))
);
CREATE INDEX expense_org_day_idx ON ledger.expense (org_id, spent_on);
CREATE UNIQUE INDEX expense_move_uq ON ledger.expense (org_id, shift_id, line_no) WHERE shift_id IS NOT NULL AND cancelled_at IS NULL;

-- Money put into or taken from a drawer that is no expense: to the bank, to the owner, change brought, or written down elsewhere already.
CREATE TABLE ledger.move_set_aside (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  shift_id uuid NOT NULL,
  line_no integer NOT NULL,
  set_by uuid REFERENCES core."user"(id),
  set_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, shift_id, line_no),
  FOREIGN KEY (org_id, shift_id, line_no) REFERENCES sales.cash_move (org_id, shift_id, line_no)
);

-- At which branch a supplier was paid; null for payments of before, which belong to the whole shop.
ALTER TABLE purchase.supplier_payment ADD COLUMN branch_id uuid REFERENCES core.branch(id);

CREATE INDEX kadan_entry_receipt_day_idx ON crm.kadan_entry (org_id, entry_date) WHERE type = 'receipt';
CREATE INDEX cash_move_org_at_idx ON sales.cash_move (org_id, at);

INSERT INTO core.role_permission (role, permission) VALUES ('manager', 'ledger.expense.record') ON CONFLICT DO NOTHING;

GRANT USAGE ON SCHEMA ledger TO wso_app;
GRANT SELECT, INSERT ON ledger.expense, ledger.move_set_aside TO wso_app;
GRANT UPDATE (cancelled_at, cancelled_by, cancel_reason) ON ledger.expense TO wso_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['expense', 'move_set_aside'] LOOP
    EXECUTE format('ALTER TABLE ledger.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE ledger.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON ledger.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
