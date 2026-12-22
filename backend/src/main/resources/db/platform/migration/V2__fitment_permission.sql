INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('master.fitment.read','基础资料','查看车型与 OE 适配',101,true),
 ('master.fitment.manage','基础资料','维护车型与 OE 适配与车型字典',102,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code='ADMIN' AND p.permission_code IN ('master.fitment.read','master.fitment.manage')
ON CONFLICT (role_id,permission_code) DO UPDATE SET enabled=true;
