#!/bin/sh
set -eu
export BLD_DB_PASSWORD="${BLD_DB_PASSWORD-${JDY_DB_PASSWORD-}}"
export BLD_MAINTENANCE_DB_PASSWORD="${BLD_MAINTENANCE_DB_PASSWORD-${JDY_MAINTENANCE_DB_PASSWORD-}}"
: "${BLD_DB_PASSWORD:?}" "${BLD_MAINTENANCE_DB_PASSWORD:?}"
test "$POSTGRES_PASSWORD" != "$BLD_DB_PASSWORD"
test "$POSTGRES_PASSWORD" != "$BLD_MAINTENANCE_DB_PASSWORD"
test "$BLD_DB_PASSWORD" != "$BLD_MAINTENANCE_DB_PASSWORD"
cd /docker-entrypoint-initdb.d/dbpt
DBPT_SECRET="$BLD_MAINTENANCE_DB_PASSWORD" psql -X -U postgres -d postgres -f bootstrap.sql
DBPT_SECRET="$BLD_DB_PASSWORD" psql -X -U erp_maintenance -d postgres -v db=erp_platform -f create.sql
psql -X -v ON_ERROR_STOP=1 -U erp_maintenance -d erp_platform <<'SQL'
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE erp_platform TO erp_platform_runtime;
GRANT USAGE ON SCHEMA public TO erp_platform_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO erp_platform_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO erp_platform_runtime;
SQL
