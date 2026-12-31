-- 0019: a counter whose PC is replaced, and bills that come by file (WSO-052 part 4; ADR-028; ISS-078, ISS-081).
--
-- A new PC never goes on in the series of the old one: the old one may have handed out numbers the cloud has not heard
-- of, and a bill number is given once (CGST Rule 46(b)). It is a counter of its own, which names the one it follows.
ALTER TABLE core.terminal
  ADD COLUMN replaces_id uuid REFERENCES core.terminal(id),
  ADD CONSTRAINT terminal_replaces_another_ck CHECK (replaces_id IS DISTINCT FROM id);
CREATE INDEX terminal_replaces_idx ON core.terminal (replaces_id) WHERE replaces_id IS NOT NULL;

-- Bills from the second copy of a counter are brought in by a person: the owner, or a manager for their branches.
INSERT INTO core.role_permission (role, permission) VALUES ('manager', 'sales.bill.rescue') ON CONFLICT DO NOTHING;
