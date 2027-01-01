-- 0032: pictures on a shop's website (WSO-075; ADR-051; first part of F-SITES-008). Only the small WebP files made here are kept, never what was sent.
-- A reference to an item carries its shop: foreign keys are checked without row-level security (baseline SB-39).
ALTER TABLE catalogue.product ADD CONSTRAINT product_org_id_id_uq UNIQUE (org_id, id);

CREATE TABLE sites.picture (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- Null: the picture of the shop itself.
  product_id uuid,
  -- Its name on the web: random, and a new one for each picture, so that a browser may keep what it has.
  key text NOT NULL CHECK (key ~ '^[0-9a-f]{32}$'),
  width integer NOT NULL CHECK (width > 0),
  height integer NOT NULL CHECK (height > 0),
  tiny bytea NOT NULL CHECK (octet_length(tiny) BETWEEN 1 AND 50000),
  small bytea NOT NULL CHECK (octet_length(small) BETWEEN 1 AND 500000),
  large bytea CHECK (octet_length(large) BETWEEN 1 AND 1500000),
  created_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((product_id IS NULL) = (large IS NOT NULL)),
  UNIQUE NULLS NOT DISTINCT (org_id, product_id),
  UNIQUE (org_id, key),
  FOREIGN KEY (org_id, product_id) REFERENCES catalogue.product (org_id, id)
);
-- They are packed already.
ALTER TABLE sites.picture ALTER COLUMN tiny SET STORAGE EXTERNAL, ALTER COLUMN small SET STORAGE EXTERNAL, ALTER COLUMN large SET STORAGE EXTERNAL;

GRANT SELECT, INSERT, DELETE ON sites.picture TO wso_app;
ALTER TABLE sites.picture ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites.picture FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites.picture USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
