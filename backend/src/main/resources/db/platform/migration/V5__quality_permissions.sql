INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('quality.drawing.view','质量管理','查看图纸',201,true),
 ('quality.drawing.manage','质量管理','维护图纸',202,true),
 ('quality.spec.manage','质量管理','维护检验规程',203,true),
 ('quality.inspection.view','质量管理','查看检验单',204,true),
 ('quality.inspection.record','质量管理','记录检验',205,true);

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.code='ADMIN' AND p.module_name='质量管理';
