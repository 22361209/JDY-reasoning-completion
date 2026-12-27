INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('sales.shipment_photo.view','销售管理','查看出货货照',231,true),
 ('sales.shipment_photo.capture','销售管理','现场拍摄货照',232,true),
 ('sales.shipment_photo.review','销售管理','建立、审核与放行货照任务',233,true),
 ('sales.shipment_photo.export','销售管理','导出货照确认书与压缩包',234,true)
ON CONFLICT DO NOTHING;

INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || p.permission_code)::uuid,r.id,p.permission_code,true
FROM sys_role r CROSS JOIN sys_permission_catalog p
WHERE r.builtin_kind='ADMIN' AND r.code='ADMIN'
 AND p.permission_code IN ('sales.shipment_photo.view','sales.shipment_photo.capture',
                           'sales.shipment_photo.review','sales.shipment_photo.export')
ON CONFLICT DO NOTHING;
