CREATE TABLE sys_department (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_id uuid REFERENCES sys_department(id),
    name varchar(80) NOT NULL CHECK (btrim(name) <> ''),
    sort_order integer NOT NULL DEFAULT 0, enabled boolean NOT NULL DEFAULT true,
    version bigint NOT NULL DEFAULT 0 CHECK (version >= 0),
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX department_sibling ON sys_department(parent_id,lower(btrim(name))) NULLS NOT DISTINCT;
ALTER TABLE sys_user ADD COLUMN department_id uuid REFERENCES sys_department(id);
CREATE INDEX user_department ON sys_user(department_id);
ALTER TABLE sys_role ADD COLUMN version bigint NOT NULL DEFAULT 0 CHECK (version >= 0);
ALTER TABLE sys_role ADD COLUMN builtin_kind varchar(16) UNIQUE;
UPDATE sys_role SET builtin_kind=code WHERE id IN
    ('9462416e-9750-4577-8577-224dc7cb7435','459fef6d-869b-4bc3-8ebd-c81f7cb8f0d4','ece55540-eccf-4870-a069-e8e8942a07ff');
DO $$
DECLARE candidate text := 'MEMBER'; suffix int := 0;
BEGIN
    WHILE EXISTS(SELECT FROM sys_role WHERE code=candidate) LOOP
        suffix := suffix+1;
        candidate := 'MEMBER_' || suffix;
    END LOOP;
    INSERT INTO sys_role(id,code,name,builtin_kind) VALUES(gen_random_uuid(),candidate,'普通成员','MEMBER');
END $$;

CREATE TABLE employee_creation_pending (
    employee_id uuid PRIMARY KEY, employee_code varchar(80) NOT NULL,
    account_set_id uuid NOT NULL, database_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON public.employee_creation_pending FROM erp_platform_runtime;
GRANT SELECT,INSERT,DELETE ON employee_creation_pending TO erp_platform_runtime;

LOCK TABLE sys_user IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS(SELECT lower(username) FROM sys_user GROUP BY lower(username) HAVING count(*)>1) THEN
        RAISE EXCEPTION 'V4 登录名忽略大小写后重复，请先核对用户身份并修正重名，再重试迁移';
    END IF;
END $$;

CREATE TABLE sys_username_reservation (
    username_lower varchar(80) PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
    is_current boolean NOT NULL,
    reserved_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX username_current ON sys_username_reservation(user_id) WHERE is_current;
INSERT INTO sys_username_reservation SELECT lower(username),id,true,now() FROM sys_user;

-- Bootstrap and application writes follow the same case-insensitive reservation rule.
CREATE FUNCTION public.reserve_username() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    UPDATE public.sys_username_reservation SET is_current=false WHERE user_id=NEW.id AND is_current;
    INSERT INTO public.sys_username_reservation AS prior(username_lower,user_id,is_current)
    VALUES(lower(NEW.username),NEW.id,true)
    ON CONFLICT(username_lower) DO UPDATE SET is_current=true WHERE prior.user_id=excluded.user_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Login name reserved' USING ERRCODE='23505'; END IF;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.reserve_username() FROM PUBLIC;
CREATE TRIGGER reserve_username AFTER INSERT OR UPDATE OF username ON sys_user
FOR EACH ROW EXECUTE FUNCTION public.reserve_username();
GRANT SELECT,INSERT,UPDATE,DELETE ON sys_department TO erp_platform_runtime;
REVOKE ALL ON sys_username_reservation FROM erp_platform_runtime;
