-- erp_maintenance inside target DB, after successful Flyway migration.
\set ON_ERROR_STOP on
\ir identity.sql
BEGIN;
SELECT 1 / (current_database() = :'db')::int;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO :"runtime";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"runtime";
REVOKE ALL ON TABLE public.flyway_schema_history FROM :"runtime";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"runtime";
ALTER DEFAULT PRIVILEGES FOR ROLE erp_maintenance IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"runtime";
ALTER DEFAULT PRIVILEGES FOR ROLE erp_maintenance IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO :"runtime";
GRANT CONNECT ON DATABASE :"db" TO :"runtime";
COMMIT;
