-- 0024: kadan at the counters (WSO-059; ADR-035, AC-CRM-002, AC-POS-007).

-- A counter follows customers as it follows items (migration 0016): by the number of the transaction that last changed
-- anything about them, what they owe included.
ALTER TABLE crm.customer ADD COLUMN changed_xid xid8 NOT NULL DEFAULT pg_current_xact_id();
CREATE INDEX customer_org_changed_idx ON crm.customer (org_id, changed_xid);

CREATE FUNCTION crm.customer_marks_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.changed_xid := pg_current_xact_id();
  RETURN NEW;
END $$;
CREATE TRIGGER customer_marks_change BEFORE UPDATE ON crm.customer FOR EACH ROW EXECUTE FUNCTION crm.customer_marks_change();

CREATE FUNCTION crm.kadan_entry_marks_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE crm.customer SET changed_xid = pg_current_xact_id() WHERE org_id = NEW.org_id AND id = NEW.customer_id;
  RETURN NULL;
END $$;
CREATE TRIGGER kadan_entry_marks_change AFTER INSERT ON crm.kadan_entry FOR EACH ROW EXECUTE FUNCTION crm.kadan_entry_marks_change();

-- On whose account a bill is, whole or in part.
ALTER TABLE sales.bill ADD COLUMN customer_id uuid, ADD FOREIGN KEY (org_id, customer_id) REFERENCES crm.customer (org_id, id);
CREATE INDEX bill_org_customer_idx ON sales.bill (org_id, customer_id) WHERE customer_id IS NOT NULL;
-- Goods that came back may lower what is owed.
ALTER TABLE sales.credit_note DROP CONSTRAINT credit_note_refund_mode_check, ADD CONSTRAINT credit_note_refund_mode_check CHECK (refund_mode IN ('cash', 'upi', 'card', 'kadan'));

-- What customers paid on their accounts during a shift; none before this.
ALTER TABLE sales.shift
  ADD COLUMN received_total numeric(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN cash_received numeric(14,2) NOT NULL DEFAULT 0,
  DROP CONSTRAINT shift_adds_up_ck,
  ADD CONSTRAINT shift_adds_up_ck CHECK (opening + cash_sales + moved - cash_returns + cash_received = expected);
