-- 0023: customers and their kadan (WSO-058; ADR-035; F-CRM-001, F-CRM-002, F-CRM-005; AC-CRM-001 to AC-CRM-003).
-- What a customer owes is never stored: it is the sum of the entries, which are written once. An entry above zero
-- raises what is owed, one below lowers it. A sum below zero is an advance the shop holds.

CREATE SCHEMA IF NOT EXISTS crm;

CREATE TABLE crm.customer (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- Given by whoever records the customer, so that a counter without internet can do it too, and a second click makes no second one.
  id uuid NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  name_ta text CHECK (length(name_ta) BETWEEN 1 AND 160),
  -- An Indian mobile number, ten digits.
  phone text CHECK (phone ~ '^[6-9][0-9]{9}$'),
  address text CHECK (length(address) BETWEEN 1 AND 300),
  gstin text CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  -- The most this customer may owe; null: the shop has set none.
  kadan_limit numeric(14,2) CHECK (kadan_limit >= 0),
  language text NOT NULL DEFAULT 'ta' CHECK (language IN ('ta', 'en')),
  -- Since when offers may be sent; null: not asked, not given, or taken back. Each change is in the audit log.
  marketing_consent_at timestamptz,
  -- The personal details were removed at the person's wish. The entries stay: they belong to the shop's books.
  erased_at timestamptz,
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  CONSTRAINT customer_erased_ck CHECK (erased_at IS NULL OR (phone IS NULL AND address IS NULL AND gstin IS NULL AND name_ta IS NULL AND marketing_consent_at IS NULL))
);
CREATE UNIQUE INDEX customer_phone_uq ON crm.customer (org_id, phone) WHERE phone IS NOT NULL;
CREATE INDEX customer_org_name_idx ON crm.customer (org_id, lower(name));

CREATE TABLE crm.kadan_entry (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  id uuid NOT NULL,
  customer_id uuid NOT NULL,
  branch_id uuid REFERENCES core.branch(id),
  terminal_id uuid REFERENCES core.terminal(id),
  entry_date date NOT NULL,
  type text NOT NULL CHECK (type IN ('opening', 'sale', 'receipt', 'return', 'adjustment')),
  amount numeric(14,2) NOT NULL CHECK (amount <> 0),
  -- How a payment was made.
  mode text CHECK (mode IN ('cash', 'upi', 'card', 'bank', 'cheque')),
  ref_type text,
  ref_id uuid,
  note text CHECK (length(note) BETWEEN 1 AND 300),
  created_by uuid REFERENCES core."user"(id),
  -- As a counter named them.
  made_by_name text,
  approved_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, id),
  FOREIGN KEY (org_id, customer_id) REFERENCES crm.customer (org_id, id),
  CONSTRAINT kadan_entry_sign_ck CHECK ((type = 'sale' AND amount > 0) OR (type IN ('receipt', 'return') AND amount < 0) OR type IN ('opening', 'adjustment')),
  CONSTRAINT kadan_entry_mode_ck CHECK ((type = 'receipt') = (mode IS NOT NULL)),
  CONSTRAINT kadan_entry_note_ck CHECK (type <> 'adjustment' OR note IS NOT NULL)
);
CREATE INDEX kadan_entry_customer_idx ON crm.kadan_entry (org_id, customer_id, entry_date, created_at, id);
-- What was owed before the shop kept it here is said once.
CREATE UNIQUE INDEX kadan_entry_opening_uq ON crm.kadan_entry (org_id, customer_id) WHERE type = 'opening';
-- A bill or a credit note is on an account once.
CREATE UNIQUE INDEX kadan_entry_ref_uq ON crm.kadan_entry (org_id, ref_type, ref_id) WHERE ref_id IS NOT NULL;

-- ---- who may do what: owners hold everything ----------------------------------------------
-- crm.kadan.adjust (an entry with nothing but a reason behind it) and crm.customer.erase are given to no role: owners only.
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'crm.customer.view'),
  ('manager', 'crm.customer.manage'),
  ('manager', 'crm.kadan.receive'),
  ('accountant', 'crm.customer.view')
ON CONFLICT DO NOTHING;

GRANT USAGE ON SCHEMA crm TO wso_app;
GRANT SELECT, INSERT, UPDATE ON crm.customer TO wso_app;
GRANT SELECT, INSERT ON crm.kadan_entry TO wso_app;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer', 'kadan_entry'] LOOP
    EXECUTE format('ALTER TABLE crm.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE crm.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON crm.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
