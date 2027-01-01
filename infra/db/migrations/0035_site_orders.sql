-- 0035: orders on a shop's website, fetched and paid at the shop (WSO-079; ADR-055; first part of F-STORE-002, 004, 006).
ALTER TABLE sites.site ADD COLUMN orders_open boolean NOT NULL DEFAULT false;
GRANT UPDATE (orders_open) ON sites.site TO wso_app;

CREATE TABLE sites.shop_order (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- Said at the counter: counts up within the shop.
  number integer NOT NULL CHECK (number > 0),
  -- Of the address where the shopper sees the order. The address itself is kept nowhere.
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  lang text NOT NULL CHECK (lang IN ('ta', 'en')),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'accepted', 'ready', 'done', 'declined', 'cancelled')),
  -- Empty once they are no longer needed.
  name text CHECK (char_length(name) BETWEEN 1 AND 80),
  phone text CHECK (phone ~ '^[6-9][0-9]{9}$'),
  note text CHECK (char_length(note) BETWEEN 1 AND 300),
  total numeric(14,2) NOT NULL CHECK (total >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  CHECK ((status IN ('done', 'declined', 'cancelled')) = (closed_at IS NOT NULL)),
  CHECK (closed_at IS NOT NULL OR (name IS NOT NULL AND phone IS NOT NULL)),
  UNIQUE (org_id, id),
  UNIQUE (org_id, number),
  -- Sent twice by an impatient finger it is still one order.
  UNIQUE (org_id, token_hash)
);
CREATE INDEX shop_order_org_open_idx ON sites.shop_order (org_id, number) WHERE closed_at IS NULL;

-- What was ordered, at the price of that moment.
CREATE TABLE sites.shop_order_line (
  org_id uuid NOT NULL,
  order_id uuid NOT NULL,
  line_no smallint NOT NULL CHECK (line_no BETWEEN 1 AND 50),
  variant_id uuid NOT NULL REFERENCES catalogue.variant(id),
  name text NOT NULL,
  name_ta text,
  unit text NOT NULL,
  unit_ta text,
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  price numeric(12,2) NOT NULL CHECK (price >= 0),
  total numeric(14,2) NOT NULL CHECK (total >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES sites.shop_order (org_id, id)
);

GRANT SELECT, INSERT ON sites.shop_order, sites.shop_order_line TO wso_app;
GRANT UPDATE (status, name, phone, note, changed_at, closed_at) ON sites.shop_order TO wso_app;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shop_order', 'shop_order_line'] LOOP
    EXECUTE format('ALTER TABLE sites.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE sites.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON sites.%I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;

INSERT INTO core.role_permission (role, permission) VALUES ('manager', 'sites.order.manage'), ('cashier', 'sites.order.manage') ON CONFLICT DO NOTHING;

-- Who ordered is forgotten 30 days after it is over, in every shop, whether somebody looks or not: the page promises it.
-- The application sees one shop at a time; this lets it do this one thing for all of them, and learn no more than how many.
CREATE FUNCTION sites.forget_shoppers() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH gone AS (
    UPDATE sites.shop_order SET name = NULL, phone = NULL, note = NULL
    WHERE closed_at < now() - interval '30 days' AND (name IS NOT NULL OR phone IS NOT NULL OR note IS NOT NULL) RETURNING 1
  ) SELECT count(*) FROM gone
$$;
REVOKE ALL ON FUNCTION sites.forget_shoppers() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sites.forget_shoppers() TO wso_app;
