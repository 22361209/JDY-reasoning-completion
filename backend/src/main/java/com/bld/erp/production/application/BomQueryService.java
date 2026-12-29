package com.bld.erp.production.application;
import com.bld.erp.masterdata.application.FitmentReads;

import java.math.*;
import com.bld.erp.production.application.BomQuantityPolicy.Requirement;
import com.bld.erp.system.security.CurrentPermissionService;
import java.util.*;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@TenantTransactional(readOnly = true)
public class BomQueryService {
    private final FitmentReads fitmentReads;
    private final TenantJdbc db;

    private final CurrentPermissionService permissions;

    public BomQueryService(TenantJdbc db, CurrentPermissionService permissions, FitmentReads fitmentReads) {
        this.fitmentReads = fitmentReads;
        this.db = db;
        this.permissions = permissions;
    }

    // Call only after acquiring the schema BOM shared lock.
    public void checkVersion(String id) {
        var rows = db.queryForList("select "+ACTIVE+" from prod_bom b where b.id=?::uuid", Boolean.class, uuid(id));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"BOM 不存在");
        if (!rows.getFirst()) permissions.requirePermission("master.data.manage");
    }

    private static final String ACTIVE = "b.audit_status='AUDITED' and b.enabled and b.is_current";
    private static final String EXPLICIT = """
        (l.child_bom_id is not null or l.child_bom_version_no is not null or l.child_bom_code_snapshot is not null)
        """;
    private static final String VALID_CHILD = """
        (c.id=l.child_bom_id and c.version_no=l.child_bom_version_no
         and c.audit_status='AUDITED' and c.enabled and c.is_current) is true
        """;
    private static final String CURRENT_PARENT = ACTIVE + " and (not " + EXPLICIT + " or " + VALID_CHILD + ")";
    private static final String EDGES = """
        select b.id::text as "bomId", b.code as "bomCode", b.version_no as "bomVersion",
               b.audit_status as status, b.is_current as "isCurrent", b.enabled,
               p.id::text as "productId", p.code as "productCode", p.name as "productName",
               coalesce(p.spec,'') as spec, p.unit as "parentUnit",
               m.id::text as "childProductId", m.code as "childProductCode",
               m.name as "childProductName", coalesce(m.spec,'') as "childProductSpec", m.unit, w.code as "warehouseCode",w.name as "warehouseName",
               l.line_no as "lineNo", coalesce(l.unit_qty,l.qty) as usage,
               l.material_qty, l.qty_numerator, l.qty_denominator, coalesce(l.material_qty,l.qty) as amount, l.product_qty as yield_qty,
               l.loss_rate as loss, l.fixed_loss_qty as fixed, coalesce(l.line_remark,'') as "lineRemark",
               (l.issue_strategy='ISSUE' and %s) as explicit, %s as valid_child, c.id::text as "childBomId",
               c.code as "childBomCode", c.version_no as "childBomVersion"
          from prod_bom_line l join prod_bom b on b.id=l.bom_id
          join md_product p on p.id=b.product_id join md_product m on m.id=l.material_id
          left join md_warehouse w on w.id=coalesce(l.issue_warehouse_id,m.default_warehouse_id)
          left join prod_bom c on l.issue_strategy='ISSUE' and c.product_id=m.id and
            (c.id=l.child_bom_id or (l.child_bom_id is null and l.child_bom_version_no is null
             and l.child_bom_code_snapshot is null and m.is_produce
             and c.audit_status='AUDITED' and c.enabled and c.is_current))
         where
        """.formatted(EXPLICIT, VALID_CHILD);

    static BigDecimal executionQuantity(BomQuantityPolicy.Fraction demand) {
        try {
            return demand.quantity();
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, ex.getMessage());
        }
    }

    static BomQuantityPolicy.Usage usage(Map<String, Object> row) {
        try {
            return BomQuantityPolicy.usage((BigDecimal) row.get("material_qty"), (BigDecimal) row.get("product_qty"),
                (BigDecimal) row.get("unitQty"), (BigDecimal) row.get("qty_numerator"), (BigDecimal) row.get("qty_denominator"));
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, ex.getMessage());
        }
    }

    static String text(BigDecimal n) { return BomQuantityPolicy.of(n).display().toPlainString(); }

    private String resolve(String sql, String key) {
        if (key == null || key.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请选择物料或 BOM");
        var ids = db.queryForList(sql, String.class, key.trim());
        if (ids.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"未找到物料或可用 BOM");
        return ids.getFirst();
    }

    public record Result(List<Map<String,Object>> nodes, Collection<Map<String,Object>> leafSummary,
                         Collection<Map<String,Object>> allSummary, List<Map<String,Object>> directParents) {}

    public Result query(boolean reverse, String bom, String product, String code, String scope, BigDecimal demand) {
        try {
            return expand(reverse,bom,product,code,scope,demand);
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,ex.getMessage());
        }
    }

    private Result expand(boolean reverse, String bom, String product, String code, String scope, BigDecimal demand) {
        BomIntegrity.beginReference(db);
        if (!Set.of("current","all").contains(scope) || demand.signum() <= 0 || demand.scale() > 4
            || demand.scale() < -14 || demand.precision() - demand.scale() > 14)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"检查查询范围及需求量（正数，最多四位小数）");
        if (bom == null && product == null)
            product = resolve("select id from md_product where code=?", code);
        if ("all".equals(scope)) permissions.requirePermission("master.data.manage");
        if (bom != null) checkVersion(bom);
        var walk = new Walk(reverse, reverse && scope.equals("all"));
        if (reverse) {
            String id = product == null ? resolve("select product_id from prod_bom where id=?::uuid", uuid(bom))
                : resolve("select id from md_product where id=?::uuid", uuid(product));
            walk.visit(id, null, "", BomQuantityPolicy.of(demand));
        } else {
            String id = bom == null ? resolve("select b.id from prod_bom b where product_id=?::uuid and "+ACTIVE, uuid(product))
                : resolve("select id from prod_bom where id=?::uuid", uuid(bom));
            walk.visit(resolve("select product_id from prod_bom where id=?::uuid", id), id, "", BomQuantityPolicy.of(demand));
        }
        var products = new java.util.ArrayList<>(walk.nodes);
        products.addAll(walk.leaves.values());
        products.addAll(walk.totals.values());
        for (var productRow : products) {
            if (productRow.get("totalQtyText") instanceof BomQuantityPolicy.Fraction sum)
                productRow.put("totalQtyText", sum.display().toPlainString());
        }
        fitmentReads.enrich(products);
        return new Result(walk.nodes, walk.leaves.values(), walk.totals.values(), walk.direct);
    }

    static String uuid(String id) {
        try { return UUID.fromString(id).toString(); }
        catch (IllegalArgumentException | NullPointerException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"无效的查询参数");
        }
    }

    public Map<String,Requirement> kitRequirements(String code) {
        BomIntegrity.beginReference(db);
        var product=resolve("select id from md_product where enabled and audit_status='AUDITED' and code=?",code);
        var bom=resolve("select b.id from prod_bom b where product_id=?::uuid and "+ACTIVE,product);
        var walk=new Walk(false,false);
        walk.kit=true;
        try {
            walk.visit(product,bom,"",BomQuantityPolicy.of(BigDecimal.ONE),BomQuantityPolicy.of(BigDecimal.ONE));
            return walk.requirements;
        } catch (BomQuantityPolicy.InvalidQuantity e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,e.getMessage());
        }
    }

    private final class Walk {
        boolean kit;
        final Map<String,Requirement> requirements=new LinkedHashMap<>();
        final boolean reverse, includeHistoricalParents;
        final List<Map<String,Object>> nodes = new ArrayList<>(), direct = new ArrayList<>();
        final Map<String,Map<String,Object>> leaves = new LinkedHashMap<>(), totals = new LinkedHashMap<>();
        final Set<String> path = new HashSet<>();
        final int[] count = {0};

        Walk(boolean reverse, boolean includeHistoricalParents) {
            this.reverse = reverse;
            this.includeHistoricalParents = includeHistoricalParents;
        }

        void visit(String product, String bom, String prefix, BomQuantityPolicy.Fraction demand) {
            visit(product,bom,prefix,demand,null);
        }

        void visit(String product,String bom,String prefix,BomQuantityPolicy.Fraction demand,BomQuantityPolicy.Fraction variable) {
            // In reverse the target is a material, not a parent BOM level.
            if (reverse && bom == null) path.add(product);
            else BomIntegrity.enter(product, path, count, reverse ? 1 : 0);
            String filter = reverse ? "l.material_id=?::uuid" + (includeHistoricalParents ? "" : " and "+CURRENT_PARENT)
                + (bom == null ? "" : " and c.id=?::uuid") : "l.bom_id=?::uuid";
            Object[] args = reverse && bom != null ? new Object[]{product,bom} : new Object[]{reverse ? product : bom};
            if (kit) filter+=" and l.issue_strategy='ISSUE'";
            var edges=db.queryForList(EDGES + filter + " order by b.code,b.version_no,b.id,l.line_no limit 501",args);
            if (kit && edges.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"BOM 无可领用子件");
            for (var row : edges) {
                if (nodes.size() >= BomIntegrity.MAX_NODES) throw new ResponseStatusException(HttpStatus.CONFLICT,"BOM 超过500个节点");
                String child = (String) row.get("childBomId");
                boolean explicit = (boolean) row.remove("explicit");
                boolean valid = (boolean) row.remove("valid_child");
                if (!reverse && explicit && !valid) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT,"子件 BOM 版本失效，请核对引用");
                }
                if (explicit && child == null) throw new ResponseStatusException(HttpStatus.CONFLICT,"引用 BOM 与物料不符");
                String next = (String) row.get(reverse ? "productId" : "childProductId");
                if (path.contains(next)) throw new ResponseStatusException(HttpStatus.CONFLICT,"BOM 存在循环引用");
                String label = row.get("bomCode")+"@v"+row.get("bomVersion");
                String chain = reverse ? label+" → "+(prefix.isEmpty() ? row.get("childProductCode") : prefix)
                    : prefix+label+" → ";
                row.put("path", reverse ? chain : chain+row.get("childProductCode"));
                row.put(reverse ? "depth" : "level", path.size());
                row.put("linkType", explicit ? "EXPLICIT" : child == null ? "LEAF" : "IMPLICIT");
                row.put("hasChildBom",child != null);
                var usage = (BigDecimal) row.remove("usage");
                var fixed = (BigDecimal) row.remove("fixed");
                var loss = (BigDecimal) row.remove("loss");
                var basis = BomQuantityPolicy.usage((BigDecimal) row.remove("material_qty"),
                    (BigDecimal) row.get("yield_qty"), usage, (BigDecimal) row.remove("qty_numerator"),
                    (BigDecimal) row.remove("qty_denominator"));
                var qty = basis.required(demand, loss, fixed);
                if (kit) {
                    // Demand at one unit includes all fixed losses. The slope excludes them at every level.
                    var slope=basis.required(variable,loss,BigDecimal.ZERO);
                    nodes.add(row);
                    if (child!=null) visit(next,child,chain,qty,slope);
                    else {
                        requirements.merge(next,Requirement.fromUnit(qty,slope),Requirement::plus);
                    }
                    continue;
                }
                row.put("approximate", basis.approximate());
                row.put("qtyText",text((BigDecimal) row.remove("amount")));
                row.put("productQtyText",text((BigDecimal) row.remove("yield_qty")));
                row.put("lossRateText",text(loss));
                row.put("fixedLossQtyText",text(fixed));
                row.put("unitUsageText",basis.ratio().display().toPlainString());
                row.put("extendedQtyText",qty.display().toPlainString());
                nodes.add(row);
                if (reverse) {
                    if (path.size()==1) direct.add(row);
                    visit(next, (String) row.get("bomId"), chain, demand);
                } else {
                    add(totals,next,row,qty);
                    if (child == null) add(leaves,next,row,qty);
                    else visit(next,child,chain,qty);
                }
            }
            path.remove(product);
        }

        void add(Map<String,Map<String,Object>> target, String id, Map<String,Object> row, BomQuantityPolicy.Fraction qty) {
            var entry = target.computeIfAbsent(id, key -> {
                var result = new LinkedHashMap<String,Object>();
                result.put("productId",key);
                result.put("code",row.get("childProductCode"));
                result.put("name",row.get("childProductName"));
                result.put("spec",row.get("childProductSpec"));
                result.put("unit",row.get("unit"));
                return result;
            });
            entry.merge("appearCount",1,(a,b) -> (int)a+1);
            entry.merge("totalQtyText", qty, (a,b) -> ((BomQuantityPolicy.Fraction) a).plus(qty));
        }
    }
}
