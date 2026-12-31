-- 0030: the shop's data to take away (WSO-069; ADR-045; F-ADMIN-009, AC-ADMIN-007). A ticket opens one download, once and
-- within minutes; only a hash of it is kept. The file itself is kept nowhere.
CREATE TABLE core.export_ticket (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  requested_by uuid NOT NULL REFERENCES core."user"(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  -- The last byte went out; null: broken off, or under way.
  finished_at timestamptz,
  rows bigint,
  PRIMARY KEY (org_id, token_hash),
  CHECK (expires_at > requested_at)
);
CREATE INDEX export_ticket_org_time_idx ON core.export_ticket (org_id, requested_at DESC);
GRANT SELECT, INSERT ON core.export_ticket TO wso_app;
REVOKE UPDATE, DELETE ON core.export_ticket FROM wso_app;
GRANT UPDATE (used_at, finished_at, rows) ON core.export_ticket TO wso_app;
ALTER TABLE core.export_ticket ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.export_ticket FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.export_ticket USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
