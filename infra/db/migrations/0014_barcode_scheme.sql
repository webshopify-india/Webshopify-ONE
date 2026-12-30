-- 0014_barcode_scheme: the shop's own barcodes (WSO-042, M06, ADR-021).
--
-- A shop numbers the items that come without a barcode, and reads the barcodes
-- a weighing scale prints, which carry a weight or a price. Both are "restricted
-- circulation numbers" in the GS1 General Specifications (Release 26.0, sections
-- 2.1.11 and 2.1.12.2): they start with 04, or with 02 or 20 to 29, and mean
-- nothing outside the shop. The checks below keep to those prefixes, so that a
-- number under a prefix GS1 has licensed to someone, India's 890 among them, is
-- never made here (AC-INV-003).

-- ---- the scheme: one row a shop, made the first time it is needed ----------------
CREATE TABLE catalogue.barcode_scheme (
  org_id uuid PRIMARY KEY REFERENCES core.organisation(id),
  -- The two digits that start every number the shop gives an item.
  item_prefix text NOT NULL DEFAULT '04',
  -- The running number the next item gets; 10000000000 when the ten digits are used up.
  next_item_number bigint NOT NULL DEFAULT 1,
  -- The two digits that start a barcode carrying a weight or a price; NULL while the shop has none.
  weighed_prefix text,
  -- Its layout: digits of the item's scale code, whether a verifier digit follows, what the value is.
  weighed_item_digits smallint NOT NULL DEFAULT 5,
  weighed_verifier boolean NOT NULL DEFAULT false,
  weighed_value text NOT NULL DEFAULT 'weight',
  weighed_decimals smallint NOT NULL DEFAULT 3,
  updated_by uuid REFERENCES core."user"(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT barcode_scheme_item_prefix_ck CHECK (item_prefix ~ '^(02|04|2[0-9])$'),
  CONSTRAINT barcode_scheme_next_item_ck CHECK (next_item_number BETWEEN 1 AND 10000000000),
  CONSTRAINT barcode_scheme_weighed_prefix_ck CHECK (weighed_prefix IS NULL OR (weighed_prefix ~ '^(02|2[0-9])$' AND weighed_prefix <> item_prefix)),
  -- The four layouts the standard recommends (table 2-29): 5 + verifier + 4, 4 + verifier + 5, 6 + 4, 5 + 5.
  CONSTRAINT barcode_scheme_layout_ck CHECK (
    (weighed_item_digits = 5 AND weighed_verifier) OR (weighed_item_digits = 4 AND weighed_verifier)
    OR (weighed_item_digits = 6 AND NOT weighed_verifier) OR (weighed_item_digits = 5 AND NOT weighed_verifier)
  ),
  CONSTRAINT barcode_scheme_value_ck CHECK (weighed_value IN ('weight', 'price')),
  CONSTRAINT barcode_scheme_decimals_ck CHECK (weighed_decimals >= 0 AND weighed_decimals <= CASE weighed_value WHEN 'price' THEN 2 ELSE 3 END)
);

-- ---- the item's number on the scale ------------------------------------------------
-- What stands for the item inside a weight or price barcode (a scale calls it the PLU).
ALTER TABLE catalogue.variant ADD COLUMN scale_code integer;
ALTER TABLE catalogue.variant ADD CONSTRAINT variant_scale_code_ck CHECK (scale_code IS NULL OR scale_code BETWEEN 1 AND 999999);
CREATE UNIQUE INDEX variant_org_scale_code_uq ON catalogue.variant (org_id, scale_code) WHERE scale_code IS NOT NULL AND deleted_at IS NULL;

-- ---- grants: the scheme is changed, never removed -----------------------------------
GRANT SELECT, INSERT, UPDATE ON catalogue.barcode_scheme TO wso_app;
REVOKE DELETE ON catalogue.barcode_scheme FROM wso_app;

-- ---- row-level security ---------------------------------------------------------------
ALTER TABLE catalogue.barcode_scheme ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalogue.barcode_scheme FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON catalogue.barcode_scheme
  USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
