package com.bld.erp.production.application;

import java.math.BigDecimal;
import java.util.List;
import java.util.LinkedHashMap;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.web.server.ResponseStatusException;

/** Read-only, per-plan material demand. The same stock pool is compared once per plan. */
public final class ProductionKitQuery {
    // Bound both the cursor work and the grouped payload before returning any page.
    private static final int MAX_ROWS = 20000;
    private static final int MAX_GROUPS = 5000;
    private static final ObjectMapper JSON = new ObjectMapper()
        .enable(com.fasterxml.jackson.core.JsonGenerator.Feature.WRITE_BIGDECIMAL_AS_PLAIN);

    private ProductionKitQuery() { }

    public static List<Map<String, Object>> rows(TenantJdbc jdbc, String planNo, boolean list) {
        return planRows(jdbc,planNo==null?null:new String[]{planNo},list);
    }

    public static List<Map<String,Object>> planRows(TenantJdbc jdbc,String[] billNos,boolean list) {
        var sql = ProductionSnapshotSql.read("""
            WITH demand AS (
                SELECT pl.id AS plan_id, pl.bill_no, pl.updated_at,
                       material.id AS material_id, material.code AS material_code,
                       material.name AS material_name, COALESCE(material.spec, '') AS spec,
                       COALESCE(material.unit, '') AS unit,
                       COALESCE(s.issue_warehouse_id, material.default_warehouse_id) AS warehouse_id,
                       plan_line.line_no AS plan_line_no, s.line_no AS line_no,
                       {display:plan_line.bom_code_snapshot} AS bom_code,
                       {display:plan_line.product_code_snapshot} AS product_code,
                       {display:plan_line.product_name_snapshot} AS product_name,
                       plan_line.planned_qty, s.material_qty, s.product_qty, s.qty_numerator, s.qty_denominator,
                       COALESCE(s.unit_qty,s.qty) AS "unitQty", s.loss_rate AS "lossRate", s.fixed_loss_qty AS "fixedLossQty"
                FROM production_plan pl
                JOIN production_plan_line plan_line ON plan_line.plan_id = pl.id
                JOIN prod_bom b ON b.id = plan_line.bom_id
                JOIN prod_bom_line s ON s.bom_id = b.id AND s.issue_strategy='ISSUE'
                JOIN md_product material ON material.id = s.material_id
                WHERE (?::text[] IS NULL OR pl.bill_no=ANY(?::text[]))
                  AND (NOT ? OR (pl.status='AUDITED' AND pl.frozen_status='NORMAL' AND plan_line.line_frozen_status='NORMAL'))
            ), stock AS (%s), analysis AS (
                SELECT demand.*, COALESCE(stock.available_qty, 0) AS available_qty,
                       COALESCE(warehouse.code, '') AS warehouse_code,
                       COALESCE(warehouse.name, '未指定发料仓') AS warehouse_name
                FROM demand
                LEFT JOIN stock ON stock.product_id = demand.material_id AND stock.warehouse_id = demand.warehouse_id
                LEFT JOIN md_warehouse warehouse ON warehouse.id = demand.warehouse_id
            )
            SELECT encode(sha256(convert_to(concat_ws(':',current_database(),plan_id,material_id,warehouse_id),'UTF8')),'hex') AS id,
                   bill_no AS "planNo", plan_line_no AS "planLineNo", line_no AS "lineNo",
                   bom_code AS "bomCode", product_code AS "productCode", product_code AS "planProductCode",
                   product_name AS "productName",
                   material_code AS "materialCode", material_name AS "materialName",
                   spec, unit, warehouse_code AS "issueWarehouseCode", warehouse_name AS "issueWarehouse",
                   planned_qty, material_qty, product_qty, qty_numerator, qty_denominator,
                   "unitQty", "lossRate", "fixedLossQty", available_qty AS "availableQty"
            FROM analysis
            ORDER BY updated_at DESC, bill_no, material_code, warehouse_code, material_id, warehouse_id
            LIMIT ?
            """).formatted(STOCK);
        var groups = new LinkedHashMap<String, Group>();
        var mapper = new org.springframework.jdbc.core.ColumnMapRowMapper();
        try {
            jdbc.query(connection -> {
                var statement = connection.prepareStatement(sql);
                var numbers=billNos==null?null:connection.createArrayOf("text",billNos);
                statement.setArray(1,numbers);
                statement.setArray(2,numbers);
                statement.setBoolean(3,list);
                statement.setInt(4,MAX_ROWS + 1);
                statement.setFetchSize(256);
                return statement;
            }, new org.springframework.jdbc.core.RowCallbackHandler() {
                private int count;
                public void processRow(java.sql.ResultSet rs) throws java.sql.SQLException {
                    if (++count > MAX_ROWS) throw limit("原始行",MAX_ROWS);
                    var row = mapper.mapRow(rs,count);
                    var group = groups.computeIfAbsent((String)row.get("id"), key -> new Group(row));
                    if (groups.size() > MAX_GROUPS) throw limit("分组",MAX_GROUPS);
                    group.add(row);
                }
            });
            return groups.values().stream().map(Group::result).toList();
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,ex.getMessage());
        }
    }

    private static ResponseStatusException limit(String kind, int maximum) {
        return new ResponseStatusException(HttpStatus.CONFLICT,"齐套分析" + kind + "超过上限 " + maximum + "，请按单查询");
    }

    private static final class Group {
        private final Map<String,Object> result;
        private final Map<String,java.util.Set<String>> names = new LinkedHashMap<>();
        private BomQuantityPolicy.Fraction total = BomQuantityPolicy.of(BigDecimal.ZERO);

        Group(Map<String,Object> first) {
            result = new LinkedHashMap<>(first);
            for (String key : List.of("bomCode","productCode","planProductCode","productName"))
                names.put(key,new java.util.TreeSet<>());
            for (String key : List.of("planned_qty","material_qty","product_qty","qty_numerator","qty_denominator",
                    "unitQty","lossRate","fixedLossQty")) result.remove(key);
        }

        void add(Map<String,Object> row) {
            var parent = BomQuantityPolicy.of((BigDecimal) row.get("planned_qty"));
            var basis = BomQueryService.usage(row);
            total = total.plus(basis.required(parent, (BigDecimal) row.get("lossRate"), (BigDecimal) row.get("fixedLossQty")));
            names.forEach((key,values) -> values.add((String) row.get(key)));
            for (String key : List.of("planLineNo","lineNo"))
                result.merge(key,row.get(key),(a,b) -> Math.min(((Number)a).intValue(),((Number)b).intValue()));
        }

        Map<String,Object> result() {
            names.forEach((key,values) -> result.put(key,String.join("、",values)));
            var required = total.display();
            var available = BomQuantityPolicy.of((BigDecimal) result.get("availableQty")).display();
            result.put("availableQty",available);
            var shortage = required.subtract(available).max(BigDecimal.ZERO);
            result.put("requiredQty",required);
            result.put("shortageQty",BomQuantityPolicy.of(shortage).display());
            result.put("status",shortage.signum()==0 ? "齐套" : "缺料");
            return result;
        }
    }

    // Preserve the SQL paging/filter contract with one bound parameter, never interpolate business data.
    public static String listPayload(TenantJdbc jdbc) {
        try {
            return JSON.writeValueAsString(rows(jdbc,null,true));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("无法生成齐套列表",e);
        }
    }

    public static final String LIST_SQL = """
        SELECT kit.id AS id, "planNo", "planLineNo", "lineNo", "bomCode", "productCode",
               "planProductCode", "productName",
               "materialCode", "materialName", spec, unit,
               "issueWarehouseCode", "issueWarehouse", "requiredQty", "availableQty", "shortageQty", status
        FROM ROWS FROM (jsonb_to_recordset(?::jsonb) AS (id text, "planNo" text, "planLineNo" integer,
            "lineNo" integer, "bomCode" text, "productCode" text, "planProductCode" text, "productName" text,
            "materialCode" text, "materialName" text, spec text, unit text, "issueWarehouseCode" text,
            "issueWarehouse" text, "requiredQty" text, "availableQty" text, "shortageQty" text, status text)) WITH ORDINALITY AS kit
        ORDER BY ordinality
        """;

    /** Call inside the same read-only repeatable-read transaction as taskSql. */
    public static void validateTaskData(TenantJdbc jdbc, String taskNo) {
        validateTaskData(jdbc,taskNo,null);
    }

    static void validateTaskData(TenantJdbc jdbc,String taskNo,List<java.util.UUID> tasks) {
        var ids=tasks==null?null:tasks.toArray(java.util.UUID[]::new);
        validateQuantities(jdbc,taskNo==null || taskNo.isEmpty()?null:new String[]{taskNo},ids);
        var invalidStock = jdbc.queryForList(taskSourcesSql() + """
            SELECT MIN(source.task_no) AS "taskNo"
            FROM task_sources source
            JOIN inv_stock_balance balance ON balance.product_id = source.material_id
                AND balance.warehouse_id = source.warehouse_id
            JOIN md_warehouse warehouse ON warehouse.id = balance.warehouse_id
                AND warehouse.enabled = TRUE AND warehouse.audit_status = 'AUDITED'
            WHERE (?::uuid[] IS NULL OR source.task_id=ANY(?::uuid[]))
              AND (balance.qty_available IS NULL OR balance.qty_available < 0
                OR balance.qty_available::text IN ('NaN', 'Infinity', '-Infinity'))
            HAVING COUNT(*) > 0
            """,taskNo,ids,ids);
        if (!invalidStock.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                "生产任务对应仓库的可用库存异常，请先检查库存数据");
        }
    }

    private static void validateQuantities(TenantJdbc jdbc,String[] billNos,java.util.UUID[] ids) {
        var invalid = jdbc.queryForList("""
            WITH executable AS (
                SELECT t.*,doc.bill_no AS public_no FROM production_task t
                JOIN production_task_parent_line link ON link.id=t.id JOIN production_task doc ON doc.id=link.task_id
                WHERE (?::text[] IS NULL OR doc.bill_no=ANY(?::text[])) AND t.status = 'AUDITED' AND t.close_status = 'OPEN' AND t.frozen_status = 'NORMAL'
                  AND doc.status='AUDITED' AND doc.close_status='OPEN' AND doc.frozen_status='NORMAL'
                  AND NOT link.closed AND NOT link.frozen
                  AND (?::uuid[] IS NULL OR t.id=ANY(?::uuid[]))
            )
            SELECT t.public_no AS "taskNo",
                   CASE WHEN NOT EXISTS (SELECT 1 FROM production_task_material_snapshot s WHERE s.task_id = t.id AND s.issue_strategy='ISSUE')
                        THEN 'MISSING' ELSE 'QUANTITY' END AS reason
            FROM executable t
            WHERE NOT EXISTS (SELECT 1 FROM production_task_material_snapshot s WHERE s.task_id = t.id AND s.issue_strategy='ISSUE' AND s.required_qty>0)
               OR t.qty IS NULL OR t.qty <= 0 OR t.qty::text IN ('NaN', 'Infinity', '-Infinity')
               OR t.completed_qty IS NULL OR t.completed_qty < 0
               OR t.completed_qty+%s>CASE WHEN t.completion_policy_version IS NOT NULL
                    THEN greatest(t.qty,t.completion_limit) ELSE t.qty END
               OR t.completed_qty::text IN ('NaN', 'Infinity', '-Infinity')
               OR EXISTS (
                   SELECT 1 FROM production_task_material_snapshot s WHERE s.task_id = t.id AND s.issue_strategy='ISSUE'
                     AND (s.required_qty IS NULL OR s.issued_qty IS NULL
                          OR s.required_qty < 0 OR s.issued_qty < 0 OR s.issued_qty > s.required_qty + COALESCE((
                              SELECT %s FROM production_material_issue h
                              JOIN production_material_issue_line l ON l.issue_id=h.id
                              WHERE h.task_id=s.task_id AND h.status='AUDITED' AND l.line_no=s.line_no
                                AND l.product_id=s.product_id AND l.warehouse_id=s.issue_warehouse_id
                                AND l.product_unit_snapshot=s.product_unit_snapshot),0)
                          OR s.required_qty::text IN ('NaN', 'Infinity', '-Infinity')
                          OR s.issued_qty::text IN ('NaN', 'Infinity', '-Infinity')
                          OR (s.issued_qty-%s) * t.qty < s.required_qty * (t.completed_qty+%s)
                          OR s.issued_qty < s.reconciled_qty+%s)
               )
            ORDER BY t.bill_no LIMIT 1
            """.formatted(ProductionMaterialQuantityService.scrapSql("t"),ProductionMaterialQuantityService.SUPPLEMENT_CAP,
                ProductionMaterialQuantityService.lossSql("s"),ProductionMaterialQuantityService.scrapSql("t"),
                ProductionMaterialQuantityService.lossSql("s")),billNos,billNos,ids,ids);
        if (!invalid.isEmpty()) {
            var row = invalid.getFirst();
            var message = "MISSING".equals(row.get("reason"))
                ? "生产任务缺少冻结用料快照或无主料，请先检查任务用料数据"
                : "生产任务冻结用料或净已领数量异常，请先检查任务用料数据";
            throw new ResponseStatusException(HttpStatus.CONFLICT, message);
        }
    }

    /** Frozen source rows are shared by summary and trace; there is no live BOM or default-warehouse fallback. */
    static String taskSourcesSql() {
        return taskSourcesSql(false);
    }

    private static String taskSourcesSql(boolean batch) {
        String filter=batch?"doc.bill_no=ANY(?::text[])":"doc.bill_no=coalesce(nullif(?::text,''),doc.bill_no)";
        return ProductionSnapshotSql.read("""
            WITH task_sources AS (
                SELECT s.id AS snapshot_id, t.id AS task_id,doc.id AS document_id,link.line_no AS parent_line_no,doc.bill_no AS task_no, t.updated_at,
                       t.plan_id, COALESCE(plan.bill_no, '') AS plan_no, plan_line.line_no AS plan_line_no,
                       t.source_kind, t.source_level,
                       CASE WHEN link.managed THEN doc.bill_no ELSE COALESCE(root.bill_no,doc.bill_no) END AS root_task_no,
                       COALESCE(parent.bill_no, '') AS parent_task_no,
                       {display:s.bom_code_snapshot} AS bom_code,
                       COALESCE(s.bom_version_no, t.bom_version_no) AS bom_version_no,
                       {display:t.product_code_snapshot} AS product_code,
                       {display:t.product_name_snapshot} AS product_name,
                       s.line_no AS source_line_no, s.product_id AS material_id,
                       {display:s.product_code_snapshot} AS material_code,
                       {display:s.product_name_snapshot} AS material_name,
                       {display:s.product_spec_snapshot} AS spec,
                       {display:s.product_unit_snapshot} AS unit,
                       s.issue_warehouse_id AS warehouse_id,
                       CASE WHEN s.issue_warehouse_id IS NULL THEN '' ELSE {display:s.issue_warehouse_code_snapshot} END AS warehouse_code,
                       CASE WHEN s.issue_warehouse_id IS NULL THEN '未指定发料仓' ELSE {display:s.issue_warehouse_name_snapshot} END AS warehouse_name,
                       s.required_qty, s.issued_qty AS net_issued_qty,
                       metrics.unissued AS unissued_qty, losses.loss, metrics.shortage, metrics.surplus,
                       t.qty AS task_qty,t.completed_qty+outp.scrap AS processed,
                       encode(sha256(convert_to(jsonb_build_array(current_database(),s.product_id,
                           s.issue_warehouse_id,material.unit_id,s.product_unit_snapshot)::text,'UTF8')),'hex') AS group_id
                FROM production_task t
                JOIN production_task_parent_line link ON link.id=t.id JOIN production_task doc ON doc.id=link.task_id
                JOIN production_task_material_snapshot s ON s.task_id = t.id AND s.issue_strategy='ISSUE'
                %s %s
                LEFT JOIN production_plan plan ON plan.id = t.plan_id
                LEFT JOIN production_plan_line plan_line ON plan_line.id = t.plan_line_id
                LEFT JOIN production_task parent ON parent.id = t.parent_task_id
                LEFT JOIN production_task root ON root.id = t.root_task_id
                LEFT JOIN md_product material ON material.id = s.product_id
                WHERE %s AND doc.status='AUDITED' AND doc.close_status='OPEN' AND doc.frozen_status='NORMAL'
                  AND NOT link.closed AND NOT link.frozen AND t.status = 'AUDITED' AND t.close_status = 'OPEN' AND t.frozen_status = 'NORMAL'
                  AND s.line_close_status = 'OPEN' AND s.line_frozen_status = 'NORMAL'
            )
            """).formatted(ProductionMaterialQuantityService.materialJoin(),ProductionMaterialQuantityService.outputJoin("t"),filter);
    }

    static final String STOCK = """
        SELECT balance.product_id,balance.warehouse_id,
            greatest(balance.qty_available-coalesce((
                SELECT sum(l.qty) FROM outsourcing_material_issue h
                JOIN outsourcing_material_issue_line l ON l.issue_id=h.id
                WHERE h.status='DRAFT' AND NOT h.pool_posted AND l.product_id=balance.product_id
                  AND l.warehouse_id=balance.warehouse_id),0)-coalesce((
                SELECT sum(c.actual_qty) FROM outsourcing_receipt r
                JOIN outsourcing_receipt_consumption c ON c.receipt_id=r.id
                WHERE r.status='DRAFT' AND NOT r.consumption_posted AND r.supply_mode='BACKFLUSH_WAREHOUSE'
                  AND c.material_id=balance.product_id AND c.warehouse_id=balance.warehouse_id),0),0) available_qty
        FROM inv_stock_balance balance JOIN md_warehouse w ON w.id=balance.warehouse_id
        WHERE w.enabled AND w.audit_status='AUDITED' AND w.warehouse_type IN ('原料仓','半成品仓','成品仓','普通仓')
        """;

    public static String simulation(TenantJdbc db, String taskNo) {
        if (taskNo.isEmpty()) return "{}";
        var sets=supported(db.queryForList(taskSourcesSql()+"""
            , stock AS (%s)
            SELECT group_id, task_id, task_qty, processed, required_qty,
                   greatest(net_issued_qty-loss,0) effective_issued, coalesce(available_qty,0) available
            FROM task_sources t LEFT JOIN stock b ON b.product_id=t.material_id AND b.warehouse_id=t.warehouse_id
            ORDER BY group_id,source_line_no
            """.formatted(STOCK), taskNo));
        try { return JSON.writeValueAsString(sets); }
        catch (com.fasterxml.jackson.core.JsonProcessingException ex) { throw limit("分组",MAX_GROUPS); }
    }

    private static Map<String,BigDecimal> supported(List<Map<String,Object>> rows) {
        // Repeated frozen lines share stock once. An excess on one line cannot cover another.
        var sets = new LinkedHashMap<String,BigDecimal>();
        BigDecimal minimum = null;
        var groups = new LinkedHashMap<String,List<ProductionMaterialQuantityService.KitLine>>();
        var stocks = new LinkedHashMap<String,BigDecimal>();
        Object execution = null;
        BigDecimal task = BigDecimal.ZERO, processed = BigDecimal.ZERO;
        for (var row:rows) {
            // A single supported-sets number is undefined for mixed products or delivery lines.
            if (execution!=null && !execution.equals(row.get("task_id"))) return Map.of();
            execution=row.get("task_id");
            task = (BigDecimal)row.get("task_qty");
            processed = (BigDecimal)row.get("processed");
            var key = (String)row.get("group_id");
            stocks.put(key,(BigDecimal)row.get("available"));
            groups.computeIfAbsent(key, ignored -> new java.util.ArrayList<>()).add(
                new ProductionMaterialQuantityService.KitLine((BigDecimal)row.get("required_qty"),
                    (BigDecimal)row.get("effective_issued")));
        }
        for (var group : groups.entrySet()) {
            var total = ProductionMaterialQuantityService.supportedByStock(task,group.getValue(),stocks.get(group.getKey()));
            var count = total.subtract(processed).max(BigDecimal.ZERO);
            sets.put(group.getKey(),count);
            minimum = minimum == null ? count : minimum.min(count);
        }
        if (minimum!=null) sets.put("minimum",minimum);
        return sets;
    }

    /** One page shares the reads, never the stock simulation or material totals across documents. */
    public static List<Map<String,Object>> taskRows(TenantJdbc db,String[] billNos) {
        validateQuantities(db,billNos,null);
        var sources=db.queryForList(taskSourcesSql(true)+"""
            , stock AS (%s)
            SELECT t.task_no AS "taskNo",t.group_id,t.task_id,t.task_qty,t.processed,t.required_qty,
                   greatest(t.net_issued_qty-t.loss,0) effective_issued,coalesce(b.available_qty,0) available,
                   min(t.material_code) OVER g AS "materialCode",min(t.material_name) OVER g AS "materialName",
                   min(t.spec) OVER g AS spec,min(t.unit) OVER g AS unit,min(t.warehouse_code) OVER g AS "issueWarehouseCode",
                   sum(t.required_qty) OVER g AS "requiredQty",sum(t.unissued_qty) OVER g AS "unissuedQty",
                   coalesce(b.available_qty,0) AS "availableQty",
                   greatest(sum(t.unissued_qty) OVER g-coalesce(b.available_qty,0),0) AS "shortageQty",
                   w.enabled AND w.audit_status='AUDITED' AND (v.qty_available IS NULL OR v.qty_available<0
                     OR v.qty_available::text IN ('NaN','Infinity','-Infinity')) AS invalid_stock
            FROM task_sources t LEFT JOIN stock b ON b.product_id=t.material_id AND b.warehouse_id=t.warehouse_id
            LEFT JOIN inv_stock_balance v ON v.product_id=t.material_id AND v.warehouse_id=t.warehouse_id
            LEFT JOIN md_warehouse w ON w.id=v.warehouse_id
            WINDOW g AS (PARTITION BY t.document_id,t.group_id)
            ORDER BY t.task_no,"materialCode","issueWarehouseCode",t.group_id,t.source_line_no LIMIT ?
            """.formatted(STOCK),billNos,MAX_ROWS+1);
        if (sources.size()>MAX_ROWS) throw limit("原始行",MAX_ROWS);
        var documents=new LinkedHashMap<String,List<Map<String,Object>>>();
        for (var row:sources) {
            if (Boolean.TRUE.equals(row.get("invalid_stock"))) throw new ResponseStatusException(HttpStatus.CONFLICT,
                "生产任务对应仓库的可用库存异常，请先检查库存数据");
            documents.computeIfAbsent((String)row.get("taskNo"),key->new java.util.ArrayList<>()).add(row);
        }
        var result=new java.util.ArrayList<Map<String,Object>>();
        for (var lines:documents.values()) {
            var sets=supported(lines);
            var minimum=sets.get("minimum");
            var seen=new java.util.HashSet<String>();
            for (var line:lines) {
                var key=(String)line.get("group_id");
                if (!seen.add(key)) continue;
                if (result.size()>=MAX_GROUPS) throw limit("分组",MAX_GROUPS);
                line.put("supportedSets",minimum==null?null:minimum.stripTrailingZeros().toPlainString());
                line.put("bottleneck",minimum!=null && minimum.compareTo(sets.get(key))==0?"是":"");
                result.add(line);
            }
        }
        return result;
    }

    public static String taskSql(boolean detail) {
        if (detail) {
            return taskSourcesSql() + """
                SELECT encode(sha256(convert_to(current_database()||snapshot_id::text,'UTF8')),'hex') AS id, group_id AS "groupKey", 'TASK' AS "analysisMode",
                       parent_line_no AS "parentLineNo",task_no AS "taskNo", task_no AS "taskBillNo",
                       plan_no AS "planNo", plan_line_no AS "planLineNo", source_kind AS "sourceKind",
                       source_level AS "sourceLevel", root_task_no AS "rootTaskNo", parent_task_no AS "parentTaskNo",
                       bom_code AS "bomCode", bom_version_no AS "bomVersionNo", source_line_no AS "sourceLineNo",
                       product_code AS "productCode", product_name AS "productName",
                       material_code AS "materialCode", material_name AS "materialName",
                       spec, unit,
                       warehouse_code AS "issueWarehouseCode", warehouse_name AS "issueWarehouse",
                       %s AS "requiredQty", %s AS "netIssuedQty", %s AS "unissuedQty",
                       trim_scale(loss)::text AS "loss",trim_scale(shortage)::text AS "lossShortage",trim_scale(surplus)::text AS "unreconciled"
                FROM task_sources
                ORDER BY task_no, parent_line_no, source_line_no, snapshot_id
                """.formatted(taskQuantity("required_qty"), taskQuantity("net_issued_qty"), taskQuantity("unissued_qty"));
        }
        return taskSourcesSql() + """
            , demand AS (
                SELECT material_id, warehouse_id, group_id, MAX(updated_at) AS updated_at,
                       MIN(material_code) AS material_code, MIN(material_name) AS material_name,
                       MIN(spec) AS spec, MIN(unit) AS unit,
                       MIN(warehouse_code) AS warehouse_code, MIN(warehouse_name) AS warehouse_name,
                       string_agg(DISTINCT task_no, '、' ORDER BY task_no) AS task_no,
                       string_agg(DISTINCT plan_no, '、' ORDER BY plan_no) FILTER (WHERE plan_no <> '') AS plan_no,
                       string_agg(DISTINCT bom_code, '、' ORDER BY bom_code) AS bom_code,
                       string_agg(DISTINCT product_code, '、' ORDER BY product_code) AS product_code,
                       string_agg(DISTINCT product_name, '、' ORDER BY product_name) AS product_name,
                       COUNT(DISTINCT document_id) AS task_count, COUNT(*) AS source_count,
                       SUM(required_qty) AS required_qty, SUM(net_issued_qty) AS net_issued_qty,
                       SUM(unissued_qty) AS unissued_qty,sum(loss) loss,sum(shortage) shortage,sum(surplus) surplus
                FROM task_sources GROUP BY material_id, warehouse_id, group_id
            ), stock AS (%s), analysis AS (
                SELECT demand.*, COALESCE(stock.available_qty, 0) AS available_qty,
                       GREATEST(demand.unissued_qty - COALESCE(stock.available_qty, 0), 0) AS shortage_qty
                FROM demand LEFT JOIN stock ON stock.product_id = demand.material_id AND stock.warehouse_id = demand.warehouse_id
            )
            SELECT group_id AS id, group_id AS "groupKey", 'TASK' AS "analysisMode",
                   material_code AS "materialCode", material_name AS "materialName",
                   spec, unit,
                   warehouse_code AS "issueWarehouseCode", warehouse_name AS "issueWarehouse",
                   task_no AS "taskNo", task_no AS "taskBillNo",
                   trim_scale(loss)::text AS "loss",trim_scale(shortage)::text AS "lossShortage",trim_scale(surplus)::text AS "unreconciled",
                   trim_scale((sim->>'minimum')::numeric)::text AS "supportedSets",trim_scale((sim->>group_id)::numeric)::text AS "materialSets",
                   CASE WHEN sim->group_id=sim->'minimum' THEN '是' ELSE '' END AS "bottleneck",
                   COALESCE(plan_no, '') AS "planNo", bom_code AS "bomCode",
                   product_code AS "productCode", product_name AS "productName",
                   task_count AS "taskCount", source_count AS "sourceCount",
                   %s AS "requiredQty", %s AS "netIssuedQty", %s AS "unissuedQty",
                   %s AS "availableQty", %s AS "shortageQty",
                   -- Status refers only to net unissued demand. Loss is a separate supplement estimate.
                   CASE WHEN shortage_qty = 0 THEN '齐套' ELSE '缺料' END AS status
            FROM analysis CROSS JOIN (SELECT ?::jsonb sim) simulation
            ORDER BY updated_at DESC, material_code, warehouse_code, material_id, warehouse_id
            """.formatted(STOCK,taskQuantity("required_qty"), taskQuantity("net_issued_qty"), taskQuantity("unissued_qty"),
                taskQuantity("available_qty"), taskQuantity("shortage_qty"));
    }

    private static String taskQuantity(String column) {
        // Numeric text avoids both binary rounding and the old fixed-width to_char overflow at large aggregates.
        return "trim_scale(" + column + ")::text";
    }
}
