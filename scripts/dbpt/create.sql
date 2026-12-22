-- erp_maintenance on postgres. DBPT_SECRET must be fresh for every runtime.
\set ON_ERROR_STOP on
\getenv secret DBPT_SECRET
\ir identity.sql
CREATE ROLE :"runtime" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD :'secret';
CREATE DATABASE :"db" TEMPLATE template0 ALLOW_CONNECTIONS false;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
ALTER DATABASE :"db" ALLOW_CONNECTIONS true;
