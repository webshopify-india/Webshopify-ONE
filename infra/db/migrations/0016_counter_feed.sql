-- 0016: what a billing counter is told about items (WSO-052; ADR-026, Offline-Sync-Architecture §6).
--
-- A counter keeps the shop's items on its own disk and asks from time to time what has changed. Each variant carries the
-- number of the transaction that last changed anything a counter needs: name, price, MRP, tax class, HSN code, unit,
-- barcodes, or that it is gone. A cost price is not among them: a counter is not told it, nor that it changed.
--
-- A counter's bookmark is the oldest transaction still open when it began to read. Whatever was not to be seen then has
-- that number or a higher one, so nothing falls between two readings, however long a transaction took to finish.
-- Times would not do: an import that began before the reading and ended after it carries an earlier time.

ALTER TABLE catalogue.variant ADD COLUMN changed_xid xid8 NOT NULL DEFAULT pg_current_xact_id();
CREATE INDEX variant_org_changed_idx ON catalogue.variant (org_id, changed_xid);

CREATE FUNCTION catalogue.variant_marks_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.selling_price, NEW.mrp, NEW.unit_id, NEW.product_id, NEW.deleted_at) IS DISTINCT FROM (OLD.selling_price, OLD.mrp, OLD.unit_id, OLD.product_id, OLD.deleted_at) THEN
    NEW.changed_xid := pg_current_xact_id();
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER variant_marks_change BEFORE UPDATE ON catalogue.variant FOR EACH ROW EXECUTE FUNCTION catalogue.variant_marks_change();

CREATE FUNCTION catalogue.product_marks_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE catalogue.variant SET changed_xid = pg_current_xact_id() WHERE product_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER product_marks_change AFTER UPDATE ON catalogue.product FOR EACH ROW
  WHEN ((NEW.name, NEW.name_ta, NEW.hsn_code, NEW.tax_class_id, NEW.base_unit_id, NEW.deleted_at) IS DISTINCT FROM (OLD.name, OLD.name_ta, OLD.hsn_code, OLD.tax_class_id, OLD.base_unit_id, OLD.deleted_at))
  EXECUTE FUNCTION catalogue.product_marks_change();

CREATE FUNCTION catalogue.barcode_marks_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    UPDATE catalogue.variant SET changed_xid = pg_current_xact_id() WHERE id = OLD.variant_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    UPDATE catalogue.variant SET changed_xid = pg_current_xact_id() WHERE id = NEW.variant_id;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER barcode_marks_change AFTER INSERT OR UPDATE OF code, variant_id OR DELETE ON catalogue.barcode FOR EACH ROW EXECUTE FUNCTION catalogue.barcode_marks_change();
