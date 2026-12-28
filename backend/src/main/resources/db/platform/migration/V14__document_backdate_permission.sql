INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled)
VALUES ('document.date.backdate','单据权限','允许选择本日之前单据日期',910,true)
ON CONFLICT DO NOTHING;

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(id::text || 'document.date.backdate')::uuid,id,'document.date.backdate',true
FROM sys_role WHERE builtin_kind='ADMIN' AND code='ADMIN'
ON CONFLICT DO NOTHING;
