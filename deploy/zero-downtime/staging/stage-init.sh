#!/bin/sh
set -eu
test "$POSTGRES_PASSWORD" != "$BLD_DB_PASSWORD"
test "$POSTGRES_PASSWORD" != "$BLD_MAINTENANCE_DB_PASSWORD"
test "$BLD_DB_PASSWORD" != "$BLD_MAINTENANCE_DB_PASSWORD"
DBPT_SECRET="$BLD_MAINTENANCE_DB_PASSWORD" psql -X -U postgres -d postgres \
    -f /docker-entrypoint-initdb.d/dbpt/bootstrap.sql
psql -X -v ON_ERROR_STOP=1 -U erp_maintenance -d postgres <<'SQL'
\getenv pass BLD_DB_PASSWORD
CREATE ROLE erp_platform_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'pass';
CREATE DATABASE erp_staging TEMPLATE template0 ALLOW_CONNECTIONS false;
REVOKE ALL ON DATABASE erp_staging FROM PUBLIC;
GRANT CONNECT ON DATABASE erp_staging TO erp_platform_runtime;
ALTER DATABASE erp_staging ALLOW_CONNECTIONS true;
\connect erp_staging
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO erp_platform_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_platform_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO erp_platform_runtime;
SQL
psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres <<'SQL'
\getenv pass STAGE_LOOKUP
CREATE ROLE stage_lookup LOGIN PASSWORD :'pass';
GRANT CONNECT ON DATABASE postgres TO stage_lookup;
CREATE FUNCTION public.stage_credentials(text) RETURNS TABLE(username name, secret text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
 SELECT rolname, rolpassword FROM pg_authid WHERE rolname = $1 AND rolcanlogin
 AND (rolname IN ('erp_platform_runtime','erp_maintenance') OR rolname ~ '^erp_t_[a-f0-9]{32}_rt$')
 AND (rolvaliduntil IS NULL OR rolvaliduntil > now())
$$;
REVOKE ALL ON FUNCTION public.stage_credentials(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stage_credentials(text) TO stage_lookup;
SQL
