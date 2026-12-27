package com.bld.erp.production.application;
import com.bld.erp.masterdata.application.FitmentReads;

import static com.bld.erp.masterdata.application.MasterDataImportWorkbookService.bomCode;

import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.ParsedRow;
import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.RowError;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.stereotype.Service;


@Service
public class BomImportService {
    private final FitmentReads fitmentReads;
    private final TenantJdbc db;
    private final NumberingService numbering;
    private final CurrentSessionService session;

    public BomImportService(TenantJdbc db, NumberingService numbering, CurrentSessionService session, FitmentReads fitmentReads) {
        this.fitmentReads = fitmentReads;
        this.db = db;
        this.numbering = numbering;
        this.session = session;
    }

    private record Product(UUID id, String name, String unit, boolean produce, boolean bomParent, boolean inventory, UUID warehouse) {}
    private record Version(int last, boolean draft, boolean active, String current) {}
    private record Split(String child, String warehouse, String remark) {}
    private static final class Group {
        final UUID id = UUID.randomUUID();
        final Set<Integer> numbers = new HashSet<>();
        final Set<String> children = new HashSet<>();
        final Set<Split> splits = new HashSet<>();
        boolean hasMain, hasCommon;
        int ordinal;
        String base, category;
    }

    private record Warehouse(UUID id, String code) {}

    // PostgreSQL's locale and Unicode mappings can differ from Java's, e.g. ß -> SS.
    // Narrow ASCII candidates in SQL, compare all non-ASCII candidates with the same
    // function as the parser, and only lock matching rows. Include inactive variants.
    private static final String CANDIDATES = """
        WHERE upper(code COLLATE "C") = ANY(?::text[]) OR octet_length(code) <> length(code)
           OR code COLLATE "C" ~ '^[[:space:]]|[[:space:]]$'
        """;

    private Map<String,UUID> candidates(String query, Set<String> keys, Set<String> ambiguous) {
        var matches = new HashMap<String,UUID>();
        db.query(query, statement -> {
            statement.setFetchSize(512);
            statement.setObject(1,keys.toArray(String[]::new));
        }, rs -> {
            var key = bomCode(rs.getString("code"));
            if (keys.contains(key) && matches.putIfAbsent(key,rs.getObject("id",UUID.class)) != null)
                ambiguous.add(key);
        });
        ambiguous.forEach(matches::remove);
        return matches;
    }

    public void decoratePreview(List<Map<String,String>> rows) {
        if (!fitmentReads.allowed()) return;
        var codes = new HashSet<String>();
        for (var row : rows) for (String field : List.of("code","child"))
            codes.add(row.getOrDefault(field,""));
        codes.remove("");
        var ids = candidates("SELECT id,code FROM md_product " + CANDIDATES,codes,new HashSet<>());
        var data = fitmentReads.summaries(ids.values().stream().map(UUID::toString).toList(),true);
        for (var row : rows) for (String field : List.of("code","child")) {
            var item = data.get(String.valueOf(ids.get(row.get(field))));
            if (item!=null) item.forEach((key,value) -> row.put(field+"_"+key,value.toString()));
        }
    }

