INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('master.customerMaterialPrice.read','基础资料','查看客户物料与价格',103,true),
 ('master.customerMaterialPrice.manage','基础资料','维护客户物料与价格',104,true),
 ('master.supplierMaterialPrice.read','基础资料','查看供应商物料与价格',105,true),
 ('master.supplierMaterialPrice.manage','基础资料','维护供应商物料与价格',106,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code='ADMIN' AND p.permission_code IN ('master.customerMaterialPrice.read','master.customerMaterialPrice.manage','master.supplierMaterialPrice.read','master.supplierMaterialPrice.manage')
ON CONFLICT (role_id,permission_code) DO UPDATE SET enabled=true;
