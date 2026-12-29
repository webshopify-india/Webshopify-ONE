-- 0002_auth: one-time passcodes, user sessions, terminal registration codes,
-- device sessions. Platform-level tables (no row-level security): they are
-- looked up by token or code before a tenant context exists. Only hashes are
-- stored; expiry and attempt limits are enforced by the API
-- (Docs/Architecture/Security-Architecture.md §3).

CREATE TABLE core.otp_challenge (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  phone text NOT NULL,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  request_ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_challenge_phone_created_idx ON core.otp_challenge (phone, created_at);

CREATE TABLE core.session (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES core."user"(id),
  token_hash text NOT NULL UNIQUE,
  user_agent text,
  ip text,
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_user_idx ON core.session (user_id);

CREATE TABLE core.terminal_registration (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL,
  terminal_id uuid NOT NULL REFERENCES core.terminal(id),
  code_hash text NOT NULL UNIQUE,
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX terminal_registration_terminal_idx ON core.terminal_registration (terminal_id);

CREATE TABLE core.device_session (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL,
  terminal_id uuid NOT NULL REFERENCES core.terminal(id),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_session_terminal_idx ON core.device_session (terminal_id);

-- The application role already receives SELECT, INSERT, UPDATE, DELETE on new
-- tables in schema core through ALTER DEFAULT PRIVILEGES (0001_core).
