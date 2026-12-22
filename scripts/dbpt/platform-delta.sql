-- Test oracle only. Applied to a disposable copy of the migrated public schema.
DELETE FROM document_number_sequence;
DELETE FROM inv_stock_balance;
DELETE FROM sys_permission WHERE permission_code IN ('finance.settle','finance.report.view');
DELETE FROM sys_permission_catalog WHERE permission_code IN ('finance.settle','finance.report.view');
DELETE FROM sys_user_account_set;
DELETE FROM sys_user_role;
DELETE FROM sys_user;
DELETE FROM sys_account_set;

ALTER TABLE sys_account_set
    DROP COLUMN schema_name,
    ALTER database_name TYPE varchar(63), ALTER database_name SET NOT NULL,
    ALTER attachment_prefix TYPE varchar(200), ALTER attachment_prefix SET NOT NULL,
    ALTER redis_key_prefix SET NOT NULL,
    ADD UNIQUE(database_name), ADD UNIQUE(attachment_prefix), ADD UNIQUE(redis_key_prefix),
    ADD CHECK (database_name ~ '^erp_t_[0-9a-f]{32}$'),
    ADD database_id uuid NOT NULL UNIQUE,
    ADD UNIQUE(id, database_id),
    ADD status varchar(32) NOT NULL DEFAULT 'PROVISIONING'
        CHECK (status IN ('PROVISIONING','MIGRATING','READY','DRAINING','DISABLED','MIGRATION_FAILED','ARCHIVED','DELETED')),
    ADD route_version bigint NOT NULL DEFAULT 1,
    ADD migration_version varchar(64);

CREATE FUNCTION protect_database_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.database_id IS DISTINCT FROM NEW.database_id
       OR OLD.database_name IS DISTINCT FROM NEW.database_name
       OR OLD.id IS DISTINCT FROM NEW.id OR (OLD.status = 'DELETED' AND NEW.status <> 'DELETED') THEN
        RAISE EXCEPTION 'Database identity must be retained';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER immutable_database_identity BEFORE UPDATE OR DELETE ON sys_account_set
    FOR EACH ROW EXECUTE FUNCTION protect_database_identity();

ALTER TABLE sys_user_account_set ADD role_id uuid NOT NULL REFERENCES sys_role(id);
ALTER TABLE sys_account_set_backup
    DROP COLUMN backup_schema_name,
    DROP CONSTRAINT sys_account_set_backup_account_set_id_fkey,
    ADD FOREIGN KEY(account_set_id) REFERENCES sys_account_set(id),
    ADD artifact_location text NOT NULL,
    ADD size_bytes bigint NOT NULL CHECK(size_bytes >= 0),
    ADD sha256 varchar(64) NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
    ADD format_version varchar(64) NOT NULL,
    ADD attachment_manifest jsonb NOT NULL DEFAULT '[]';

CREATE TABLE sys_platform_operation_log (LIKE sys_operation_log INCLUDING ALL);
CREATE TABLE sys_account_set_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id varchar(120) UNIQUE NOT NULL,
    account_set_id uuid NOT NULL REFERENCES sys_account_set(id),
    job_type varchar(64) NOT NULL,
    phase varchar(64) NOT NULL,
    status varchar(32) NOT NULL DEFAULT 'PENDING'
        CHECK(status IN ('PENDING','RUNNING','RETRYING','SUCCEEDED','FAILED','CANCELLED','NEEDS_MANUAL_REVIEW')),
    retry_count integer NOT NULL DEFAULT 0 CHECK(retry_count >= 0),
    error_summary text,
    payload jsonb NOT NULL DEFAULT '{}',
    result jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    finished_at timestamptz
);
CREATE UNIQUE INDEX uq_active_job ON sys_account_set_job(account_set_id)
    WHERE status IN ('PENDING','RUNNING','RETRYING');

CREATE TABLE sys_account_set_db_credential (
    account_set_id uuid PRIMARY KEY REFERENCES sys_account_set(id),
    database_id uuid NOT NULL UNIQUE,
    FOREIGN KEY(account_set_id, database_id) REFERENCES sys_account_set(id, database_id),
    runtime_username varchar(63) NOT NULL UNIQUE CHECK(runtime_username ~ '^erp_t_[0-9a-f]{32}_rt$'),
    password_ciphertext text NOT NULL,
    key_version integer NOT NULL CHECK(key_version > 0),
    rotated_at timestamptz NOT NULL DEFAULT now()
);
