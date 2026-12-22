CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

CREATE FUNCTION public.jdy_require_secure_user_password() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $_$
BEGIN
    IF NEW.password_hash IS NULL OR NOT (
        NEW.password_hash = '{disabled}' OR
        NEW.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid credential storage format';
    END IF;
    RETURN NEW;
END;
$_$;

CREATE FUNCTION public.protect_database_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.database_id IS DISTINCT FROM NEW.database_id
       OR OLD.database_name IS DISTINCT FROM NEW.database_name
       OR OLD.id IS DISTINCT FROM NEW.id OR (OLD.status = 'DELETED' AND NEW.status <> 'DELETED') THEN
        RAISE EXCEPTION 'Database identity must be retained';
    END IF;
    RETURN NEW;
END;
$$;

CREATE SEQUENCE public.md_customer_system_no_seq
    START WITH 200000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE public.md_employee_system_no_seq
    START WITH 600000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE public.md_financial_account_system_no_seq
    START WITH 700000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE public.md_product_system_no_seq
    START WITH 100000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE public.md_production_department_system_no_seq
    START WITH 500000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE public.md_supplier_system_no_seq
    START WITH 300000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE SEQUENCE public.md_warehouse_system_no_seq
    START WITH 400000001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

CREATE TABLE public.sys_account_set (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    environment character varying(80) DEFAULT '本地开发'::character varying NOT NULL,
    database_name character varying(63) NOT NULL,
    attachment_prefix character varying(200) NOT NULL,
    redis_key_prefix character varying(120) NOT NULL,
    accounting_period character varying(20) DEFAULT '2026-06'::character varying NOT NULL,
    business_period character varying(20) DEFAULT '2026-06'::character varying NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    initialized boolean DEFAULT false NOT NULL,
    initialized_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    disabled_at timestamp with time zone,
    disabled_reason text DEFAULT ''::text NOT NULL,
    inventory_opening_locked boolean DEFAULT false NOT NULL,
    inventory_opening_locked_at timestamp with time zone,
    inventory_opening_lock_reason character varying(32),
    database_id uuid NOT NULL,
    status character varying(32) DEFAULT 'PROVISIONING'::character varying NOT NULL,
    route_version bigint DEFAULT 1 NOT NULL,
    migration_version character varying(64),
    CONSTRAINT ck_sys_account_set_inventory_activation CHECK ((((NOT inventory_opening_locked) AND (inventory_opening_locked_at IS NULL) AND (inventory_opening_lock_reason IS NULL)) OR (inventory_opening_locked AND (inventory_opening_locked_at IS NOT NULL) AND (inventory_opening_lock_reason IS NOT NULL) AND (inventory_opening_lock_reason IN ('MANUAL', 'FIRST_FORMAL_STOCK', 'EXISTING_FORMAL_STOCK'))))),
    CONSTRAINT sys_account_set_database_name_check CHECK (((database_name)::text ~ '^erp_t_[0-9a-f]{32}$'::text)),
    CONSTRAINT sys_account_set_status_check CHECK ((status IN ('PROVISIONING', 'MIGRATING', 'READY', 'DRAINING', 'DISABLED', 'MIGRATION_FAILED', 'ARCHIVED', 'DELETED')))
);

CREATE TABLE public.sys_account_set_backup (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_set_id uuid NOT NULL,
    account_set_code character varying(80) NOT NULL,
    account_set_name character varying(200) NOT NULL,
    backup_name character varying(160) NOT NULL,
    attachment_prefix text DEFAULT ''::text NOT NULL,
    table_count integer DEFAULT 0 NOT NULL,
    row_count bigint DEFAULT 0 NOT NULL,
    restored_at timestamp with time zone,
    restored_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    artifact_location text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 character varying(64) NOT NULL,
    format_version character varying(64) NOT NULL,
    attachment_manifest jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT sys_account_set_backup_sha256_check CHECK (((sha256)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT sys_account_set_backup_size_bytes_check CHECK ((size_bytes >= 0))
);

CREATE TABLE public.sys_account_set_db_credential (
    account_set_id uuid NOT NULL,
    database_id uuid NOT NULL,
    runtime_username character varying(63) NOT NULL,
    password_ciphertext text NOT NULL,
    key_version integer NOT NULL,
    rotated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sys_account_set_db_credential_key_version_check CHECK ((key_version > 0)),
    CONSTRAINT sys_account_set_db_credential_runtime_username_check CHECK (((runtime_username)::text ~ '^erp_t_[0-9a-f]{32}_rt$'::text))
);

CREATE TABLE public.sys_account_set_job (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id character varying(120) NOT NULL,
    account_set_id uuid NOT NULL,
    job_type character varying(64) NOT NULL,
    phase character varying(64) NOT NULL,
    status character varying(32) DEFAULT 'PENDING'::character varying NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    error_summary text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    CONSTRAINT sys_account_set_job_retry_count_check CHECK ((retry_count >= 0)),
    CONSTRAINT sys_account_set_job_status_check CHECK ((status IN ('PENDING', 'RUNNING', 'RETRYING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'NEEDS_MANUAL_REVIEW')))
);

CREATE TABLE public.sys_notification_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel character varying(40) NOT NULL,
    template_code character varying(120) NOT NULL,
    recipient_user_id uuid,
    recipient_username character varying(80) NOT NULL,
    recipient_contact character varying(240),
    title character varying(160) NOT NULL,
    body text NOT NULL,
    source_type character varying(120),
    source_id uuid,
    status character varying(40) DEFAULT 'SENT'::character varying NOT NULL,
    provider character varying(80) DEFAULT 'LOCAL'::character varying NOT NULL,
    provider_message_id character varying(160),
    failure_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    retry_count integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    provider_receipt_status character varying(40),
    provider_receipt_at timestamp with time zone,
    CONSTRAINT ck_sys_notification_outbox_channel CHECK ((channel IN ('IN_APP', 'EMAIL', 'SMS'))),
    CONSTRAINT ck_sys_notification_outbox_receipt_status CHECK (((provider_receipt_status IS NULL) OR (provider_receipt_status IN ('DELIVERED', 'FAILED', 'BOUNCED', 'UNKNOWN')))),
    CONSTRAINT ck_sys_notification_outbox_status CHECK ((status IN ('PENDING', 'SENT', 'FAILED')))
);

CREATE TABLE public.sys_password_reset_request (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    username character varying(80) NOT NULL,
    contact_note character varying(240),
    status character varying(30) DEFAULT 'PENDING'::character varying NOT NULL,
    requested_user_id uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    handled_at timestamp with time zone,
    handled_by uuid,
    handle_note character varying(240),
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT ck_sys_password_reset_request_pending_user CHECK ((((status)::text <> 'PENDING'::text) OR (requested_user_id IS NOT NULL))),
    CONSTRAINT ck_sys_password_reset_request_status CHECK ((status IN ('PENDING', 'DONE', 'REJECTED', 'EXPIRED')))
);

CREATE TABLE public.sys_permission (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    role_id uuid NOT NULL,
    permission_code character varying(160) NOT NULL,
    enabled boolean DEFAULT true NOT NULL
);

CREATE TABLE public.sys_permission_catalog (
    permission_code character varying(160) NOT NULL,
    module_name character varying(80) NOT NULL,
    permission_name character varying(160) NOT NULL,
    sort_no integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT true NOT NULL
);

CREATE TABLE public.sys_platform_operation_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    module_code character varying(80) NOT NULL,
    action_code character varying(80) NOT NULL,
    target_type character varying(120) NOT NULL,
    target_id uuid,
    before_state jsonb,
    after_state jsonb,
    success boolean NOT NULL,
    failure_reason text,
    operated_by uuid,
    operated_at timestamp with time zone DEFAULT now() NOT NULL,
    account_set_id uuid,
    account_set_code character varying(80) DEFAULT ''::character varying NOT NULL,
    account_set_name character varying(200) DEFAULT ''::character varying NOT NULL,
    actor_type character varying(32) NOT NULL,
    actor_username character varying(80),
    actor_display_name character varying(120),
    target_no character varying(200) DEFAULT ''::character varying NOT NULL,
    CONSTRAINT ck_sys_operation_log_actor_provenance CHECK (((((actor_type)::text = 'USER'::text) AND (operated_by IS NOT NULL) AND (NULLIF(btrim((actor_username)::text), ''::text) IS NOT NULL) AND ((actor_display_name IS NULL) OR (NULLIF(btrim((actor_display_name)::text), ''::text) IS NOT NULL))) OR ((actor_type IN ('SYSTEM', 'ANONYMOUS', 'HISTORICAL_UNKNOWN')) AND (operated_by IS NULL) AND (actor_username IS NULL) AND (actor_display_name IS NULL)))),
    CONSTRAINT ck_sys_operation_log_actor_type CHECK ((actor_type IN ('USER', 'SYSTEM', 'ANONYMOUS', 'HISTORICAL_UNKNOWN'))),
    CONSTRAINT ck_sys_operation_log_failure_reason CHECK ((success OR (NULLIF(btrim(failure_reason), ''::text) IS NOT NULL)))
);

CREATE TABLE public.sys_role (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    enabled boolean DEFAULT true NOT NULL
);

CREATE TABLE public.sys_session_account_scope (
    session_token uuid NOT NULL,
    user_id uuid NOT NULL,
    account_set_id uuid NOT NULL,
    scope_token uuid NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ck_sys_session_account_scope_version CHECK ((version >= 0))
);

CREATE TABLE public.sys_setting (
    setting_key character varying(160) NOT NULL,
    setting_value text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    version bigint DEFAULT 0 NOT NULL
);

CREATE TABLE public.sys_user (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    username character varying(80) NOT NULL,
    display_name character varying(120) NOT NULL,
    password_hash character varying(255) NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    version bigint DEFAULT 0 NOT NULL,
    failed_login_count integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    active_session_token text,
    active_session_started_at timestamp with time zone,
    last_session_replaced_at timestamp with time zone,
    session_generation integer DEFAULT 0 NOT NULL,
    default_account_set_id uuid,
    CONSTRAINT ck_sys_user_secure_password CHECK ((((password_hash)::text = '{disabled}'::text) OR ((password_hash)::text ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'::text)))
);

CREATE TABLE public.sys_user_account_set (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    account_set_id uuid NOT NULL,
    role_code character varying(80) DEFAULT 'MEMBER'::character varying NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    employee_code character varying(80),
    role_id uuid NOT NULL,
    CONSTRAINT ck_sys_user_account_set_employee_code_nonblank CHECK (((employee_code IS NULL) OR (NULLIF(btrim((employee_code)::text), ''::text) IS NOT NULL)))
);

CREATE TABLE public.sys_user_role (
    user_id uuid NOT NULL,
    role_id uuid NOT NULL
);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_attachment_prefix_key UNIQUE (attachment_prefix);

ALTER TABLE ONLY public.sys_account_set_backup
    ADD CONSTRAINT sys_account_set_backup_account_set_id_backup_name_key UNIQUE (account_set_id, backup_name);

ALTER TABLE ONLY public.sys_account_set_backup
    ADD CONSTRAINT sys_account_set_backup_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_code_key UNIQUE (code);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_database_id_key UNIQUE (database_id);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_database_name_key UNIQUE (database_name);

ALTER TABLE ONLY public.sys_account_set_db_credential
    ADD CONSTRAINT sys_account_set_db_credential_database_id_key UNIQUE (database_id);

ALTER TABLE ONLY public.sys_account_set_db_credential
    ADD CONSTRAINT sys_account_set_db_credential_pkey PRIMARY KEY (account_set_id);

ALTER TABLE ONLY public.sys_account_set_db_credential
    ADD CONSTRAINT sys_account_set_db_credential_runtime_username_key UNIQUE (runtime_username);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_id_database_id_key UNIQUE (id, database_id);

ALTER TABLE ONLY public.sys_account_set_job
    ADD CONSTRAINT sys_account_set_job_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_account_set_job
    ADD CONSTRAINT sys_account_set_job_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_account_set
    ADD CONSTRAINT sys_account_set_redis_key_prefix_key UNIQUE (redis_key_prefix);

ALTER TABLE ONLY public.sys_notification_outbox
    ADD CONSTRAINT sys_notification_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_password_reset_request
    ADD CONSTRAINT sys_password_reset_request_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_permission_catalog
    ADD CONSTRAINT sys_permission_catalog_pkey PRIMARY KEY (permission_code);

ALTER TABLE ONLY public.sys_permission
    ADD CONSTRAINT sys_permission_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_platform_operation_log
    ADD CONSTRAINT sys_platform_operation_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_role
    ADD CONSTRAINT sys_role_code_key UNIQUE (code);

ALTER TABLE ONLY public.sys_role
    ADD CONSTRAINT sys_role_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_session_account_scope
    ADD CONSTRAINT sys_session_account_scope_pkey PRIMARY KEY (session_token);

ALTER TABLE ONLY public.sys_setting
    ADD CONSTRAINT sys_setting_pkey PRIMARY KEY (setting_key);

ALTER TABLE ONLY public.sys_user_account_set
    ADD CONSTRAINT sys_user_account_set_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_user
    ADD CONSTRAINT sys_user_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sys_user_role
    ADD CONSTRAINT sys_user_role_pkey PRIMARY KEY (user_id, role_id);

ALTER TABLE ONLY public.sys_user
    ADD CONSTRAINT sys_user_username_key UNIQUE (username);

ALTER TABLE ONLY public.sys_permission
    ADD CONSTRAINT uq_sys_permission_role_code UNIQUE (role_id, permission_code);

ALTER TABLE ONLY public.sys_session_account_scope
    ADD CONSTRAINT uq_sys_session_account_scope_token UNIQUE (scope_token);

ALTER TABLE ONLY public.sys_user_account_set
    ADD CONSTRAINT uq_sys_user_account_set UNIQUE (user_id, account_set_id);

CREATE INDEX idx_sys_account_set_backup_account_created ON public.sys_account_set_backup USING btree (account_set_id, created_at DESC);

CREATE INDEX idx_sys_notification_outbox_receipt_status_time ON public.sys_notification_outbox USING btree (provider_receipt_status, provider_receipt_at DESC);

CREATE INDEX idx_sys_notification_outbox_recipient_time ON public.sys_notification_outbox USING btree (recipient_username, created_at DESC);

CREATE INDEX idx_sys_notification_outbox_retry_time ON public.sys_notification_outbox USING btree (status, last_attempt_at DESC);

CREATE INDEX idx_sys_notification_outbox_source ON public.sys_notification_outbox USING btree (source_type, source_id);

CREATE INDEX idx_sys_notification_outbox_status_time ON public.sys_notification_outbox USING btree (status, created_at DESC);

CREATE INDEX idx_sys_password_reset_request_status_time ON public.sys_password_reset_request USING btree (status, requested_at DESC);

CREATE INDEX idx_sys_password_reset_request_terminal_retention ON public.sys_password_reset_request USING btree (COALESCE(handled_at, requested_at)) WHERE (status IN ('DONE', 'REJECTED', 'EXPIRED'));

CREATE INDEX idx_sys_password_reset_request_username ON public.sys_password_reset_request USING btree (username, requested_at DESC);

CREATE INDEX idx_sys_permission_catalog_module_sort ON public.sys_permission_catalog USING btree (module_name, sort_no);

CREATE INDEX idx_sys_session_account_scope_account_set ON public.sys_session_account_scope USING btree (account_set_id);

CREATE INDEX idx_sys_session_account_scope_user ON public.sys_session_account_scope USING btree (user_id);

CREATE INDEX idx_sys_user_account_set_account_enabled ON public.sys_user_account_set USING btree (account_set_id, enabled);

CREATE INDEX idx_sys_user_account_set_user_enabled ON public.sys_user_account_set USING btree (user_id, enabled);

CREATE INDEX idx_sys_user_active_session_token ON public.sys_user USING btree (active_session_token);

CREATE INDEX idx_sys_user_locked_until ON public.sys_user USING btree (locked_until);

CREATE INDEX sys_platform_operation_log_account_set_code_operated_at_idx ON public.sys_platform_operation_log USING btree (account_set_code, operated_at DESC);

CREATE INDEX sys_platform_operation_log_actor_type_actor_username_operat_idx ON public.sys_platform_operation_log USING btree (actor_type, actor_username, operated_at DESC);

CREATE INDEX sys_platform_operation_log_operated_at_idx ON public.sys_platform_operation_log USING btree (operated_at DESC);

CREATE INDEX sys_platform_operation_log_target_type_target_id_operated_a_idx ON public.sys_platform_operation_log USING btree (target_type, target_id, operated_at DESC);

CREATE INDEX sys_platform_operation_log_target_type_target_no_operated_a_idx ON public.sys_platform_operation_log USING btree (target_type, target_no, operated_at DESC);

CREATE UNIQUE INDEX uq_active_job ON public.sys_account_set_job USING btree (account_set_id) WHERE (status IN ('PENDING', 'RUNNING', 'RETRYING'));

CREATE UNIQUE INDEX uq_sys_password_reset_request_pending_user ON public.sys_password_reset_request USING btree (requested_user_id) WHERE ((status)::text = 'PENDING'::text);

CREATE UNIQUE INDEX uq_sys_user_account_set_default ON public.sys_user_account_set USING btree (user_id) WHERE ((is_default = true) AND (enabled = true));

CREATE UNIQUE INDEX uq_sys_user_account_set_employee ON public.sys_user_account_set USING btree (account_set_id, employee_code) WHERE (employee_code IS NOT NULL);

CREATE TRIGGER immutable_database_identity BEFORE DELETE OR UPDATE ON public.sys_account_set FOR EACH ROW EXECUTE FUNCTION public.protect_database_identity();

CREATE TRIGGER trg_sys_user_secure_password BEFORE INSERT OR UPDATE OF password_hash ON public.sys_user FOR EACH ROW EXECUTE FUNCTION public.jdy_require_secure_user_password();

ALTER TABLE ONLY public.sys_session_account_scope
    ADD CONSTRAINT fk_sys_session_account_scope_account_set FOREIGN KEY (account_set_id) REFERENCES public.sys_account_set(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sys_session_account_scope
    ADD CONSTRAINT fk_sys_session_account_scope_user FOREIGN KEY (user_id) REFERENCES public.sys_user(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sys_account_set_backup
    ADD CONSTRAINT sys_account_set_backup_account_set_id_fkey FOREIGN KEY (account_set_id) REFERENCES public.sys_account_set(id);

ALTER TABLE ONLY public.sys_account_set_backup
    ADD CONSTRAINT sys_account_set_backup_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.sys_user(id);

ALTER TABLE ONLY public.sys_account_set_backup
    ADD CONSTRAINT sys_account_set_backup_restored_by_fkey FOREIGN KEY (restored_by) REFERENCES public.sys_user(id);

ALTER TABLE ONLY public.sys_account_set_db_credential
    ADD CONSTRAINT sys_account_set_db_credential_account_set_id_database_id_fkey FOREIGN KEY (account_set_id, database_id) REFERENCES public.sys_account_set(id, database_id);

ALTER TABLE ONLY public.sys_account_set_db_credential
    ADD CONSTRAINT sys_account_set_db_credential_account_set_id_fkey FOREIGN KEY (account_set_id) REFERENCES public.sys_account_set(id);

ALTER TABLE ONLY public.sys_account_set_job
    ADD CONSTRAINT sys_account_set_job_account_set_id_fkey FOREIGN KEY (account_set_id) REFERENCES public.sys_account_set(id);

ALTER TABLE ONLY public.sys_notification_outbox
    ADD CONSTRAINT sys_notification_outbox_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.sys_user(id);

ALTER TABLE ONLY public.sys_password_reset_request
    ADD CONSTRAINT sys_password_reset_request_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES public.sys_user(id);

ALTER TABLE ONLY public.sys_password_reset_request
    ADD CONSTRAINT sys_password_reset_request_requested_user_id_fkey FOREIGN KEY (requested_user_id) REFERENCES public.sys_user(id);

ALTER TABLE ONLY public.sys_permission
    ADD CONSTRAINT sys_permission_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.sys_role(id);

ALTER TABLE ONLY public.sys_setting
    ADD CONSTRAINT sys_setting_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.sys_user(id);

ALTER TABLE ONLY public.sys_user_account_set
    ADD CONSTRAINT sys_user_account_set_account_set_id_fkey FOREIGN KEY (account_set_id) REFERENCES public.sys_account_set(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sys_user_account_set
    ADD CONSTRAINT sys_user_account_set_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.sys_role(id);

ALTER TABLE ONLY public.sys_user_account_set
    ADD CONSTRAINT sys_user_account_set_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.sys_user(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sys_user
    ADD CONSTRAINT sys_user_default_account_set_id_fkey FOREIGN KEY (default_account_set_id) REFERENCES public.sys_account_set(id);

ALTER TABLE ONLY public.sys_user_role
    ADD CONSTRAINT sys_user_role_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.sys_role(id);

ALTER TABLE ONLY public.sys_user_role
    ADD CONSTRAINT sys_user_role_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.sys_user(id);

-- Initial data
INSERT INTO public.sys_role (id, code, name, enabled) VALUES ('9462416e-9750-4577-8577-224dc7cb7435', 'ADMIN', '系统管理员', true);
INSERT INTO public.sys_role (id, code, name, enabled) VALUES ('459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'WAREHOUSE', '仓库员', true);
INSERT INTO public.sys_role (id, code, name, enabled) VALUES ('ece55540-eccf-4870-a069-e8e8942a07ff', 'FINANCE', '财务员', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('aa41a83e-2b1b-4642-91bb-f3b59f168d10', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.order.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('634fdc2b-aa49-45b3-875e-8c96d2df3483', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.out.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('a8ed29cf-acc4-47b0-ac80-51092fd25beb', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.order.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('bcc31107-9044-47a6-9235-caba6c707614', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.in.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('6c86a9a7-3853-48db-9ce3-75b9c85bed4f', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock.view', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('6abd4b01-0574-427c-91c2-c20f619fb5e3', '9462416e-9750-4577-8577-224dc7cb7435', 'production.task.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('72396280-6868-4de9-851e-98be2575be97', '9462416e-9750-4577-8577-224dc7cb7435', 'production.document.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('a5e35bae-88c3-4181-8f80-03dd13563e30', '9462416e-9750-4577-8577-224dc7cb7435', 'master.data.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('825a6366-d789-419a-912a-a8e6bae65e3b', '9462416e-9750-4577-8577-224dc7cb7435', 'system.audit_log.view', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f885cc18-bd99-4c64-910e-ae25679f0d6b', '9462416e-9750-4577-8577-224dc7cb7435', 'system.print_template.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('d8fa8bb2-75e1-4ab5-929a-694e9237b1e5', '9462416e-9750-4577-8577-224dc7cb7435', 'system.role_permission.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('662e9b5b-ddc8-4eed-99be-41109a204afd', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock.view', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('21f63028-f508-4cfa-83f8-3451719e7c42', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'sales.out.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('023d240b-356b-42e0-9603-38001436a197', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'purchase.in.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f4d94cca-4936-4f99-9a43-0f98244a608c', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'production.document.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('be524666-74a0-428c-b28c-c2c4a2286778', 'ece55540-eccf-4870-a069-e8e8942a07ff', 'system.audit_log.view', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('38570507-486f-41d0-bb55-85bb97d758ad', '9462416e-9750-4577-8577-224dc7cb7435', 'system.security.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('4a87a228-3062-4902-88ef-9eef26128d6e', '9462416e-9750-4577-8577-224dc7cb7435', 'system.notification_provider.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('dc400866-8b39-41ba-a623-2b9347712c78', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_in.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('c8ce7c92-4b0c-492c-866e-a10bbd5d320c', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_in.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('635d7479-fa0e-42b4-a818-ed703fced0ec', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_out.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('09d524c9-8bc6-4504-b8f6-1976b3c8b057', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_out.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('875ab1fb-507b-4c6d-8fbb-b5d9b67df4f9', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_transfer.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('02c438c6-a60e-4cb7-90a4-7054a5d863ae', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_transfer.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('a0729d84-47c8-4477-a0a1-83079ed5975f', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7323f122-d73d-418a-be51-6d0b5463313e', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('9fcbc404-8bdf-4e5d-b4aa-cb945e0db838', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_gain.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('b838d6fc-9fea-4360-b949-bbc708ef91e4', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_gain.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('90415cea-f117-45f0-bc8a-cf3ff840d7a7', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_loss.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('5c82b57e-93af-45d9-b5ab-f68f36ddaa19', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_loss.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('02991adc-74d5-47e5-ae6c-21ab6ff7d3fa', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_alert.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('73974ecf-1282-4666-8704-9026db5be293', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_alert.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7f39800b-f5a3-40b9-bd48-41a73c2e226b', '9462416e-9750-4577-8577-224dc7cb7435', 'document.lock.override', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('4cdcb452-c865-4176-885f-8160fe8e845d', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.return.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('3a90e78b-aedb-4a11-a0fb-0892077a39f6', '9462416e-9750-4577-8577-224dc7cb7435', 'system.account_set.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('9e6b8ac1-ff10-4127-8272-85746b64f5f3', '9462416e-9750-4577-8577-224dc7cb7435', 'system.numbering_rule.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('d5a2b76d-0395-44be-9ece-569f92fc0084', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.opening_stock.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('e1c81a13-e188-4ad4-bc80-8c3ecc8e5ed5', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.opening_stock.manage', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('73f3b44f-3897-4b6c-8e83-049dfe6f267b', '9462416e-9750-4577-8577-224dc7cb7435', 'finance.cash_transfer.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('bc029ffc-f0a1-4665-a457-9ad3c5471b38', 'ece55540-eccf-4870-a069-e8e8942a07ff', 'finance.cash_transfer.audit', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('93c90cc5-ebaa-4c7c-a58b-915aee7cb18c', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.order.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('25f1dba3-dc72-4391-be2e-9a269c8bddf2', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.order.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('03d7bff5-f8b1-4e46-b547-99b57bed2c99', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.order.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('9d3f7446-04a3-47e0-8f82-acc95478be7a', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.order.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('ec9d94a7-5345-41f0-8a7e-bd7bbfd518a7', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'sales.out.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('c28b08f7-234e-4b3f-af48-32ce00deba7f', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.out.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('02f19e85-2251-4c0f-afea-7ebe2143fc14', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'sales.out.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f99cff86-28d6-43e8-8cce-7a2d6f38f198', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.out.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('811dbf22-b294-413f-8fee-87a1c06efd84', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'sales.out.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('35f130d3-43e0-4560-aaab-1bd9439bc042', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.out.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('116787c7-0561-426a-a4a7-e11a50be052a', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'sales.out.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('ca8d36a8-96dc-4a5a-8649-d371f506ca75', '9462416e-9750-4577-8577-224dc7cb7435', 'sales.out.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7f2b6e81-99c8-4391-bb05-e8514ba184bf', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.order.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('61164204-b50d-42e6-bc5a-cff667ed3018', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.order.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('dc27cd70-7a9e-4fc8-9d7f-4fcca57fd369', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.order.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('6f469591-c9a8-430f-b075-e65c378c27aa', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.order.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('0b7f0311-c516-4b14-afb2-ff84381544f9', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'purchase.in.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('148b8713-9889-472f-b475-82ca58d53bc7', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.in.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('a4fa9a10-1628-4687-a102-aa940d4062e8', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'purchase.in.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f73ef3be-541e-4a90-a35a-03670631d162', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.in.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('ce395783-cb02-42c1-9a49-618d19bdb356', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'purchase.in.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('0f633ad7-b217-4974-8f39-352dd565e3c4', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.in.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('406160ee-8b80-4a36-aeff-cac7d4982868', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'purchase.in.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('d9d5bfb1-d9ca-4c1e-9a1d-276ab392465f', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.in.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('2053659e-15ec-45eb-8fe5-7836e33a36e3', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.return.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f6f3fac8-9cd0-48c0-b530-c274ec5fe176', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.return.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('ac788862-8686-4b93-aa83-805865b5593e', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.return.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('df1ea0c3-49c5-412f-94dc-f16f1e7abe8d', '9462416e-9750-4577-8577-224dc7cb7435', 'purchase.return.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('42f2494e-d459-4963-914b-087b1432cd65', '9462416e-9750-4577-8577-224dc7cb7435', 'production.task.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('08aef16c-7308-4d29-81ca-fb37532143a9', '9462416e-9750-4577-8577-224dc7cb7435', 'production.task.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f8a41fe3-72b2-4e30-82c4-7f73588a9cf9', '9462416e-9750-4577-8577-224dc7cb7435', 'production.task.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('48494ce3-3035-4c4b-b9e0-c4e4e5fa2252', '9462416e-9750-4577-8577-224dc7cb7435', 'production.task.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('efe33002-d6e0-4bb4-9f91-5ac2c447faaf', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'production.document.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('c9f7f2c4-df7d-4fd4-b78c-c398481bf7bc', '9462416e-9750-4577-8577-224dc7cb7435', 'production.document.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('d0587615-4ac1-4594-aee0-54e64a3f16fd', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'production.document.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('a527d72e-b42b-4a8f-afad-41a6de65801e', '9462416e-9750-4577-8577-224dc7cb7435', 'production.document.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('17698327-3c34-4220-9953-bb4ce4255839', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'production.document.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('12136ff7-486a-4a51-aa13-b9333f950d48', '9462416e-9750-4577-8577-224dc7cb7435', 'production.document.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('6dca968c-136f-4803-a5f1-f22b575a4622', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'production.document.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('493814ca-1d9d-4006-94d3-32c342f3325e', '9462416e-9750-4577-8577-224dc7cb7435', 'production.document.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('badda324-f2d5-4ca0-843c-c7d71ad93205', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_in.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('8e19593f-c467-4142-84f5-bdaec718ca1d', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_in.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('8bd2557d-1546-4c7d-bf81-0aaff471c132', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_in.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7fa79332-8cdf-4fce-bca5-3d88b34638cd', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_in.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('25b37812-d5a6-42e4-a1d2-94b458e74ec4', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_in.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('608c638c-b783-4fb7-abc3-444db1e90eb0', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_in.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('802e7733-5292-4ac5-b932-ca56c806d7bc', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_in.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7331eecb-605f-44d9-b4b4-fae0ae1b7b81', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_in.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('760b24a0-b081-4670-a760-4a2cb35463e9', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_out.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('2cab913c-1112-403e-99a6-bee34546b36c', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_out.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('6f3bc3a1-2807-40ec-8a58-ed798627bb23', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_out.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('1dc434c0-38c0-4787-9faa-bb79dab6be4b', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_out.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('ab6b6f74-538c-4816-a632-fa66b59559a4', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_out.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('8f71038f-abf1-4e7b-a012-ee4625ae98de', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_out.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('61d8b1a9-f313-4364-b0e6-ece5c5004b92', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.other_stock_out.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('dedea7bc-a916-4092-ac28-9b9950554db9', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.other_stock_out.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('b4f323e2-b313-4034-b541-4e51417f71ef', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_transfer.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('3806c925-af10-4dc1-8479-e0622f9b1181', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_transfer.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('86bc58ae-83fc-441b-b295-f361fbb8d33d', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_transfer.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('88a94b1f-94ba-4754-8216-9b5c75ee90fc', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_transfer.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('56015c71-b3f0-433b-b362-694164d30596', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_transfer.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('5ed0c1c2-867a-4544-a2f1-e65e7cc17965', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_transfer.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7be57efb-9632-4b8d-9ee2-e4092db9540b', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_transfer.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('9165ad3c-ed46-45d8-b720-6ae2fa7556a0', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_transfer.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('bd677a77-231c-4b50-8ac6-4ed23bc425f6', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('26cb7aab-30d8-496d-8ccb-c8f994e7e3f8', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('93cfd145-af8d-43fb-a809-54c9e296590d', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('6c261017-b2f2-4234-9424-aa27646e93dc', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('825b4d2f-155f-4848-b3c7-7bc40ae8599f', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('851094d1-86f4-49ef-ab15-3921c740013a', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('c09729a1-840b-43a2-aaeb-f50cdd415f46', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('f7ade157-59a8-4b0e-ae79-e3d6ea433adb', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('70a66ff1-be3b-45c8-9b23-8b4a9bf3dc8f', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_gain.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('dfaad05c-2705-4603-a3b2-989649f2a8c9', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_gain.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('5ca2d542-fd9b-4d99-8a90-8b12e9a54772', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_gain.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('b4cc05fb-8d73-41dd-aa1d-54503a54cd6b', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_gain.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('8cab2af0-05af-49c0-9269-0da0491d4b6e', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_gain.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('7d2daab1-30f3-4279-aee4-967cec2f29be', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_gain.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('c45c5532-a434-4975-8060-13a4ae0478b9', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_gain.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('ed45b3b7-77db-459c-9d7c-b4106c14a4c2', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_gain.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('60a2f0a9-26b8-4266-822b-7bd21e536280', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_loss.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('0e08cf28-4843-44ae-a131-7c54606da961', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_loss.read', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('53b40c98-f47d-4afa-aa22-dba7f4e33cb3', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_loss.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('1992f92d-f94d-4525-84e4-2e19de1034ef', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_loss.create', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('5e50eff7-26db-480d-8400-9a17f78d0921', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_loss.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('d6d421e7-f984-472f-8416-b2470e467845', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_loss.reverse', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('9ca6f326-b7f2-42e9-9f1c-5401b4ac9620', '459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4', 'inventory.stock_count_loss.delete', true);
INSERT INTO public.sys_permission (id, role_id, permission_code, enabled) VALUES ('3a5b6684-b881-408d-adbc-8d8a1c5adc40', '9462416e-9750-4577-8577-224dc7cb7435', 'inventory.stock_count_loss.delete', true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.order.audit', '销售管理', '销售订单审核', 10, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.out.audit', '销售管理', '销售出库审核', 20, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.order.audit', '采购管理', '采购订单审核', 30, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.in.audit', '采购管理', '采购入库审核', 40, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock.view', '库存管理', '库存查询', 50, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.task.audit', '生产管理', '生产任务审核', 80, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.document.audit', '生产管理', '生产领料/入库审核', 90, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('master.data.manage', '基础资料', '基础资料维护', 100, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.audit_log.view', '系统设置', '操作日志查看', 110, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.print_template.manage', '系统设置', '打印模板维护', 120, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.role_permission.manage', '系统设置', '角色权限维护', 130, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.security.manage', '系统设置', '安全设置维护', 140, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.notification_provider.manage', '系统设置', '通知供应商维护', 145, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_in.audit', '库存管理', '其他入库审核', 55, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_out.audit', '库存管理', '其他出库审核', 56, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_transfer.audit', '库存管理', '调拨单审核', 57, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count.audit', '库存管理', '盘点单审核', 58, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_gain.audit', '库存管理', '盘盈单审核', 59, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_loss.audit', '库存管理', '盘亏单审核', 60, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_alert.manage', '库存管理', '库存预警设置', 61, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('document.lock.override', '系统设置', '单据编辑锁强制解锁', 135, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.return.audit', '采购管理', '采购退货审核', 45, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.account_set.manage', '系统设置', '账套管理', 12, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('system.numbering_rule.manage', '系统设置', '单据编号规则', 18, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.opening_stock.manage', '库存管理', '库存期初数维护', 52, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('finance.cash_transfer.audit', '应收应付', '资金转账审核', 63, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.order.read', '销售管理', '销售报价/订单读取', 10, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.order.create', '销售管理', '销售报价/订单录单（新增/编辑草稿）', 10, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.order.reverse', '销售管理', '销售报价/订单反审核/红冲', 10, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.order.delete', '销售管理', '销售报价/订单删除/作废', 10, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.out.read', '销售管理', '发货通知/销售出库/退货读取', 20, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.out.create', '销售管理', '发货通知/销售出库/退货录单（新增/编辑草稿）', 20, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.out.reverse', '销售管理', '发货通知/销售出库/退货反审核/红冲', 20, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('sales.out.delete', '销售管理', '发货通知/销售出库/退货删除/作废', 20, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.order.read', '采购管理', '采购申请/计划/订单读取', 30, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.order.create', '采购管理', '采购申请/计划/订单录单（新增/编辑草稿）', 30, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.order.reverse', '采购管理', '采购申请/计划/订单反审核/红冲', 30, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.order.delete', '采购管理', '采购申请/计划/订单删除/作废', 30, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.in.read', '采购管理', '采购入库读取', 40, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.in.create', '采购管理', '采购入库录单（新增/编辑草稿）', 40, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.in.reverse', '采购管理', '采购入库反审核/红冲', 40, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.in.delete', '采购管理', '采购入库删除/作废', 40, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.return.read', '采购管理', '采购退货读取', 45, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.return.create', '采购管理', '采购退货录单（新增/编辑草稿）', 45, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.return.reverse', '采购管理', '采购退货反审核/红冲', 45, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('purchase.return.delete', '采购管理', '采购退货删除/作废', 45, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.task.read', '生产管理', '生产计划/任务读取', 80, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.task.create', '生产管理', '生产计划/任务录单（新增/编辑草稿）', 80, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.task.reverse', '生产管理', '生产计划/任务反审核/红冲', 80, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.task.delete', '生产管理', '生产计划/任务删除/作废', 80, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.document.read', '生产管理', '生产业务单据读取', 90, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.document.create', '生产管理', '生产业务单据录单（新增/编辑草稿）', 90, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.document.reverse', '生产管理', '生产业务单据反审核/红冲', 90, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('production.document.delete', '生产管理', '生产业务单据删除/作废', 90, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_in.read', '库存管理', '其他入库读取', 150, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_in.create', '库存管理', '其他入库录单（新增/编辑草稿）', 150, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_in.reverse', '库存管理', '其他入库反审核/红冲', 150, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_in.delete', '库存管理', '其他入库删除/作废', 150, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_out.read', '库存管理', '其他出库读取', 160, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_out.create', '库存管理', '其他出库录单（新增/编辑草稿）', 160, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_out.reverse', '库存管理', '其他出库反审核/红冲', 160, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.other_stock_out.delete', '库存管理', '其他出库删除/作废', 160, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_transfer.read', '库存管理', '调拨读取', 170, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_transfer.create', '库存管理', '调拨录单（新增/编辑草稿）', 170, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_transfer.reverse', '库存管理', '调拨反审核/红冲', 170, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_transfer.delete', '库存管理', '调拨删除/作废', 170, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count.read', '库存管理', '盘点读取', 180, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count.create', '库存管理', '盘点录单（新增/编辑草稿）', 180, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count.reverse', '库存管理', '盘点反审核/红冲', 180, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count.delete', '库存管理', '盘点删除/作废', 180, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_gain.read', '库存管理', '盘盈读取', 190, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_gain.create', '库存管理', '盘盈录单（新增/编辑草稿）', 190, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_gain.reverse', '库存管理', '盘盈反审核/红冲', 190, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_gain.delete', '库存管理', '盘盈删除/作废', 190, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_loss.read', '库存管理', '盘亏读取', 200, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_loss.create', '库存管理', '盘亏录单（新增/编辑草稿）', 200, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_loss.reverse', '库存管理', '盘亏反审核/红冲', 200, true);
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled) VALUES ('inventory.stock_count_loss.delete', '库存管理', '盘亏删除/作废', 200, true);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.repeated_login_policy', 'SINGLE_ACTIVE', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.session_timeout_minutes', '30', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.password_min_length', '8', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.password_require_uppercase', 'true', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.password_require_lowercase', 'true', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.password_require_digit', 'true', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('security.password_require_symbol', 'true', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('notification.provider.code', 'LOCAL', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('notification.provider.sender_name', '本地通知', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('notification.provider.endpoint_url', '', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('notification.provider.webhook_secret', '', now(), NULL, 0);
INSERT INTO public.sys_setting (setting_key, setting_value, updated_at, updated_by, version) VALUES ('notification.provider.dry_run', 'true', now(), NULL, 0);
SELECT pg_catalog.setval('public.md_customer_system_no_seq', 200000003, true);
SELECT pg_catalog.setval('public.md_employee_system_no_seq', 600000001, false);
SELECT pg_catalog.setval('public.md_financial_account_system_no_seq', 700000001, false);
SELECT pg_catalog.setval('public.md_product_system_no_seq', 100000003, true);
SELECT pg_catalog.setval('public.md_production_department_system_no_seq', 500000013, true);
SELECT pg_catalog.setval('public.md_supplier_system_no_seq', 300000002, true);
SELECT pg_catalog.setval('public.md_warehouse_system_no_seq', 400000018, true);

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
