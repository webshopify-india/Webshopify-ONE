-- 0020: who made a bill, and who allowed what the counter may not give by itself (WSO-055; ADR-032; AC-POS-004, AC-POS-013).
-- By name and by membership, as the counter knew them that day. No reference: a bill keeps what it says, whoever leaves the shop.
ALTER TABLE sales.bill
  ADD COLUMN made_by uuid,
  ADD COLUMN made_by_name text,
  ADD COLUMN approved_by uuid,
  ADD COLUMN approved_by_name text,
  ADD CONSTRAINT bill_people_ck CHECK ((made_by IS NULL) = (made_by_name IS NULL) AND (approved_by IS NULL) = (approved_by_name IS NULL));
