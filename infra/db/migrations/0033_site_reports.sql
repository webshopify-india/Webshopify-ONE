-- 0033: a visitor reports a shop's website, and the platform can take one down (WSO-077; ADR-053).
CREATE TABLE sites.report (
  -- Said on the command line: a short number.
  number bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  slug text NOT NULL,
  lang text NOT NULL CHECK (lang IN ('ta', 'en')),
  reason text NOT NULL CHECK (reason IN ('picture', 'goods', 'false', 'offensive', 'other')),
  message text CHECK (char_length(message) BETWEEN 1 AND 1000),
  contact text CHECK (char_length(contact) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz,
  outcome text CHECK (outcome IN ('nothing', 'closed')),
  note text,
  CHECK ((handled_at IS NULL) = (outcome IS NULL)),
  -- Who reported is forgotten once it is dealt with.
  CHECK (handled_at IS NULL OR contact IS NULL)
);
CREATE INDEX report_org_waiting_idx ON sites.report (org_id) WHERE handled_at IS NULL;

-- The application adds a report and can count those that wait. What was written, and by whom, it cannot read: nothing of it can reach the shop.
GRANT INSERT ON sites.report TO wso_app;
GRANT SELECT (org_id, handled_at) ON sites.report TO wso_app;
ALTER TABLE sites.report ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites.report FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites.report USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);

-- Taken down by the platform. The application can read that, and neither set nor lift it.
ALTER TABLE sites.site
  ADD COLUMN blocked_at timestamptz,
  ADD COLUMN blocked_reason text,
  ADD CONSTRAINT site_blocked_ck CHECK ((blocked_at IS NULL) = (blocked_reason IS NULL));
REVOKE INSERT, UPDATE ON sites.site FROM wso_app;
GRANT INSERT (org_id, draft), UPDATE (draft, published, published_at, published_by, updated_at) ON sites.site TO wso_app;
