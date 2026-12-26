INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('system.businessParams.read','系统设置','查看账套业务参数',217,true),
 ('system.businessParams.manage','系统设置','维护账套业务参数',218,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code='ADMIN' AND p.permission_code IN ('system.businessParams.read','system.businessParams.manage');
