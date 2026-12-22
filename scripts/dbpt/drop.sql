-- erp_maintenance on postgres. Drain sessions beforehand. No forced termination.
\set ON_ERROR_STOP on
\ir identity.sql
SELECT 1 / (:'db' <> 'erp_platform')::int;
ALTER ROLE :"runtime" NOLOGIN;
REVOKE CONNECT ON DATABASE :"db" FROM :"runtime";
DROP DATABASE :"db";
DROP ROLE :"runtime";
