-- 0004_memberships_pins: people management and the cashier PIN model (WSO-024).
-- A PIN unlocks a staff identity on a shared counter PC; it is a slow hash (scrypt),
-- never the PIN itself, with a failure counter and a lock (Security-Architecture §13).

ALTER TABLE core.membership
  ADD COLUMN pin_hash text,
  ADD COLUMN pin_set_at timestamptz,
  ADD COLUMN pin_failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN pin_locked_until timestamptz,
  ADD COLUMN invited_by uuid REFERENCES core."user"(id),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- Managers may manage the counter and the books (cashier, accountant, staff);
-- the service layer keeps them from touching managers and owners.
INSERT INTO core.role_permission (role, permission) VALUES ('manager', 'core.user.manage')
ON CONFLICT DO NOTHING;
