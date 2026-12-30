-- 0009_device_tables_rls: the two device tables get row-level security too
-- (WSO-034; Docs/Operations/Security-Baseline.md, SB-01).
--
-- A registration code and a device session are found by their secret (only its
-- hash is stored) before any shop is known. That is why 0002 left these two
-- tables without row-level security, and that part stays: with no shop
-- selected, the application reads and writes them as before.
--
-- What changes is everything else. Once a shop is selected, which is every
-- signed-in request, only that shop's rows exist here. A mistake in a handler
-- can no longer read, revoke or forge another shop's device credentials.

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['core.terminal_registration', 'core.device_session'] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_or_before_one ON %s
         USING (NULLIF(current_setting(''app.org_id'', true), '''') IS NULL
                OR org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)
         WITH CHECK (NULLIF(current_setting(''app.org_id'', true), '''') IS NULL
                OR org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
