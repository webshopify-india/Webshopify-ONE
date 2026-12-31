-- 0026: links that show one bill to whoever has them (WSO-061; ADR-037; F-POS-011, AC-POS-011).
-- Only a hash of the link's secret is kept: whoever reads this table cannot open a bill with it.
CREATE TABLE sales.bill_share (
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  bill_id uuid NOT NULL,
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (org_id, token_hash),
  FOREIGN KEY (org_id, bill_id) REFERENCES sales.bill (org_id, id),
  CHECK (expires_at > created_at)
);
CREATE INDEX bill_share_org_bill_idx ON sales.bill_share (org_id, bill_id);
GRANT SELECT, INSERT ON sales.bill_share TO wso_app;
GRANT UPDATE (revoked_at) ON sales.bill_share TO wso_app;
ALTER TABLE sales.bill_share ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.bill_share FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sales.bill_share USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
