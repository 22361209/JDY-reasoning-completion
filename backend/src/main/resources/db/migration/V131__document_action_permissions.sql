-- A220: expand only effective legacy grants, once through Flyway.
-- No role-name seed, tenant traversal, or runtime legacy-audit fallback.
SET LOCAL lock_timeout = '10s';
SET LOCAL search_path = pg_catalog;
LOCK TABLE ONLY public.sys_role, public.sys_permission, public.sys_permission_catalog IN SHARE ROW EXCLUSIVE MODE;

WITH groups(prefix, module_name, document_name, sort_no) AS (
    VALUES
        ('sales.order', '销售管理', '销售报价/订单', 10),
        ('sales.out', '销售管理', '发货通知/销售出库/退货', 20),
        ('purchase.order', '采购管理', '采购申请/计划/订单', 30),
        ('purchase.in', '采购管理', '采购入库', 40),
        ('purchase.return', '采购管理', '采购退货', 45),
        ('production.task', '生产管理', '生产计划/任务', 80),
        ('production.document', '生产管理', '生产业务单据', 90),
        ('inventory.other_stock_in', '库存管理', '其他入库', 150),
        ('inventory.other_stock_out', '库存管理', '其他出库', 160),
        ('inventory.stock_transfer', '库存管理', '调拨', 170),
        ('inventory.stock_count', '库存管理', '盘点', 180),
        ('inventory.stock_count_gain', '库存管理', '盘盈', 190),
        ('inventory.stock_count_loss', '库存管理', '盘亏', 200)
), actions(suffix, label) AS (
    VALUES ('read', '读取'), ('create', '录单（新增/编辑草稿）'), ('reverse', '反审核/红冲'), ('delete', '删除/作废')
)
INSERT INTO public.sys_permission_catalog (permission_code, module_name, permission_name, sort_no, enabled)
SELECT g.prefix || '.' || a.suffix, g.module_name, g.document_name || a.label, g.sort_no, TRUE
FROM groups g CROSS JOIN actions a
ON CONFLICT (permission_code) DO NOTHING;

WITH groups(prefix) AS (
    VALUES ('sales.order'), ('sales.out'), ('purchase.order'), ('purchase.in'), ('purchase.return'),
           ('production.task'), ('production.document'), ('inventory.other_stock_in'),
           ('inventory.other_stock_out'), ('inventory.stock_transfer'), ('inventory.stock_count'),
           ('inventory.stock_count_gain'), ('inventory.stock_count_loss')
), actions(suffix) AS (
    VALUES ('read'), ('create'), ('reverse'), ('delete')
)
INSERT INTO public.sys_permission (role_id, permission_code, enabled)
SELECT r.id, new_catalog.permission_code, TRUE
FROM groups g
JOIN public.sys_permission_catalog old_catalog
  ON old_catalog.permission_code = g.prefix || '.audit' AND old_catalog.enabled = TRUE
JOIN public.sys_permission old_permission
  ON old_permission.permission_code = old_catalog.permission_code AND old_permission.enabled = TRUE
JOIN public.sys_role r ON r.id = old_permission.role_id AND r.enabled = TRUE
CROSS JOIN actions a
JOIN public.sys_permission_catalog new_catalog
  ON new_catalog.permission_code = g.prefix || '.' || a.suffix AND new_catalog.enabled = TRUE
ON CONFLICT (role_id, permission_code) DO NOTHING;
