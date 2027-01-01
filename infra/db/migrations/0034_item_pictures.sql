-- 0034: several pictures for one item, in an order (WSO-078; ADR-054). The first is the one on the list.
ALTER TABLE sites.picture
  ADD COLUMN position smallint NOT NULL DEFAULT 0 CHECK (position BETWEEN 0 AND 4),
  DROP CONSTRAINT picture_org_id_product_id_key,
  DROP CONSTRAINT picture_check,
  -- Looked at when a statement is done, so that pictures can change places.
  ADD CONSTRAINT picture_place_uq UNIQUE NULLS NOT DISTINCT (org_id, product_id, position) DEFERRABLE INITIALLY IMMEDIATE,
  -- The shop has one, and it has a large size. An item's older pictures have none.
  ADD CONSTRAINT picture_shop_ck CHECK (product_id IS NOT NULL OR (large IS NOT NULL AND position = 0));
GRANT UPDATE (position) ON sites.picture TO wso_app;
