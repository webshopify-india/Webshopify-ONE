-- 0037: stock is written by one function, whichever program writes it (WSO-085, first step; ADR-062). Adds two functions and
-- changes nothing that is there: a release from before goes on working beside them.

-- Holds the on-hand figures of these items at a place until the transaction ends, and tells them. Whoever decides on a figure
-- then posts against that same figure. Always in the same order, so that two entries that touch the same items wait for each
-- other instead of blocking one another for good.
CREATE FUNCTION inventory.hold(p_location uuid, p_variants uuid[]) RETURNS TABLE (variant_id uuid, qty numeric)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  v_org uuid := NULLIF(current_setting('app.org_id', true), '')::uuid;
BEGIN
  PERFORM 1 FROM inventory.location l WHERE l.org_id = v_org AND l.id = p_location;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such place in this shop' USING ERRCODE = 'foreign_key_violation'; END IF;
  IF (SELECT count(*) FROM catalogue.variant v WHERE v.org_id = v_org AND v.id = ANY (p_variants)) <> (SELECT count(DISTINCT x) FROM unnest(p_variants) x) THEN
    RAISE EXCEPTION 'no such item in this shop' USING ERRCODE = 'foreign_key_violation';
  END IF;
  -- An item that never moved has no figure yet: it is given a zero to hold on to.
  INSERT INTO inventory.stock_snapshot AS s (org_id, location_id, variant_id, qty_on_hand, as_of)
    SELECT v_org, p_location, v, 0, clock_timestamp() FROM (SELECT DISTINCT unnest(p_variants) AS v) x ORDER BY v
    ON CONFLICT DO NOTHING;
  RETURN QUERY SELECT s.variant_id, s.qty_on_hand FROM inventory.stock_snapshot s
    WHERE s.org_id = v_org AND s.location_id = p_location AND s.variant_id = ANY (p_variants) ORDER BY s.variant_id FOR UPDATE;
END $$;

-- One row in the ledger and its effect on the on-hand, and on the batch where one is named (ADR-017). The figures are raised or
-- lowered in one statement, so that two changes at the same moment cannot lose one another.
CREATE FUNCTION inventory.post(
  p_branch uuid, p_location uuid, p_variant uuid, p_batch uuid, p_delta numeric, p_unit uuid, p_reason inventory.movement_reason,
  p_ref_type text, p_ref_id uuid, p_note text, p_cost numeric, p_terminal uuid, p_by uuid,
  OUT movement_id uuid, OUT on_hand numeric, OUT batch_on_hand numeric
) LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  v_org uuid := NULLIF(current_setting('app.org_id', true), '')::uuid;
  v_delta numeric(14,3) := p_delta;
BEGIN
  -- A foreign key asks only whether a place or an item is there, in whichever shop: that it is of this one is asked here.
  PERFORM 1 FROM inventory.location l WHERE l.org_id = v_org AND l.id = p_location AND l.branch_id = p_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such place at this branch of this shop' USING ERRCODE = 'foreign_key_violation'; END IF;
  PERFORM 1 FROM catalogue.variant v WHERE v.org_id = v_org AND v.id = p_variant;
  IF NOT FOUND THEN RAISE EXCEPTION 'no such item in this shop' USING ERRCODE = 'foreign_key_violation'; END IF;
  INSERT INTO inventory.stock_movement (org_id, branch_id, location_id, variant_id, batch_id, qty_delta, unit_id, reason, ref_type, ref_id, note, cost_price, terminal_id, created_by)
  VALUES (v_org, p_branch, p_location, p_variant, p_batch, v_delta, p_unit, p_reason, p_ref_type, p_ref_id, p_note,
    -- Kept with the movement: what the goods had cost is asked for long after the cost price has changed (ADR-041).
    coalesce(p_cost, (SELECT b.cost_price FROM inventory.batch b WHERE b.org_id = v_org AND b.id = p_batch), (SELECT v.cost_price FROM catalogue.variant v WHERE v.org_id = v_org AND v.id = p_variant)),
    p_terminal, p_by)
  RETURNING id INTO movement_id;
  INSERT INTO inventory.stock_snapshot AS s (org_id, location_id, variant_id, qty_on_hand, as_of) VALUES (v_org, p_location, p_variant, v_delta, clock_timestamp())
    ON CONFLICT (org_id, location_id, variant_id) DO UPDATE SET qty_on_hand = s.qty_on_hand + excluded.qty_on_hand, as_of = excluded.as_of
    RETURNING s.qty_on_hand INTO on_hand;
  IF p_batch IS NOT NULL THEN
    INSERT INTO inventory.batch_stock AS s (org_id, location_id, variant_id, batch_id, qty_on_hand, as_of) VALUES (v_org, p_location, p_variant, p_batch, v_delta, clock_timestamp())
      ON CONFLICT (org_id, location_id, batch_id) DO UPDATE SET qty_on_hand = s.qty_on_hand + excluded.qty_on_hand, as_of = excluded.as_of
      RETURNING s.qty_on_hand INTO batch_on_hand;
  END IF;
END $$;

REVOKE ALL ON FUNCTION inventory.hold(uuid, uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION inventory.post(uuid, uuid, uuid, uuid, numeric, uuid, inventory.movement_reason, text, uuid, text, numeric, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inventory.hold(uuid, uuid[]) TO wso_app;
GRANT EXECUTE ON FUNCTION inventory.post(uuid, uuid, uuid, uuid, numeric, uuid, inventory.movement_reason, text, uuid, text, numeric, uuid, uuid) TO wso_app;
