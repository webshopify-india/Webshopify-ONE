-- 0005_catalogue: tax schedule, units, categories, products, variants, barcodes (WSO-025, M06).
-- Database-Design §catalogue and §tax. Platform rows (org_id NULL) are maintained here;
-- organisations may add their own rows alongside, protected by row-level security.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS tax;
CREATE SCHEMA IF NOT EXISTS catalogue;

CREATE TYPE catalogue.product_type AS ENUM ('goods', 'service');
CREATE TYPE catalogue.barcode_kind AS ENUM ('ean', 'upc', 'internal', 'weight_embedded');

-- ---- tax -------------------------------------------------------------------

CREATE TABLE tax.tax_class (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid REFERENCES core.organisation(id),
  code text NOT NULL,
  name text NOT NULL,
  name_ta text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (org_id, code)
);

CREATE TABLE tax.tax_rate (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  tax_class_id uuid NOT NULL REFERENCES tax.tax_class(id),
  rate_percent numeric(5,2) NOT NULL,
  cess_percent numeric(5,2) NOT NULL DEFAULT 0,
  effective_from date NOT NULL,
  effective_to date,
  source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE INDEX tax_rate_class_from_idx ON tax.tax_rate (tax_class_id, effective_from);

-- GST schedule. Current slabs 5%, 18%, 40% in force from 2025-09-22 (RC-032, 56th Council);
-- 12% and 28% closed on 2025-09-21. Start dates before 2025 are the GST introduction date
-- [UNVERIFIED: 2017-07-01 is not in the verification log; only bills dated before 2025-09-22 would depend on it].
INSERT INTO tax.tax_class (code, name, name_ta) VALUES
  ('NIL', 'GST nil rated (0%)', 'ஜிஎஸ்டி 0%'),
  ('EXEMPT', 'GST exempt', 'ஜிஎஸ்டி விலக்கு'),
  ('GST0_25', 'GST 0.25%', 'ஜிஎஸ்டி 0.25%'),
  ('GST3', 'GST 3%', 'ஜிஎஸ்டி 3%'),
  ('GST5', 'GST 5%', 'ஜிஎஸ்டி 5%'),
  ('GST12', 'GST 12% (closed 2025-09-21)', 'ஜிஎஸ்டி 12% (2025-09-21 வரை)'),
  ('GST18', 'GST 18%', 'ஜிஎஸ்டி 18%'),
  ('GST28', 'GST 28% (closed 2025-09-21)', 'ஜிஎஸ்டி 28% (2025-09-21 வரை)'),
  ('GST40', 'GST 40%', 'ஜிஎஸ்டி 40%');

INSERT INTO tax.tax_rate (tax_class_id, rate_percent, cess_percent, effective_from, effective_to, source)
SELECT c.id, r.rate, 0, r.from_date, r.to_date, r.source
FROM (VALUES
  ('NIL',     0.00,  DATE '2017-07-01', NULL::date,         'GST introduction [UNVERIFIED date]'),
  ('EXEMPT',  0.00,  DATE '2017-07-01', NULL,               'GST introduction [UNVERIFIED date]'),
  ('GST0_25', 0.25,  DATE '2017-07-01', NULL,               'GST introduction [UNVERIFIED date]'),
  ('GST3',    3.00,  DATE '2017-07-01', NULL,               'GST introduction [UNVERIFIED date]'),
  ('GST5',    5.00,  DATE '2017-07-01', NULL,               'RC-032: merit rate retained 2025-09-22'),
  ('GST12',   12.00, DATE '2017-07-01', DATE '2025-09-21',  'RC-032: slab withdrawn 2025-09-22'),
  ('GST18',   18.00, DATE '2017-07-01', NULL,               'RC-032: standard rate retained 2025-09-22'),
  ('GST28',   28.00, DATE '2017-07-01', DATE '2025-09-21',  'RC-032: slab withdrawn 2025-09-22'),
  ('GST40',   40.00, DATE '2025-09-22', NULL,               'RC-032: demerit rate from 2025-09-22')
) AS r(code, rate, from_date, to_date, source)
JOIN tax.tax_class c ON c.code = r.code AND c.org_id IS NULL;

-- ---- catalogue ---------------------------------------------------------------

CREATE TABLE catalogue.unit (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid REFERENCES core.organisation(id),
  code text NOT NULL,
  name text NOT NULL,
  name_ta text,
  decimals integer NOT NULL DEFAULT 0 CHECK (decimals BETWEEN 0 AND 3),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (org_id, code)
);

CREATE TABLE catalogue.unit_conversion (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid REFERENCES core.organisation(id),
  from_unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  to_unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  factor numeric(18,6) NOT NULL CHECK (factor > 0),
  UNIQUE (from_unit_id, to_unit_id)
);

INSERT INTO catalogue.unit (code, name, name_ta, decimals) VALUES
  ('PCS', 'Piece', 'எண்ணிக்கை', 0),
  ('KG', 'Kilogram', 'கிலோ', 3),
  ('G', 'Gram', 'கிராம்', 0),
  ('L', 'Litre', 'லிட்டர்', 3),
  ('ML', 'Millilitre', 'மில்லி', 0),
  ('PKT', 'Packet', 'பாக்கெட்', 0),
  ('BOX', 'Box', 'பெட்டி', 0),
  ('DOZ', 'Dozen', 'டஜன்', 0),
  ('M', 'Metre', 'மீட்டர்', 2),
  ('BAG', 'Bag', 'மூட்டை', 0);

INSERT INTO catalogue.unit_conversion (from_unit_id, to_unit_id, factor)
SELECT f.id, t.id, v.factor
FROM (VALUES ('KG', 'G', 1000), ('L', 'ML', 1000), ('DOZ', 'PCS', 12)) AS v(from_code, to_code, factor)
JOIN catalogue.unit f ON f.code = v.from_code AND f.org_id IS NULL
JOIN catalogue.unit t ON t.code = v.to_code AND t.org_id IS NULL;

CREATE TABLE catalogue.category (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  parent_id uuid REFERENCES catalogue.category(id),
  name text NOT NULL,
  name_ta text,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (org_id, name)
);

CREATE TABLE catalogue.product (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  category_id uuid REFERENCES catalogue.category(id),
  name text NOT NULL,
  name_ta text,
  description text,
  type catalogue.product_type NOT NULL DEFAULT 'goods',
  tax_class_id uuid NOT NULL REFERENCES tax.tax_class(id),
  hsn_code text CHECK (hsn_code IS NULL OR hsn_code ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
  base_unit_id uuid NOT NULL REFERENCES catalogue.unit(id),
  is_loose boolean NOT NULL DEFAULT false,
  track_batches boolean NOT NULL DEFAULT false,
  track_serials boolean NOT NULL DEFAULT false,
  online_visible boolean NOT NULL DEFAULT false,
  images jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX product_org_name_idx ON catalogue.product (org_id, name);
-- Partial matches in either language at the counter and in the admin (Database-Design §indexes).
CREATE INDEX product_name_trgm_idx ON catalogue.product USING gin (lower(name) gin_trgm_ops);
CREATE INDEX product_name_ta_trgm_idx ON catalogue.product USING gin (name_ta gin_trgm_ops);

CREATE TABLE catalogue.variant (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  product_id uuid NOT NULL REFERENCES catalogue.product(id),
  sku text NOT NULL,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  mrp numeric(12,2) CHECK (mrp IS NULL OR mrp >= 0),
  selling_price numeric(12,2) NOT NULL CHECK (selling_price >= 0),
  cost_price numeric(12,2) CHECK (cost_price IS NULL OR cost_price >= 0),
  unit_id uuid REFERENCES catalogue.unit(id),
  reorder_level numeric(14,3) CHECK (reorder_level IS NULL OR reorder_level >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE UNIQUE INDEX variant_org_sku_uq ON catalogue.variant (org_id, sku) WHERE deleted_at IS NULL;
CREATE INDEX variant_org_product_idx ON catalogue.variant (org_id, product_id);

CREATE TABLE catalogue.barcode (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  code text NOT NULL,
  kind catalogue.barcode_kind NOT NULL DEFAULT 'ean',
  is_primary boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);

-- ---- permissions -------------------------------------------------------------
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'catalogue.product.manage')
ON CONFLICT DO NOTHING;

-- ---- grants ----------------------------------------------------------------------
GRANT USAGE ON SCHEMA tax, catalogue TO wso_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA tax, catalogue TO wso_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA tax GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wso_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA catalogue GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO wso_app;

-- ---- row-level security -----------------------------------------------------------
-- Tenant tables: the organisation in the transaction context only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['category', 'product', 'variant', 'barcode'] LOOP
    EXECUTE format('ALTER TABLE catalogue.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE catalogue.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON catalogue.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;

-- Platform rows plus the organisation's own: everyone reads platform rows; writes stay inside the organisation.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalogue.unit', 'catalogue.unit_conversion', 'tax.tax_class'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY platform_or_tenant ON %s USING (org_id IS NULL OR org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;

ALTER TABLE tax.tax_rate ENABLE ROW LEVEL SECURITY;
ALTER TABLE tax.tax_rate FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_or_tenant ON tax.tax_rate
  USING (EXISTS (SELECT 1 FROM tax.tax_class c WHERE c.id = tax_class_id AND (c.org_id IS NULL OR c.org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)))
  WITH CHECK (EXISTS (SELECT 1 FROM tax.tax_class c WHERE c.id = tax_class_id AND c.org_id = NULLIF(current_setting('app.org_id', true), '')::uuid));
