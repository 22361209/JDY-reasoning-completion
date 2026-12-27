INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('master.product.read','基础资料','查看物料资料',101,true),
 ('master.product.write','基础资料','新增/修改物料资料',102,true),
 ('master.product.audit','基础资料','审核/反审物料资料',103,true),
 ('master.product.delete','基础资料','删除物料资料',104,true)
ON CONFLICT DO NOTHING;

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE p.permission_code IN ('master.product.read','master.product.write','master.product.audit','master.product.delete')
  AND ((r.builtin_kind='ADMIN' AND r.code='ADMIN')
       OR (r.builtin_kind IS DISTINCT FROM 'MEMBER' AND EXISTS (
           SELECT FROM sys_permission old
           WHERE old.role_id=r.id AND old.permission_code='master.data.manage' AND old.enabled)))
ON CONFLICT DO NOTHING;
