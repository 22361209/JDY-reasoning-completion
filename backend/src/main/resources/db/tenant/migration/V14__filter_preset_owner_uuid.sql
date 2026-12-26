ALTER TABLE sys_list_filter_preset ADD COLUMN owner_user_id uuid;
UPDATE sys_list_filter_preset SET owner_user_id=created_by WHERE user_name IS NOT NULL AND created_by IS NOT NULL;
DROP INDEX uq_sys_list_filter_preset_default_scope;
DROP INDEX uq_sys_list_filter_preset_scope_name;
-- Unattributed legacy private rows retain their original snapshot but never share a public key.
CREATE UNIQUE INDEX preset_owner_default ON sys_list_filter_preset
    (list_key,role_code,owner_user_id) NULLS NOT DISTINCT
    WHERE is_default AND (user_name IS NULL OR owner_user_id IS NOT NULL);
CREATE UNIQUE INDEX preset_owner_name ON sys_list_filter_preset
    (list_key,name,role_code,owner_user_id) NULLS NOT DISTINCT
    WHERE user_name IS NULL OR owner_user_id IS NOT NULL;
CREATE INDEX preset_owner_list ON sys_list_filter_preset(owner_user_id,list_key);
