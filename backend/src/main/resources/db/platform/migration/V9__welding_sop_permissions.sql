INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('production.welding_sop.view','生产管理','查看现行焊接图解 SOP',222,true),
 ('production.welding_sop.manage','生产管理','编制焊接图解 SOP',223,true),
 ('production.welding_sop.publish','生产管理','发布焊接图解 SOP',224,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code IN ('ADMIN','PRODUCTION_MANAGER') AND p.permission_code IN
 ('production.welding_sop.view','production.welding_sop.manage','production.welding_sop.publish');
