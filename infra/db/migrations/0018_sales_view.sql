-- 0018: who reads the shop's bills (WSO-052 part 3; F-POS-014, AC-SYNC-005).
-- Owners hold every permission. The manager runs the branch and the accountant keeps the books. A cashier has the bills
-- on the counter; a day's takings are not shown to them here.
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'sales.bill.view'),
  ('accountant', 'sales.bill.view')
ON CONFLICT DO NOTHING;
