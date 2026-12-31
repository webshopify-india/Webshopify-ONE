-- 0028: profit and loss (WSO-065; ADR-041; F-FIN-008; AC-FIN-004). From now on every stock movement keeps what a unit
-- cost at that moment (inventory.stock_movement.cost_price); the application writes it. Rows of before stay as they are.
-- What a bill or a credit note moved is found by the document, and losses by their day.
CREATE INDEX stock_movement_org_ref_idx ON inventory.stock_movement (org_id, ref_type, ref_id);
CREATE INDEX stock_movement_org_loss_idx ON inventory.stock_movement (org_id, created_at) WHERE reason IN ('wastage', 'count', 'adjustment');
