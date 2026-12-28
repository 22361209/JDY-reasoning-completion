INSERT INTO sys_permission_catalog(permission_code,module_name,permission_name,sort_no,enabled) VALUES
 ('production.routing.read','生产管理','查看工艺路线',561,true),
 ('production.routing.write','生产管理','维护工艺路线',562,true);

-- Older installations may have separate BOM grants. Never infer them from master.data.manage.
INSERT INTO sys_permission(id,role_id,permission_code,enabled)
SELECT md5(r.id::text || g.new_code)::uuid,r.id,g.new_code,true
FROM sys_role r CROSS JOIN (VALUES
 ('production.bom.read','production.routing.read'),
 ('production.bom.write','production.routing.write')
) g(old_code,new_code)
WHERE (r.builtin_kind='ADMIN' AND r.code='ADMIN')
   OR EXISTS (SELECT FROM sys_permission p WHERE p.role_id=r.id AND p.permission_code=g.old_code AND p.enabled)
ON CONFLICT DO NOTHING;
