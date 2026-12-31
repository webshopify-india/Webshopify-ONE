-- 0029: goods come back at any counter (WSO-066; ADR-042; ISS-082). Counters ask at every call for late credit notes of
-- others on their bills.
CREATE INDEX credit_note_org_received_idx ON sales.credit_note (org_id, received_at);
