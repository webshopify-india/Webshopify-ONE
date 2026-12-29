-- 0001_core: tenancy, identity, roles, entitlements, audit, settings.
-- Applied by scripts/db/migrate.mjs as the owner role. Forward-only.
-- Mirrors libs/domain/core/src/lib/db/schema.ts; the SQL here is authoritative
-- for roles, grants and row-level security (ADR-003, ADR-007).

CREATE SCHEMA IF NOT EXISTS core;

CREATE TYPE core.gst_scheme AS ENUM ('regular', 'composition', 'unregistered');
CREATE TYPE core.org_status AS ENUM ('active', 'read_only', 'export_only', 'closed');
CREATE TYPE core.role AS ENUM ('owner', 'manager', 'cashier', 'accountant', 'staff');
CREATE TYPE core.terminal_status AS ENUM ('pending', 'active', 'deactivated');
CREATE TYPE core.release_channel AS ENUM ('alpha', 'beta', 'stable');
CREATE TYPE core.setting_scope AS ENUM ('org', 'branch', 'terminal');

CREATE TABLE core.organisation (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  legal_name text NOT NULL,
  trade_name text NOT NULL,
  trade_name_ta text,
  gstin text,
  gst_scheme core.gst_scheme NOT NULL DEFAULT 'unregistered',
  pan text,
  state_code text NOT NULL DEFAULT '33',
  default_language text NOT NULL DEFAULT 'ta',
  status core.org_status NOT NULL DEFAULT 'active',
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.branch (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  code text NOT NULL,
  name text NOT NULL,
  name_ta text,
  address jsonb NOT NULL DEFAULT '{}'::jsonb,
  state_code text NOT NULL DEFAULT '33',
  place_of_supply text NOT NULL DEFAULT '33',
  fssai_number text CHECK (fssai_number IS NULL OR fssai_number ~ '^[0-9]{14}$'),
  invoice_prefix text NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX branch_org_code_uq ON core.branch (org_id, code);

CREATE TABLE core.terminal (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  branch_id uuid NOT NULL REFERENCES core.branch(id),
  code text NOT NULL,
  name text NOT NULL,
  device_public_key text,
  status core.terminal_status NOT NULL DEFAULT 'pending',
  channel core.release_channel NOT NULL DEFAULT 'stable',
  app_version text,
  last_sync_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX terminal_org_branch_code_uq ON core.terminal (org_id, branch_id, code);

-- Platform-level: a person may belong to several organisations.
CREATE TABLE core."user" (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  phone text UNIQUE,
  email text UNIQUE,
  password_hash text,
  name text NOT NULL,
  preferred_language text NOT NULL DEFAULT 'ta',
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.membership (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  user_id uuid NOT NULL REFERENCES core."user"(id),
  role core.role NOT NULL,
  branch_scope uuid[] NOT NULL DEFAULT '{}'::uuid[],
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX membership_org_user_uq ON core.membership (org_id, user_id);

-- Platform-level role to permission map.
CREATE TABLE core.role_permission (
  role core.role NOT NULL,
  permission text NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE TABLE core.entitlement (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  module text NOT NULL,
  feature text NOT NULL,
  limit_value integer,
  enabled boolean NOT NULL DEFAULT true,
  effective_from timestamptz NOT NULL DEFAULT now(),
  effective_to timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX entitlement_org_module_idx ON core.entitlement (org_id, module);

CREATE TABLE core.audit_log (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL,
  actor_user_id uuid,
  terminal_id uuid,
  entity text NOT NULL,
  entity_id text NOT NULL,
  action text NOT NULL,
  reason text,
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_org_created_idx ON core.audit_log (org_id, created_at);

CREATE TABLE core.setting (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  scope core.setting_scope NOT NULL,
  scope_id uuid,
  key text NOT NULL,
  value jsonb NOT NULL,
  effective_from timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX setting_org_scope_key_idx ON core.setting (org_id, scope, scope_id, key);

-- Seed the permission map for the first roles (expanded per module as modules land).
INSERT INTO core.role_permission (role, permission) VALUES
  ('owner', '*'),
  ('manager', 'sales.bill.create'), ('manager', 'sales.bill.void'), ('manager', 'sales.discount.override'),
  ('manager', 'inventory.stock.adjust'), ('manager', 'purchase.bill.create'), ('manager', 'ledger.report.view'),
  ('manager', 'core.terminal.manage'), ('manager', 'core.user.view'),
  ('cashier', 'sales.bill.create'), ('cashier', 'sales.payment.record'), ('cashier', 'sales.hold.manage'),
  ('accountant', 'ledger.report.view'), ('accountant', 'ledger.export'),
  ('staff', 'core.self.view');

-- Application role: no BYPASSRLS, least privilege.
GRANT USAGE ON SCHEMA core TO wso_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA core TO wso_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA core GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wso_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA core TO wso_app;
-- The audit log is append-only for the application.
REVOKE UPDATE, DELETE ON core.audit_log FROM wso_app;
-- The permission map is read-only for the application.
REVOKE INSERT, UPDATE, DELETE ON core.role_permission FROM wso_app;

-- Row-level security. `app.org_id` is set per transaction by withTenant();
-- with no context current_setting(..., true) is NULL and every policy denies.
ALTER TABLE core.organisation ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.organisation FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.organisation
  USING (id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.org_id', true), '')::uuid);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['branch', 'terminal', 'membership', 'entitlement', 'audit_log', 'setting'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON core.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;

-- core."user" holds people across organisations; the API reads it only through
-- authentication and membership code paths. Column-level protection of phone
-- and e-mail follows in a later migration (Security-Architecture §5).
