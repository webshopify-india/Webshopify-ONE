-- 0012_branches: a shop with more than one place (WSO-043, ADR-019; F-ADMIN-002, AC-ADMIN-002).
--
-- A branch is a place of the same business under the same GST registration. Until
-- now every shop had the one branch made at sign-up and no way to add another.
-- From here a shop adds branches within its plan's limit and closes one it no
-- longer runs. Three things hold whatever the application does:
--
--   - a branch is closed, never deleted: bills, stock, counters and people's
--     access point at it;
--   - a closed branch says when it was closed;
--   - no two branches of a shop share the letters that start their bill numbers,
--     and none starts with another's. A bill number is
--     <type><branch><counter>/<year>/<sequence> with nothing between branch and
--     counter (Offline-Sync-Architecture §5), so "AB" with counter "C1" and "ABC"
--     with counter "1" would be one and the same series.

ALTER TABLE core.branch
  ADD COLUMN status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  ADD COLUMN closed_at timestamptz,
  ADD CONSTRAINT branch_closed_at_ck CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  -- Two or three capital letters or digits: what the first branch of every shop already has.
  ADD CONSTRAINT branch_invoice_prefix_ck CHECK (invoice_prefix ~ '^[A-Z0-9]{2,3}$');

CREATE UNIQUE INDEX branch_org_invoice_prefix_uq ON core.branch (org_id, invoice_prefix);

-- ---- no prefix begins with another branch's prefix ---------------------------------------
CREATE FUNCTION core.branch_prefix_is_distinct() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  clash text;
BEGIN
  -- One shop's branches are written one at a time, so two added at the same moment see each other.
  PERFORM pg_advisory_xact_lock(hashtextextended('branches:' || NEW.org_id::text, 0));
  SELECT b.invoice_prefix INTO clash
  FROM core.branch b
  WHERE b.org_id = NEW.org_id
    AND b.id <> NEW.id
    AND (starts_with(b.invoice_prefix, NEW.invoice_prefix) OR starts_with(NEW.invoice_prefix, b.invoice_prefix))
  LIMIT 1;
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'bill prefix % would read like the prefix % of another branch of this shop', NEW.invoice_prefix, clash
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'branch_invoice_prefix_distinct';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER branch_prefix_is_distinct
  BEFORE INSERT OR UPDATE OF invoice_prefix ON core.branch
  FOR EACH ROW EXECUTE FUNCTION core.branch_prefix_is_distinct();

-- ---- permissions ----------------------------------------------------------------------------
-- Adding a branch, closing one and opening it again change what the shop pays for and how its
-- bills are numbered: core.branch.manage is given to no role, so it is the owner's alone.
-- A branch's name, address and FSSAI number are the manager's to keep right (core.branch.edit),
-- for the branches that manager works at (Multi-Tenant-Architecture §6).
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'core.branch.edit')
ON CONFLICT DO NOTHING;

-- ---- grants ---------------------------------------------------------------------------------
REVOKE DELETE ON core.branch FROM wso_app;
