ALTER TABLE sys_account_set DROP CONSTRAINT sys_account_set_status_check,
 ADD CHECK(status IN ('PROVISIONING','MIGRATING','READY','DRAINING','DISABLED','MIGRATION_FAILED','ARCHIVED','DELETED','FAILED'));
CREATE TABLE retired_route(
 database_id uuid PRIMARY KEY, database_name text UNIQUE NOT NULL, account_set_id uuid NOT NULL,
 retired_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION protect_database_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND (OLD.id<>NEW.id OR (OLD.status='DELETED' AND NEW.status<>'DELETED'))) THEN
   RAISE EXCEPTION 'Retain identity';
 END IF;
 IF TG_OP='UPDATE' AND (OLD.database_id<>NEW.database_id OR OLD.database_name<>NEW.database_name) THEN
   IF OLD.status<>'DISABLED' OR NEW.status<>'READY' OR NEW.route_version<=OLD.route_version
      OR NOT EXISTS(SELECT FROM sys_account_set_job WHERE account_set_id=OLD.id AND job_type='RESTORE' AND status='RUNNING') THEN
     RAISE EXCEPTION 'Invalid route change';
   END IF;
   INSERT INTO retired_route(database_id,database_name,account_set_id) VALUES(OLD.database_id,OLD.database_name,OLD.id);
 END IF;
 IF EXISTS(SELECT FROM retired_route WHERE database_id=NEW.database_id OR database_name=NEW.database_name) THEN
   RAISE EXCEPTION 'Retired route';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER check_new_route BEFORE INSERT ON sys_account_set FOR EACH ROW EXECUTE FUNCTION protect_database_identity();

CREATE TABLE employee_audit_pending (
    log_id uuid PRIMARY KEY REFERENCES sys_platform_operation_log(id),
    account_set_id uuid NOT NULL REFERENCES sys_account_set(id),
    database_id uuid NOT NULL
);
REVOKE ALL ON flyway_schema_history FROM erp_platform_runtime;

ALTER TABLE sys_account_set_backup ADD COLUMN source_database_id uuid;
REVOKE DELETE,UPDATE,TRUNCATE ON retired_route FROM erp_platform_runtime;
