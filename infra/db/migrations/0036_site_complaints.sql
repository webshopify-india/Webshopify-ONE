-- 0036: complaints about a shop, made on its website (WSO-086; ADR-061; Consumer Protection (E-Commerce) Rules, 2020, rules 4(5) and 7(1)(f)).
CREATE TABLE sites.complaint (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL REFERENCES core.organisation(id),
  -- Told to whoever complains: counts up within the shop.
  number integer NOT NULL CHECK (number > 0),
  -- Of the address where they see how it stands. The address itself is kept nowhere.
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  lang text NOT NULL CHECK (lang IN ('ta', 'en')),
  -- The number of an order, where it is about one; as it was written.
  order_number integer CHECK (order_number > 0),
  -- Empty once they are no longer needed.
  name text CHECK (char_length(name) BETWEEN 1 AND 80),
  phone text CHECK (phone ~ '^[6-9][0-9]{9}$'),
  message text CHECK (char_length(message) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  answer text CHECK (char_length(answer) BETWEEN 1 AND 1000),
  closed_at timestamptz,
  CHECK ((closed_at IS NULL) = (answer IS NULL)),
  CHECK (closed_at IS NULL OR seen_at IS NOT NULL),
  CHECK (closed_at IS NOT NULL OR (name IS NOT NULL AND phone IS NOT NULL AND message IS NOT NULL)),
  UNIQUE (org_id, number),
  UNIQUE (org_id, token_hash)
);
CREATE INDEX complaint_org_open_idx ON sites.complaint (org_id, number) WHERE closed_at IS NULL;

GRANT SELECT, INSERT ON sites.complaint TO wso_app;
GRANT UPDATE (name, phone, message, seen_at, answer, closed_at) ON sites.complaint TO wso_app;
ALTER TABLE sites.complaint ENABLE ROW LEVEL SECURITY;
ALTER TABLE sites.complaint FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sites.complaint USING (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK (org_id = NULLIF(current_setting('app.org_id', true), '')::uuid);

-- Who complained, and of what, is forgotten 180 days after the answer, in every shop: the page says so. As with orders
-- (0035) this lets the application do one thing for all shops, and learn no more than how many.
CREATE FUNCTION sites.forget_complaints() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH gone AS (
    UPDATE sites.complaint SET name = NULL, phone = NULL, message = NULL
    WHERE closed_at < now() - interval '180 days' AND (name IS NOT NULL OR phone IS NOT NULL OR message IS NOT NULL) RETURNING 1
  ) SELECT count(*) FROM gone
$$;
REVOKE ALL ON FUNCTION sites.forget_complaints() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION sites.forget_complaints() TO wso_app;
