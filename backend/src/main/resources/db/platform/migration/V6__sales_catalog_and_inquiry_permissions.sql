INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('sales.catalog.read','销售管理','查看产品目录',211,true),
 ('sales.catalog.manage','销售管理','维护产品目录及反哺号码',212,true),
 ('sales.catalogPrice.read','销售管理','查看标准目录价',213,true),
 ('sales.catalogPrice.manage','销售管理','维护标准目录价',214,true),
 ('sales.inquiry.use','销售管理','询价处理',215,true),
 ('sales.prospect.manage','销售管理','管理潜在客户',216,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code='ADMIN' AND p.permission_code IN
 ('sales.catalog.read','sales.catalog.manage','sales.catalogPrice.read',
  'sales.catalogPrice.manage','sales.inquiry.use','sales.prospect.manage');
