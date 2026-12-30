-- Runs once when the local PostgreSQL volume is created.
-- Two roles, as Docs/Architecture/Multi-Tenant-Architecture.md requires:
--   wso_owner (created by the image) owns the schema and runs migrations;
--   wso_app has no BYPASSRLS and is what the API and worker connect as.
CREATE ROLE wso_app LOGIN PASSWORD 'wso_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT CONNECT ON DATABASE webshopify_one TO wso_app;
