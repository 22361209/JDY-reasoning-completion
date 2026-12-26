INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('inventory.transfer.receive','库存管理','在途调拨签收',219,true),
 ('inventory.transfer.variance.manage','库存管理','在途差异处理与核损',220,true),
 ('production.relayKanban.read','生产管理','查看跨厂齐套接力',221,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code='ADMIN' AND p.permission_code IN
 ('inventory.transfer.receive','inventory.transfer.variance.manage','production.relayKanban.read');
