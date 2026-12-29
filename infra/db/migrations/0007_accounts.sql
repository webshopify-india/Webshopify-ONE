-- 0007_accounts: plan catalogue, subscriptions and payment intents (WSO-028, ADR-012).
-- Plans and prices are platform data; an organisation's subscription and payment
-- intents are tenant data under row-level security.

CREATE TYPE core.plan_kind AS ENUM ('demo', 'paid');
CREATE TYPE core.plan_status AS ENUM ('draft', 'published', 'retired');
CREATE TYPE core.billing_period AS ENUM ('monthly', 'annual');
CREATE TYPE core.subscription_status AS ENUM ('active', 'converted', 'ended', 'cancelled');
CREATE TYPE core.payment_status AS ENUM ('created', 'succeeded', 'failed', 'expired');

-- ---- platform catalogue ------------------------------------------------------

CREATE TABLE core.plan (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_-]{1,31}$'),
  kind core.plan_kind NOT NULL,
  name text NOT NULL,
  name_ta text,
  status core.plan_status NOT NULL DEFAULT 'draft',
  -- Length of a demo plan in days; NULL for paid plans.
  demo_days integer CHECK (demo_days IS NULL OR demo_days BETWEEN 1 AND 90),
  -- Days of full access after a paid period ends (OD-024 decides the number).
  grace_days integer NOT NULL DEFAULT 0 CHECK (grace_days BETWEEN 0 AND 90),
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'demo') = (demo_days IS NOT NULL))
);

-- The limits a plan grants; copied to core.entitlement when a subscription starts.
CREATE TABLE core.plan_entitlement (
  plan_code text NOT NULL REFERENCES core.plan(code),
  module text NOT NULL,
  feature text NOT NULL,
  limit_value integer,
  enabled boolean NOT NULL DEFAULT true,
  PRIMARY KEY (plan_code, module, feature)
);

-- Prices with effective dates. `source` names the owner decision that approved the price.
-- No price is seeded: prices are hypotheses until OD-007.
CREATE TABLE core.plan_price (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  plan_code text NOT NULL REFERENCES core.plan(code),
  period core.billing_period NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR',
  effective_from date NOT NULL,
  effective_to date,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX plan_price_plan_period_idx ON core.plan_price (plan_code, period, effective_from);

-- ---- tenant data -------------------------------------------------------------------

-- What an organisation has and until when. One active row per organisation; older rows are history.
CREATE TABLE core.subscription (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  plan_code text NOT NULL REFERENCES core.plan(code),
  kind core.plan_kind NOT NULL,
  period core.billing_period,
  status core.subscription_status NOT NULL DEFAULT 'active',
  period_start timestamptz NOT NULL DEFAULT now(),
  period_end timestamptz NOT NULL,
  -- Changes are allowed until this moment: the period end plus the plan's grace days.
  access_until timestamptz NOT NULL,
  payment_intent_id uuid,
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end > period_start AND access_until >= period_end)
);
CREATE UNIQUE INDEX subscription_one_active_per_org_uq ON core.subscription (org_id) WHERE status = 'active';
CREATE INDEX subscription_org_idx ON core.subscription (org_id, created_at DESC);

CREATE TABLE core.payment_intent (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  plan_code text NOT NULL REFERENCES core.plan(code),
  period core.billing_period NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'INR',
  provider text NOT NULL,
  provider_ref text,
  status core.payment_status NOT NULL DEFAULT 'created',
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);
CREATE INDEX payment_intent_org_idx ON core.payment_intent (org_id, created_at DESC);

ALTER TABLE core.entitlement ADD COLUMN subscription_id uuid REFERENCES core.subscription(id);
-- One demo per person (ADR-012): set when the person's demo organisation is created.
ALTER TABLE core."user" ADD COLUMN demo_started_at timestamptz;

-- ---- the demo plan (OD-023: five days) ----------------------------------------------
INSERT INTO core.plan (code, kind, name, name_ta, status, demo_days, sort)
VALUES ('DEMO', 'demo', 'Five-day demo', 'ஐந்து நாள் டெமோ', 'published', 5, 0);

INSERT INTO core.plan_entitlement (plan_code, module, feature, limit_value, enabled) VALUES
  ('DEMO', 'ADMIN', 'branches', 3, true),
  ('DEMO', 'POS', 'terminals_per_branch', 1, true),
  ('DEMO', 'ADMIN', 'users', 10, true),
  ('DEMO', 'SITES', 'custom_domain', NULL, true),
  ('DEMO', 'STORE', 'online_orders', NULL, true);

-- ---- organisations that exist already (development and test data) --------------------
-- Each becomes a demo that started when the organisation was created.
INSERT INTO core.subscription (org_id, plan_code, kind, status, period_start, period_end, access_until)
SELECT o.id, 'DEMO', 'demo', 'active', o.created_at, o.created_at + interval '5 days', o.created_at + interval '5 days'
FROM core.organisation o
WHERE NOT EXISTS (SELECT 1 FROM core.subscription s WHERE s.org_id = o.id);

UPDATE core.entitlement e
SET subscription_id = s.id, effective_to = s.access_until
FROM core.subscription s
WHERE s.org_id = e.org_id AND e.subscription_id IS NULL AND e.effective_to IS NULL;

UPDATE core."user" u
SET demo_started_at = x.first_created
FROM (
  SELECT m.user_id, min(o.created_at) AS first_created
  FROM core.membership m JOIN core.organisation o ON o.id = m.org_id
  WHERE m.role = 'owner'
  GROUP BY m.user_id
) x
WHERE u.id = x.user_id AND u.demo_started_at IS NULL;

-- ---- grants: the catalogue is read-only for the application ----------------------------
REVOKE INSERT, UPDATE, DELETE ON core.plan, core.plan_entitlement, core.plan_price FROM wso_app;

-- ---- row-level security for the tenant tables -------------------------------------------
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscription', 'payment_intent'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON core.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
