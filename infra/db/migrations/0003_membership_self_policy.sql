-- 0003: a signed-in person may read their own memberships across organisations
-- (to list the organisations they can switch to). Permissive policies combine
-- with OR, so tenant_isolation keeps working inside an organisation. Writes
-- still require the tenant context.
CREATE POLICY self_memberships ON core.membership FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);
