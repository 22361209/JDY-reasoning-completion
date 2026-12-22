-- Cluster administrator, once on a dedicated fresh PG16 cluster. Connect to postgres.
\set ON_ERROR_STOP on
\getenv secret DBPT_SECRET
BEGIN;
CREATE ROLE erp_maintenance LOGIN NOSUPERUSER CREATEDB CREATEROLE PASSWORD :'secret';
REVOKE ALL ON DATABASE postgres, template1 FROM PUBLIC;
GRANT CONNECT ON DATABASE postgres TO erp_maintenance;
GRANT EXECUTE ON FUNCTION pg_control_system() TO erp_maintenance;
COMMIT;
