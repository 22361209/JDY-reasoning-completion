INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('sales.kit.view','销售管理','查看控制臂套装',225,true),
 ('sales.kit.manage','销售管理','维护套装与比价拆供',226,true),
 ('sales.kit.pack','销售管理','审核套装现配出库',227,true)
ON CONFLICT DO NOTHING;

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.builtin_kind='ADMIN' AND r.code='ADMIN'
 AND p.permission_code IN ('sales.kit.view','sales.kit.manage','sales.kit.pack')
ON CONFLICT DO NOTHING;
