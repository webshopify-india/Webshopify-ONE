-- 0025: goods supplied in another State (WSO-060; ADR-036; IGST Act, sections 5, 7 and 10; ISS-076, ISS-077).
-- The tax is then IGST, and neither CGST nor SGST. `place_of_supply` is the code of that State; null: the shop's own.

ALTER TABLE sales.bill
  ADD COLUMN igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  ADD COLUMN place_of_supply text CHECK (place_of_supply ~ '^[0-9]{2}$'),
  DROP CONSTRAINT bill_adds_up_ck,
  ADD CONSTRAINT bill_adds_up_ck CHECK (taxable_value + cgst + sgst + igst + cess + round_off = grand_total),
  ADD CONSTRAINT bill_one_tax_ck CHECK (CASE WHEN place_of_supply IS NULL THEN igst = 0 ELSE cgst = 0 AND sgst = 0 END);
ALTER TABLE sales.bill_line
  ADD COLUMN igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  DROP CONSTRAINT bill_line_adds_up_ck,
  ADD CONSTRAINT bill_line_adds_up_ck CHECK (taxable_value + cgst + sgst + igst + cess = line_total);

ALTER TABLE sales.credit_note
  ADD COLUMN igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  ADD COLUMN place_of_supply text CHECK (place_of_supply ~ '^[0-9]{2}$'),
  DROP CONSTRAINT credit_adds_up_ck,
  ADD CONSTRAINT credit_adds_up_ck CHECK (taxable_value + cgst + sgst + igst + cess + round_off = grand_total),
  ADD CONSTRAINT credit_one_tax_ck CHECK (CASE WHEN place_of_supply IS NULL THEN igst = 0 ELSE cgst = 0 AND sgst = 0 END);
ALTER TABLE sales.credit_line
  ADD COLUMN igst numeric(14,2) NOT NULL DEFAULT 0 CHECK (igst >= 0),
  DROP CONSTRAINT credit_line_adds_up_ck,
  ADD CONSTRAINT credit_line_adds_up_ck CHECK (taxable_value + cgst + sgst + igst + cess = line_total);