    // A confirming call participates in the import batch's tenant transaction.
    @TenantTransactional
    public List<ParsedRow> process(List<ParsedRow> rows, boolean upgrade, boolean confirm) {
        BomIntegrity.requireExclusiveScope(db);
        if (confirm) BomIntegrity.serialize(db);
        var codes = new TreeSet<String>();
        for (var row : rows) {
            codes.add(row.payload().getOrDefault("code",""));
            codes.add(row.payload().getOrDefault("child",""));
        }
        codes.remove("");
        var ambiguousProducts = new HashSet<String>();
        var productKeys = candidates("SELECT id,code FROM md_product " + CANDIDATES, codes, ambiguousProducts);
        var productIds = productKeys.values().toArray(UUID[]::new);
        var products = new HashMap<String,Product>();
        var defaults = new HashMap<UUID,String>();
        var requested = new HashSet<String>();
        for (var row : rows) requested.add(row.payload().getOrDefault("warehouse",""));
        db.query("""
            SELECT p.code,p.id,p.name,p.unit,p.is_produce,p.is_inventory,p.default_warehouse_id,w.code,p.is_subcontract
            FROM md_product p LEFT JOIN md_warehouse w ON w.id=p.default_warehouse_id
            WHERE p.enabled AND p.audit_status='AUDITED' AND p.id=ANY(?::uuid[]) ORDER BY p.code
            """ + (confirm ? " FOR UPDATE OF p" : ""), rs -> {
                var key = bomCode(rs.getString(1));
                var id = rs.getObject(2,UUID.class);
                if (!id.equals(productKeys.get(key))) return;
                var warehouseId = rs.getObject(7,UUID.class);
                products.put(key, new Product(id,rs.getString(3),rs.getString(4),
                    rs.getBoolean(5),rs.getBoolean(5) || rs.getBoolean(9),rs.getBoolean(6),warehouseId));
                if (warehouseId != null) {
                    var defaultCode = bomCode(rs.getString(8));
                    defaults.put(warehouseId,defaultCode);
                    requested.add(defaultCode);
                }
            }, (Object)productIds);
        var versions = new HashMap<UUID,Version>();
        db.query("""
            SELECT product_id,max(version_no),bool_or(audit_status='DRAFT'),
                   bool_or(enabled AND is_current AND audit_status='AUDITED'),
                   max(id::text) FILTER (WHERE enabled AND is_current AND audit_status='AUDITED')
            FROM prod_bom WHERE product_id=ANY(?::uuid[]) GROUP BY product_id
            """, rs -> {
                versions.put(rs.getObject(1,UUID.class),new Version(rs.getInt(2),rs.getBoolean(3),rs.getBoolean(4),rs.getString(5)));
            }, (Object)productIds);
        requested.remove("");
        var ambiguousWarehouses = new HashSet<String>();
        var warehouseKeys = candidates("SELECT id,code FROM md_warehouse " + CANDIDATES, requested, ambiguousWarehouses);
        var warehouses = new HashMap<String,Warehouse>();
        db.query("""
            SELECT code,id FROM md_warehouse WHERE enabled AND audit_status='AUDITED'
                AND id=ANY(?::uuid[]) ORDER BY code
            """ + (confirm ? " FOR SHARE" : ""), rs -> {
                var key = bomCode(rs.getString(1));
                var id = rs.getObject(2,UUID.class);
                if (id.equals(warehouseKeys.get(key))) warehouses.put(key,new Warehouse(id,rs.getString(1)));
            }, (Object)warehouseKeys.values().toArray(UUID[]::new));
        var groups = new LinkedHashMap<String,Group>();
        var graph = new LinkedHashMap<String,List<BomIntegrity.ImportEdge>>();
        var lines = new ArrayList<Object[]>();
        var result = new ArrayList<ParsedRow>();
        for (var row : rows) {
            if (row.errors().stream().anyMatch(error -> "CODE_TYPE".equals(error.code()))) {
                result.add(row);
                continue;
            }
            var p = new LinkedHashMap<>(row.payload());
            var errors = new ArrayList<>(row.errors());
            java.util.function.BiConsumer<String,String> error = (field,message) ->
                errors.add(new RowError(row.rowNo(), field, "BOM", message, p.get(field)));
            String code = p.getOrDefault("code",""), child = p.getOrDefault("child","");
            var parent = products.get(code);
            var material = products.get(child);
            var group = groups.computeIfAbsent(code, k -> new Group());
            ProductionIssuePolicy policy;
            try { policy=ProductionIssuePolicy.resolve(null,p.get("method")); }
            catch (org.springframework.web.server.ResponseStatusException ex) {
                error.accept("method",ex.getReason());
                result.add(new ParsedRow(row.rowNo(),p,errors));
                continue;
            }
            if (policy==ProductionIssuePolicy.ISSUE) group.hasMain=true;
            else group.hasCommon=true;
            if (policy==ProductionIssuePolicy.COMMON && material!=null && material.produce) error.accept("method",ProductionIssuePolicy.CHILD);
            var version = versions.getOrDefault(parent == null ? null : parent.id,new Version(0,false,false,null));
            if (version.last > 0) {
                if (!upgrade) error.accept("code","母件已有 BOM，仅新增模式不允许升版");
                else if (version.draft) error.accept("code","母件已有未审核草稿，请先处理草稿");
                else if (!version.active) error.accept("code","母件没有当前有效版本");
            }
            if (ambiguousProducts.contains(code)) error.accept("code","母件编码大小写归一后歧义：" + code);
            else if (parent == null || !parent.bomParent) error.accept("code","母件不存在、停用、未审核或未启用可自制或可委外");
            else checkProduct(parent,p,"name","parentUnit",error);
            if (ambiguousProducts.contains(child)) error.accept("child","子件编码大小写归一后歧义：" + child);
            else if (material == null || !material.inventory) error.accept("child","子件不存在、停用、未审核或不可库存");
            else checkProduct(material,p,"childName","unit",error);
            var warehouse = p.getOrDefault("warehouse", material == null ? "" : defaults.getOrDefault(material.warehouse,""));
            var resolved = warehouses.get(warehouse);
            if (policy==ProductionIssuePolicy.COMMON && !p.containsKey("warehouse")) resolved=null;
            else if (ambiguousWarehouses.contains(warehouse)) error.accept("warehouse","发料仓库编码大小写归一后歧义：" + warehouse);
            else if (resolved == null || (!p.containsKey("warehouse") && material != null && !resolved.id.equals(material.warehouse)))
                error.accept("warehouse","发料仓库缺失、不存在、停用或未审核，请指定有效仓库");
            if (parent != null && material != null) {
                var snapshot = List.of(parent, material, version, String.valueOf(resolved)).toString();
                if (confirm && !snapshot.equals(p.get("_snapshot")))
                    error.accept("code","物料、单位、默认仓库或有效版已变化，请重新预检");
                p.put("_snapshot",snapshot);
            }
            // A previous preview may still carry a version after the parent became ambiguous.
            var canVersion = parent != null && parent.bomParent
                && (version.last == 0 || (upgrade && !version.draft && version.active));
            var next = canVersion ? Integer.toString(version.last+1) : null;
            if (confirm && (!warehouse.equals(p.get("resolved")) || !Objects.equals(next,p.get("next"))))
                error.accept("code","预检后版本或发料仓已变化，请重新预检");
            p.put("resolved",warehouse);
            if (next == null) p.remove("next");
            else p.put("next",next);
            var base = p.get("base");
            var category = p.get("category");
            if (++group.ordinal == 1) {
                group.base = base;
                group.category = category;
            } else {
                if (!Objects.equals(base,group.base)) error.accept("base","同一母件基准数量不一致");
                if (!Objects.equals(category,group.category)) error.accept("category","同一母件 BOM 分类不一致");
            }
            if (!group.splits.add(new Split(child,warehouse,p.get("remark"))))
                error.accept("child","子件重复，请核对仓库和备注，避免重复投料");
            else if (!group.children.add(child)) p.put("warning","同一子件分行投料，请核对用量");
            if (errors.isEmpty()) {
                int number = Integer.parseInt(p.getOrDefault("line",Integer.toString(group.ordinal)));
                if (number <= 0 || !group.numbers.add(number)) error.accept("line","行号必须为正整数且同一母件内唯一");
                var qty = new BigDecimal(p.get("qty"));
                var yieldQty = new BigDecimal(base);
                if (yieldQty.signum() <= 0) error.accept("base","母件基准数量必须大于零");
                else {
                    BomQuantityPolicy.Fraction ratio;
                    try {
                        ratio = BomQuantityPolicy.usage(qty,yieldQty,null,null,null).ratio();
                    } catch (BomQuantityPolicy.InvalidQuantity ex) {
                        error.accept("qty",ex.getMessage());
                        result.add(new ParsedRow(row.rowNo(),p,errors));
                        continue;
                    }
                    var unit = ratio.display();
                    if (unit.signum() <= 0 || unit.precision() > 18) {
                        error.accept("qty","单位用量须大于零且符合 14 位整数、4 位小数");
                        result.add(new ParsedRow(row.rowNo(),p,errors));
                        continue;
                    }
                    if (policy==ProductionIssuePolicy.ISSUE) graph.computeIfAbsent(parent.id.toString(), k -> new ArrayList<>()).add(new BomIntegrity.ImportEdge(material.id.toString(),material.produce,row.rowNo()));
                    lines.add(new Object[]{group.id,number,material.id,unit,yieldQty,qty,unit,policy.label,policy.name(),
                        resolved==null?null:resolved.id,resolved==null?null:resolved.code,p.get("remark"),
                        new BigDecimal(ratio.numerator()),new BigDecimal(ratio.denominator())});
                }
            }
            result.add(new ParsedRow(row.rowNo(),p,errors));
        }
        for (int i=0;i<result.size();i++) {
            var row=result.get(i);
            var group=groups.get(row.payload().get("code"));
            if (group!=null && group.hasCommon && !group.hasMain) {
                var errors=new ArrayList<>(row.errors());
                errors.add(new RowError(row.rowNo(),"method","BOM",ProductionIssuePolicy.NO_MAIN,row.payload().get("method")));
                result.set(i,new ParsedRow(row.rowNo(),row.payload(),errors));
            }
        }
        if (result.stream().anyMatch(row -> !row.errors().isEmpty())) return result;
        try {
            BomIntegrity.validateGraph(db,null,graph);
        } catch (BomIntegrity.GraphError e) {
            var codesById = new HashMap<String,String>();
            db.query("SELECT id,code FROM md_product WHERE id=ANY(?::uuid[])", rs -> {
                codesById.put(rs.getString(1),bomCode(rs.getString(2)));
            }, (Object)e.path.toArray(String[]::new));
            var path = e.path.stream().map(id -> codesById.getOrDefault(id,"既有物料")).toList();
            if (e.rows.isEmpty()) {
                // Store batch metadata beside the header mapping, never as a row validation failure.
                var first = result.getFirst();
                var metadata = new LinkedHashMap<>(first.payload());
                var sourceRows = e.sourceRows.stream().map(String::valueOf).toList();
                metadata.put("_batchError","批次错误：整图（含上级 BOM）展开失败，" + e.getReason()
                    + "，根母件及检查路径 " + String.join(" → ",path)
                    + (sourceRows.isEmpty() ? "" : "，路径对应导入行 " + String.join("、",sourceRows)));
                result.set(0,new ParsedRow(first.rowNo(),metadata,first.errors()));
            } else {
                var reason = e.getReason() + "，涉及物料 " + String.join(" → ",path);
                for (int i=0; i<result.size(); i++) {
                    var row = result.get(i);
                    if (!e.rows.contains(row.rowNo())) continue;
                    result.set(i,new ParsedRow(row.rowNo(),row.payload(),List.of(
                        new RowError(row.rowNo(),"child","GRAPH",reason,row.payload().get("child")))));
                }
            }
            return result;
        }
        // Batch all live, non-replaced entry points in a single recursive check.
        var children=graph.values().stream().flatMap(List::stream).filter(BomIntegrity.ImportEdge::expandable)
            .map(BomIntegrity.ImportEdge::child).filter(child->!graph.containsKey(child)).distinct().toArray(String[]::new);
        if (children.length>0) {
            var roots=db.queryForList("""
                SELECT id::text FROM prod_bom WHERE product_id=ANY(?::uuid[])
                  AND enabled AND is_current AND audit_status='AUDITED'
                """,String.class,(Object)children);
            try {
                ProductionIssuePolicy.requireTree(db,roots.toArray(String[]::new),graph.keySet().toArray(String[]::new));
            } catch (org.springframework.web.server.ResponseStatusException invalid) {
                var first=result.getFirst();
                var metadata=new LinkedHashMap<>(first.payload());
                metadata.put("_batchError","批次错误：引用子件 "+invalid.getReason());
                result.set(0,new ParsedRow(first.rowNo(),metadata,first.errors()));
                return result;
            }
        }
        if (confirm) {
            var numbers = numbering.nextBomNumbers(groups.size()).iterator();
            var actor = session.currentUserId();
            var name = session.currentDisplayName();
            var headers = new ArrayList<Object[]>();
            groups.forEach((code,g) -> headers.add(new Object[]{g.id,numbers.next(),products.get(code).id,
                new BigDecimal(g.base),versions.getOrDefault(products.get(code).id,new Version(0,false,false,null)).last+1,g.category,actor,name}));
            db.batchUpdate("""
                INSERT INTO prod_bom(id,code,product_id,qty,version_no,bom_category,updated_by,updated_by_name,audit_status,is_current)
                VALUES (?,?,?,?,?,?,?::uuid,?,'DRAFT',false)
                """, headers);
            db.batchUpdate("""
                INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,product_qty,material_qty,unit_qty,
                    issue_method,issue_strategy,issue_warehouse_id,issue_warehouse_code,line_remark,qty_numerator,qty_denominator)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """, lines);
        }
        return result;
    }

    private void checkProduct(Product product, Map<String,String> values, String name, String unit,
                              java.util.function.BiConsumer<String,String> error) {
        if (!product.name.equals(values.getOrDefault(name,product.name))) error.accept(name,"名称与物料主档不一致");
        if (!product.unit.equals(values.getOrDefault(unit,product.unit))) error.accept(unit,"单位与物料主档不一致");
    }
}
