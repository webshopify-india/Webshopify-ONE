-- 0015: who sees what an item cost (WSO-050, ISS-060, OD-034).
-- Owners hold every permission. The manager buys and the accountant keeps the books: both read purchase
-- bills already. A cashier and other staff do not see cost prices, nor values worked out from them.
INSERT INTO core.role_permission (role, permission) VALUES
  ('manager', 'catalogue.cost.view'),
  ('accountant', 'catalogue.cost.view')
ON CONFLICT DO NOTHING;
