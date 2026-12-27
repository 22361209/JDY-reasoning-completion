INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('sales.export_doc.view','销售管理','查看外贸单证',228,true),
 ('sales.export_doc.manage','销售管理','维护与锁定外贸单证',229,true),
 ('sales.export_doc.export','销售管理','导出外贸单证',230,true)
ON CONFLICT DO NOTHING;

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.builtin_kind='ADMIN' AND r.code='ADMIN'
 AND p.permission_code IN ('sales.export_doc.view','sales.export_doc.manage','sales.export_doc.export')
ON CONFLICT DO NOTHING;
