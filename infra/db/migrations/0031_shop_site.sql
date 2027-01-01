-- 0031: the shop's own website, first version (WSO-073; ADR-049; F-SITES-002, F-SITES-004, F-SITES-005, F-STORE-001).
CREATE SCHEMA IF NOT EXISTS sites;

-- What the owner writes is `draft`; visitors read `published`, a copy made at the moment of publishing.
CREATE TABLE sites.site (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL UNIQUE REFERENCES core.organisation(id),
  draft jsonb NOT NULL,
  published jsonb,
  published_at timestamptz,
  published_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((published IS NULL) = (published_at IS NULL))
);

-- The first part of the site's address. One shop has one; no two shops share one.
CREATE TABLE sites.address (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$' AND slug !~ '--'),
  org_id uuid NOT NULL UNIQUE REFERENCES core.organisation(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT USAGE ON SCHEMA sites TO wso_app;
GRANT SELECT, INSERT, UPDATE ON sites.site TO wso_app;
GRANT SELECT, INSERT ON sites.address TO wso_app;
GRANT UPDATE (slug) ON sites.address TO wso_app;

ALTER TABLE sites.site ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites.site FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites.site USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);

ALTER TABLE sites.address ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites.address FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites.address USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
-- A visitor names an address and nothing else: whoever asks for one sees that one row, never a list of shops.
CREATE POLICY visitor_by_slug ON sites.address FOR SELECT USING (slug = NULLIF(current_setting('app.site_slug', true), ''));

-- An address once published is printed on bags and boards: it stays.
CREATE FUNCTION sites.address_stays() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.slug <> OLD.slug AND EXISTS (SELECT 1 FROM sites.site s WHERE s.org_id = OLD.org_id AND s.published IS NOT NULL) THEN
    RAISE EXCEPTION 'the address of a published website stays' USING ERRCODE = 'check_violation', CONSTRAINT = 'address_stays';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER address_stays BEFORE UPDATE OF slug ON sites.address FOR EACH ROW EXECUTE FUNCTION sites.address_stays();

CREATE INDEX product_org_online_idx ON catalogue.product (org_id) WHERE online_visible AND deleted_at IS NULL;

INSERT INTO core.role_permission (role, permission) VALUES ('manager', 'sites.site.manage') ON CONFLICT DO NOTHING;
