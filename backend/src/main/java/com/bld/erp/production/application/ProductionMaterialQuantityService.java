package com.bld.erp.production.application;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Frozen task material quantities. Mutating callers hold their document lock, then the task lock. */
@Service
public class ProductionMaterialQuantityService {
    private final TenantJdbc jdbc;

    public ProductionMaterialQuantityService(TenantJdbc jdbc) { this.jdbc = jdbc; }

    public void lockExecutableTask(Object taskId) {
        var rows = jdbc.queryForList("""
            SELECT id FROM production_task WHERE id=?::uuid AND status='AUDITED'
                AND close_status='OPEN' AND frozen_status='NORMAL'
                AND NOT EXISTS(SELECT FROM production_task_parent_line l WHERE l.id=production_task.id AND (l.closed OR l.frozen))
                FOR UPDATE
            """, taskId);
        if (rows.isEmpty()) throw conflict("来源生产任务未审核、已关闭或冻结，请先反关闭或解冻后操作");
    }

    /** Exact integer quotient/remainder avoids rounding a fraction below its required retention. */
    public static String minimumRetainedSql(String required, String completed, String taskQty) {
        var numerator = "(" + required + " * " + completed + " * 10000)";
        return "(div(" + numerator + ", NULLIF(" + taskQty + ",0)) + CASE WHEN mod("
            + numerator + ", NULLIF(" + taskQty + ",0)) > 0 THEN 1 ELSE 0 END) * 0.0001";
    }

    public static BigDecimal minimumRetained(BigDecimal required, BigDecimal completed, BigDecimal taskQty) {
        return required.multiply(completed).divide(taskQty, 4, RoundingMode.CEILING);
    }

    // Correlated by frozen task + material sequence. Never join raw returns to raw losses.
    public static String lossSql(String snapshot) {
        return """
            (SELECT coalesce(sum(sl.scrap_qty),0) FROM production_material_scrap_line sl
             JOIN production_material_scrap sh ON sh.id=sl.scrap_id AND sh.status='AUDITED'
             JOIN production_material_issue_line il ON il.id=sl.source_issue_line_id AND il.issue_id=sh.source_issue_id
             JOIN production_material_issue ih ON ih.id=il.issue_id AND ih.status='AUDITED'
             WHERE ih.task_id=%1$s.task_id AND il.line_no=%1$s.line_no AND il.product_id=%1$s.product_id)
            """.formatted(snapshot);
    }

    public static String scrapSql(String task) {
        return """
            (SELECT coalesce(sum(ol.scrap_qty),0) FROM production_completion oh
             JOIN production_completion_line ol ON ol.completion_id=oh.id
             WHERE oh.task_id=%s.id AND oh.status='AUDITED' AND ol.is_final_scrap_output)
            """.formatted(task);
    }

    public static String unissuedSql(String s) {
        return ORDINARY_REMAINING.replace("s.",s+".");
    }

    public static String outputSql(String t) {
        return """
            trim_scale(%1$s.completed_qty)::text AS "goodQty", trim_scale(outp.scrap)::text AS "scrapQty",
            trim_scale(%1$s.completed_qty+outp.scrap)::text AS "processedQty",
            trim_scale(greatest(%1$s.qty-%1$s.completed_qty-outp.scrap,0))::text AS "reportableRemaining",
            trim_scale(outp.pending)::text AS "pendingReplenishQty"
            """.formatted(t);
    }

    public static String outputJoin(String t) {
        return """
            CROSS JOIN LATERAL (
                SELECT coalesce(sum(l.scrap_qty),0) scrap,
                       coalesce(sum(greatest(l.scrap_qty-coalesce((
                           SELECT sum(r.qty) FROM production_task r
                           WHERE r.source_scrap_completion_line_id=l.id AND r.status<>'VOID'),0),0)),0) pending
                FROM production_completion h JOIN production_completion_line l ON l.completion_id=h.id
                WHERE h.task_id=%s.id AND h.status='AUDITED' AND l.is_final_scrap_output
            ) outp
            """.formatted(t);
    }

    public static String materialJoin() {
        return """
            CROSS JOIN LATERAL (SELECT %s AS loss) losses
            CROSS JOIN LATERAL (SELECT %s AS unissued,
                greatest(s.required_qty-s.issued_qty+losses.loss,0) AS shortage,
                s.issued_qty-s.reconciled_qty-losses.loss AS surplus) metrics
            """.formatted(lossSql("s"),unissuedSql("s"));
    }

    static void checkBalance(TenantJdbc db, Object taskId, boolean closing) {
        String comparison=closing?"<>":"<";
        if (Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_material_snapshot s
              JOIN production_task t ON t.id=s.task_id
              CROSS JOIN LATERAL (SELECT %s AS loss) x
              WHERE s.task_id=?::uuid AND s.issue_strategy<>'COMMON'
                AND (s.issued_qty %s s.reconciled_qty + x.loss
                  OR (s.issued_qty-x.loss)*t.qty < s.required_qty*(t.completed_qty+%s)))
            """.formatted(lossSql("s"),comparison,scrapSql("t")),Boolean.class,taskId)))
            throw conflict(closing?"请逐行核清领料、耗用及材料损失后关单":"独立材料损失超过未核销净领料");
    }

    public record Decision(long version, BigDecimal limit) {}

    public Decision assertCompletionDelta(Object taskId, BigDecimal delta) {
        com.bld.erp.shared.application.QuantityTolerance.lockPolicy(jdbc);
        jdbc.queryForList("""
            SELECT p.id FROM md_product p JOIN production_task t ON t.product_id=p.id
            WHERE t.id=?::uuid FOR SHARE OF p
            """,taskId);
        var state = state(taskId);
        var candidate = state.completed().add(delta);
        if (candidate.signum() < 0 || delta.signum()>0 && candidate.compareTo(state.decision().limit()) > 0)
            throw conflict("完工数量不能小于0或超过任务允许数量");
        for (var material : state.materials().values()) {
            // Cross multiplication is exact; task.issued_qty is only a rounded display aggregate.
            if (material.issued().subtract(material.loss()).multiply(state.qty()).compareTo(material.required().multiply(candidate)) < 0)
                throw conflict("完工套数不能超过净已领材料可支持的套数，请先审核生产领料单");
        }
        return new Decision(state.decision().version(),supportedLimit(state));
    }

    record KitLine(BigDecimal required, BigDecimal issued) {}

    // Multiply both sides by Q. Compare the exact line deficits before any rounding.
    static BigDecimal supportedByStock(BigDecimal task, List<KitLine> lines, BigDecimal stock) {
        var low = java.math.BigInteger.ZERO;
        var high = task.movePointRight(4).toBigIntegerExact();
        var budget = stock.multiply(task);
        while (low.compareTo(high) < 0) {
            var mid = low.add(high).add(java.math.BigInteger.ONE).shiftRight(1);
            var output = new BigDecimal(mid, 4);
            var needed = BigDecimal.ZERO;
            for (var line : lines) {
                var deficit = line.required().multiply(output).subtract(line.issued().multiply(task));
                if (deficit.signum() > 0) needed = needed.add(deficit);
                if (needed.compareTo(budget) > 0) break;
            }
            if (needed.compareTo(budget) <= 0) low = mid;
            else high = mid.subtract(java.math.BigInteger.ONE);
        }
        return new BigDecimal(low, 4);
    }

    public BigDecimal defaultCompletionQty(Object taskId) {
        var state = state(taskId);
        var available = supportedLimit(state).min(state.qty());
        return available.subtract(state.completed()).max(BigDecimal.ZERO).setScale(4, RoundingMode.FLOOR);
    }

    private static BigDecimal supportedLimit(TaskState state) {
        var available = state.decision().limit();
        for (var material : state.materials().values()) {
            if (material.required().signum() > 0)
                // Count complete ten-thousandths of a set, then restore the execution scale.
                available = available.min(new BigDecimal(BomQuantityPolicy.supported(
                    material.issued().subtract(material.loss()), state.qty().movePointRight(4), material.required()), 4));
        }
        return available;
    }

    public void assertMaterialDeltas(Object taskId, List<MaterialDelta> deltas) {
        check(state(taskId), deltas, BigDecimal.ZERO);
    }

    private void check(TaskState state, List<MaterialDelta> deltas, BigDecimal capDelta) {
        var grouped = new LinkedHashMap<Integer, BigDecimal>();
        for (var delta : deltas) {
            var material = state.materials().get(delta.lineNo());
            if (material == null || !material.productId().equals(delta.productId()))
                throw conflict("来源材料与生产任务冻结快照不一致，不能调整净已领量");
            grouped.merge(delta.lineNo(), delta.qty(), BigDecimal::add);
        }
        for (var entry : grouped.entrySet()) {
            var material = state.materials().get(entry.getKey());
            var candidate = material.issued().add(entry.getValue());
            if (candidate.precision()-candidate.scale()>14) throw conflict("净实领数量超出可存储范围");
            if (candidate.signum() < 0 || candidate.compareTo(material.required().add(material.cap()).add(capDelta)) > 0)
                throw conflict("调整后任务净已领量不能小于0或超过冻结需领量与核准补料上限之和；退料后再次领料须先处理后续领料");
            if (candidate.subtract(material.loss()).compareTo(material.reconciled().max(minimumRetained(material.required(), state.completed(), state.qty()))) < 0)
                throw conflict("退料或领料逆向后净已领量不足以保留已审核完工用料");
        }
    }

    /** Source-specific returns restore only the bucket of their original audited issue. Alias s is a snapshot. */
    public static final String ORDINARY_REMAINING = """
        GREATEST(s.required_qty - CASE WHEN EXISTS(SELECT FROM production_task_parent_line pl
                WHERE pl.id=s.task_id AND pl.managed) THEN coalesce((
            SELECT sum(il.qty-coalesce((SELECT sum(rl.qty) FROM production_material_return_line rl
                JOIN production_material_return rh ON rh.id=rl.return_id
                WHERE rl.source_issue_line_id=il.id AND rh.source_issue_id=ih.id AND rh.status='AUDITED'),0))
            FROM production_material_issue ih JOIN production_material_issue_line il ON il.issue_id=ih.id
            WHERE ih.task_id=s.task_id AND ih.status='AUDITED' AND ih.issue_type='MANUAL' AND il.line_no=s.line_no
        ),0) ELSE s.issued_qty END,0)
        """;

    // SQL aliases h and l denote the audited issue header and its single supplement line.
    static final String SUPPLEMENT_CAP = """
            sum(CASE WHEN h.issue_type='SUPPLEMENT' THEN
                    CASE WHEN h.red_source_bill_id IS NULL THEN h.approved_supplement_limit ELSE -h.approved_supplement_limit END
                    ELSE 0 END)
            """;

    public void assertIssueDelta(Object issueId, Object taskId, BigDecimal sign) {
        var rows = jdbc.queryForList("""
            SELECT l.line_no,l.product_id::text AS product_id,l.qty,h.issue_type,h.supplement_reason,
                   h.approved_supplement_limit,h.red_source_bill_id,
                   s.issue_strategy='ISSUE' AND s.id IS NOT NULL AND (s.issue_warehouse_id=l.warehouse_id OR
                       (s.issue_warehouse_id IS NULL AND h.issue_type='MANUAL'))
                   AND s.product_unit_snapshot IS NOT DISTINCT FROM l.product_unit_snapshot
                   AND (h.issue_type='MANUAL' OR nullif(btrim(s.product_unit_snapshot),'') IS NOT NULL)
                   AND ((h.red_source_bill_id IS NULL AND l.qty>0) OR (l.qty<0 AND
                     EXISTS (SELECT FROM production_material_issue original WHERE original.id=h.red_source_bill_id
                       AND original.task_id=h.task_id AND original.status='AUDITED' AND original.issue_type=h.issue_type
                       AND original.approved_supplement_limit IS NOT DISTINCT FROM h.approved_supplement_limit
                       AND EXISTS (SELECT FROM production_material_issue_line src WHERE src.issue_id=original.id
                         AND src.line_no=l.line_no AND src.product_id=l.product_id AND src.warehouse_id=l.warehouse_id
                         AND src.qty=-l.qty)))) AS matches
            FROM production_material_issue_line l JOIN production_material_issue h ON h.id=l.issue_id
            LEFT JOIN production_task_material_snapshot s ON s.task_id=h.task_id AND s.line_no=l.line_no AND s.product_id=l.product_id
            WHERE l.issue_id=?::uuid AND h.task_id=?::uuid ORDER BY l.line_no
            """, issueId,taskId);
        if (rows.isEmpty() || rows.stream().anyMatch(r -> !Boolean.TRUE.equals(r.get("matches"))))
            throw conflict("领料物料、仓库或单位与任务冻结快照不一致");
        var head=rows.getFirst();
        var cap=BigDecimal.ZERO;
        if ("SUPPLEMENT".equals(head.get("issue_type"))) {
            var limit=(BigDecimal)head.get("approved_supplement_limit");
            if (rows.size()!=1 || limit==null || limit.signum()<=0 ||
                    com.bld.erp.shared.application.OperationReason.clean((String)head.get("supplement_reason")).isEmpty())
                throw conflict("称重补料仅允许单行，须填写补料原因和正数核准上限");
            cap=limit.multiply(sign);
            if (head.get("red_source_bill_id")!=null) cap=cap.negate();
        } else if (!"MANUAL".equals(head.get("issue_type"))) throw conflict("不支持该领料方式");
        if (managed(jdbc,taskId)) {
            if (cap.signum()!=0 && cap.abs().compareTo(((BigDecimal)head.get("qty")).abs())!=0)
                throw conflict("报废补领的核准量必须等于本次实领量");
            var deltas=new LinkedHashMap<Integer,BigDecimal>();
            for (var row:rows) deltas.merge(((Number)row.get("line_no")).intValue(),
                ((BigDecimal)row.get("qty")).multiply(sign),BigDecimal::add);
            checkReplacement(jdbc,taskId,deltas,cap.signum()!=0);
        }
        check(state(taskId), rows.stream().map(row -> new MaterialDelta(
            ((Number) row.get("line_no")).intValue(), String.valueOf(row.get("product_id")),
            ((BigDecimal) row.get("qty")).multiply(sign))).toList(),cap);
    }

    private static boolean managed(TenantJdbc db,Object taskId) {
        return Boolean.TRUE.equals(db.queryForObject(
            "SELECT managed FROM production_task_parent_line WHERE id=?::uuid",Boolean.class,taskId));
    }

    // Keep source-specific returns in their original bucket. A return of ordinary
    // material never replenishes the replacement allowance, or vice versa.
    static void checkReplacement(TenantJdbc db,Object taskId) {
        if (managed(db,taskId)) checkReplacement(db,taskId,Map.of(),false);
    }

    private static void checkReplacement(TenantJdbc db,Object taskId,Map<Integer,BigDecimal> deltas,boolean replacement) {
        for (var row:db.queryForList("""
            WITH movement AS (
                SELECT l.line_no,h.issue_type,l.qty-coalesce((
                    SELECT sum(r.qty) FROM production_material_return_line r
                    JOIN production_material_return d ON d.id=r.return_id
                    WHERE r.source_issue_line_id=l.id AND d.source_issue_id=h.id AND d.status='AUDITED'),0) qty
                FROM production_material_issue h JOIN production_material_issue_line l ON l.issue_id=h.id
                WHERE h.task_id=?::uuid AND h.status='AUDITED'
            )
            SELECT s.line_no,s.required_qty,%s AS loss,
                coalesce(sum(m.qty) FILTER(WHERE m.issue_type='SUPPLEMENT'),0) AS supplement,
                coalesce(sum(m.qty) FILTER(WHERE m.issue_type='MANUAL'),0) AS ordinary
            FROM production_task_material_snapshot s LEFT JOIN movement m ON m.line_no=s.line_no
            WHERE s.parent_line_id=?::uuid AND s.issue_strategy='ISSUE' GROUP BY s.id
            """.formatted(lossSql("s")),taskId,taskId)) {
            var delta=deltas.getOrDefault(row.get("line_no"),BigDecimal.ZERO);
            var ordinary=(BigDecimal)row.get("ordinary");
            var supplement=(BigDecimal)row.get("supplement");
            if (replacement) supplement=supplement.add(delta); else ordinary=ordinary.add(delta);
            if (!com.bld.erp.production.multiparent.ParentLineBalance.withinLimits(
                    ordinary,supplement,(BigDecimal)row.get("required_qty"),(BigDecimal)row.get("loss")))
                throw conflict("普通净领不能超过应领量，补料净领不能超过本母件行已审核的子件报废量");
        }
    }

    // Each approved line owns its exact rounded increment. Undo uses that frozen increment,
    // even if a different completion has subsequently posted.
    public void reconcile(Map<String,Object> head, boolean reverse) {
        var taskId=head.get("taskId");
        var state=state(taskId);
        boolean red=head.get("redSourceBillId")!=null;
        var divisor=BomQuantityPolicy.of(state.qty());
        var reciprocal=new BomQuantityPolicy.Fraction(divisor.denominator(),divisor.numerator());
        var completed=state.completed();
        // An older completion may have no detail. Do not retroactively charge its consumption.
        var legacyCompleted=jdbc.queryForObject("""
            SELECT coalesce(sum(l.qty),0) FROM production_completion c JOIN production_completion_line l ON l.completion_id=c.id
                WHERE c.task_id=?::uuid AND c.status='AUDITED' AND l.consumption_detail IS NULL
            """,BigDecimal.class,taskId);
        if (legacyCompleted == null || legacyCompleted.signum() < 0) {
            throw conflict("历史完工核销记录状态不合法");
        }
        var allocated=new LinkedHashMap<Object,BigDecimal>();
        var lines=jdbc.queryForList("""
            SELECT l.id,l.qty,l.scrap_qty,CASE WHEN h.red_source_bill_id IS NULL THEN l.consumption_detail
                ELSE original.consumption_detail END AS frozen
            FROM production_completion_line l JOIN production_completion h ON h.id=l.completion_id
            LEFT JOIN production_completion_line original ON original.completion_id=h.red_source_bill_id AND original.line_no=l.line_no
            WHERE l.completion_id=?::uuid ORDER BY l.line_no FOR UPDATE OF l
            """,head.get("id"));
        if (lines.isEmpty()) throw conflict("完工分录缺失");
        for (var line:lines) {
            var afterGood=completed.add((BigDecimal)line.get("qty"));
            var next=afterGood.add((BigDecimal)line.get("scrap_qty"));
            if (reverse || red) {
                if (line.get("frozen")==null) continue; // pre-reconciliation history
                int changed=jdbc.update("""
                    UPDATE production_task_material_snapshot s SET reconciled_qty=s.reconciled_qty+d.amount
                    FROM (SELECT (v->>'snapshotId')::uuid AS id,(v->>'consumedQty')::numeric * ? AS amount
                        FROM jsonb_array_elements(?::jsonb->'materials') v) d
                    WHERE s.task_id=?::uuid AND s.issue_strategy='ISSUE' AND s.id=d.id AND s.reconciled_qty+d.amount BETWEEN 0 AND s.issued_qty-%s
                    """.formatted(lossSql("s")),reverse && red?1:-1,line.get("frozen").toString(),taskId);
                if (changed!=state.materials().size()) throw conflict("原完工核销明细与任务不一致");
                if (!reverse) jdbc.update("UPDATE production_completion_line SET consumption_detail=?::jsonb WHERE id=?",
                    line.get("frozen").toString(),line.get("id"));
            } else {
                var items=new java.util.ArrayList<Map<String,String>>();
                for (var material:state.materials().values()) {
                    var rate=BomQuantityPolicy.of(material.required()).times(reciprocal);
                    var accrued=rate.times(BomQuantityPolicy.of(next));
                    // Absorb prior rounding carry, excluding the signed historical baseline.
                    var baseline=rate.times(BomQuantityPolicy.of(legacyCompleted)).display();
                    var prior=allocated.getOrDefault(material.id(),material.reconciled());
                    var amount=accrued.display().subtract(baseline).subtract(prior).max(BigDecimal.ZERO);
                    var good=rate.times(BomQuantityPolicy.of(afterGood)).display()
                        .subtract(baseline).subtract(prior).max(BigDecimal.ZERO).min(amount);
                    if (prior.add(amount).add(material.loss()).compareTo(material.issued())>0)
                        throw conflict("扣减材料损失后净领料不足");
                    allocated.put(material.id(),prior.add(amount));
                    if (jdbc.update("""
                        UPDATE production_task_material_snapshot SET reconciled_qty=reconciled_qty+?
                        WHERE id=? AND reconciled_qty+? <= issued_qty
                        """,amount,material.id(),amount)!=1) throw conflict("净实领不足以核销本次完工");
                    items.add(Map.of("snapshotId",material.id().toString(),"productId",material.productId(),
                        "warehouseId",material.warehouse(),"unit",material.unit(),"requiredQty",material.required().toPlainString(),
                        "goodConsumed",good.toPlainString(),"scrapConsumed",amount.subtract(good).toPlainString(),
                        "consumedQty",amount.toPlainString()));
                }
                try {
                    var detail=JSON.writeValueAsString(Map.of("schemaVersion",2,"calculation","FROZEN_CUMULATIVE_V2",
                        "goodQty",line.get("qty").toString(),"scrapQty",line.get("scrap_qty").toString(),
                        "taskId",taskId,"taskQty",state.qty().toPlainString(),"before",completed.toPlainString(),
                        "after",next.toPlainString(),"materials",items));
                    jdbc.update("UPDATE production_completion_line SET consumption_detail=?::jsonb WHERE id=?",detail,line.get("id"));
                } catch (com.fasterxml.jackson.core.JsonProcessingException e) { throw conflict("完工核销明细无法保存"); }
            }
            completed=next;
        }
        checkBalance(jdbc,taskId,false);
    }
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON=new com.fasterxml.jackson.databind.ObjectMapper();

    private TaskState state(Object taskId) {
        var tasks = jdbc.queryForList("""
            SELECT t.qty,t.completed_qty+%s AS completed_qty, bp.version, %s AS current_limit,
                   CASE WHEN t.completion_policy_version IS NOT NULL THEN t.completion_limit END AS previous_limit
            FROM production_task t JOIN md_product product ON product.id=t.product_id
            CROSS JOIN sys_business_params bp WHERE t.id=?::uuid
            """.formatted(scrapSql("t"),com.bld.erp.shared.application.QuantityTolerance.PRODUCTION),taskId);
        if (tasks.isEmpty()) throw conflict("生产任务不存在");
        var task = tasks.getFirst();
        var qty = (BigDecimal) task.get("qty");
        var completed = (BigDecimal) task.get("completed_qty");
        if (qty == null || qty.signum() <= 0 || completed == null || completed.signum() < 0 || completed.compareTo(qty) > 0
                && (task.get("previous_limit")==null || completed.compareTo((BigDecimal)task.get("previous_limit"))>0))
            throw conflict("生产任务数量状态不合法，不能调整用料或完工");
        var materials = new LinkedHashMap<Integer, Material>();
        for (var row : jdbc.queryForList("""
            WITH issued AS (
                SELECT l.line_no,sum(l.qty) AS net,
                    bool_and(h.issue_type IN ('MANUAL','SUPPLEMENT') AND m.product_id=l.product_id
                        AND (m.issue_warehouse_id IS NULL OR m.issue_warehouse_id=l.warehouse_id)
                        AND m.product_unit_snapshot IS NOT DISTINCT FROM l.product_unit_snapshot) AS matching,
                    %s AS cap
                FROM production_material_issue h JOIN production_material_issue_line l ON h.id=l.issue_id
                JOIN production_task_material_snapshot m ON m.task_id=h.task_id AND m.line_no=l.line_no
                WHERE h.task_id=?::uuid AND h.status='AUDITED' GROUP BY l.line_no
            ), returned AS (
                SELECT l.source_line_no,sum(l.qty) AS qty,
                    bool_and(original.id IS NOT NULL AND original.product_id=l.product_id AND original.warehouse_id=l.warehouse_id
                        AND original.product_unit_snapshot IS NOT DISTINCT FROM l.product_unit_snapshot) AS matching
                FROM production_material_return h
                JOIN production_material_return_line l ON l.return_id=h.id
                JOIN production_material_issue i ON i.id=h.source_issue_id
                LEFT JOIN production_material_issue_line original ON original.id=l.source_issue_line_id
                    AND original.issue_id=h.source_issue_id AND original.line_no=l.source_line_no
                WHERE i.task_id=?::uuid AND h.status='AUDITED' GROUP BY l.source_line_no
            )
            SELECT s.id,s.line_no,s.product_id::text AS product_id,s.required_qty,s.issued_qty,s.reconciled_qty,
                s.issue_warehouse_id,s.product_unit_snapshot,%s AS loss,coalesce(i.cap,0) AS cap,
                coalesce(i.net,0)-coalesce(r.qty,0) AS net,i.matching IS NOT FALSE AND r.matching IS NOT FALSE AS matching
            FROM production_task_material_snapshot s LEFT JOIN issued i ON i.line_no=s.line_no
            LEFT JOIN returned r ON r.source_line_no=s.line_no WHERE s.task_id=?::uuid AND s.issue_strategy='ISSUE' ORDER BY s.line_no
            """.formatted(SUPPLEMENT_CAP,lossSql("s")), taskId,taskId,taskId)) {
            var required = (BigDecimal) row.get("required_qty");
            var issued = (BigDecimal) row.get("issued_qty");
            var loss=(BigDecimal)row.get("loss");
            var cap=(BigDecimal)row.get("cap");
            var reconciled=(BigDecimal)row.get("reconciled_qty");
            if (!Boolean.TRUE.equals(row.get("matching")) || required == null || required.signum() < 0 || issued == null || issued.signum() < 0
                || issued.compareTo((BigDecimal)row.get("net"))!=0 || cap.signum()<0 || issued.subtract(loss).compareTo(reconciled)<0
                || issued.compareTo(required.add(cap)) > 0 || issued.subtract(loss).multiply(qty).compareTo(required.multiply(completed)) < 0)
                throw conflict("生产任务冻结用料或净已领数量状态不合法");
            materials.put(((Number) row.get("line_no")).intValue(),
                new Material(String.valueOf(row.get("product_id")), required, issued,cap,reconciled,loss,row.get("id"),
                    java.util.Objects.toString(row.get("issue_warehouse_id"),""),java.util.Objects.toString(row.get("product_unit_snapshot"),"")));
        }
        if (materials.values().stream().noneMatch(m -> m.required().signum()>0)) throw conflict("生产任务无主料或缺少冻结用料快照");
        return new TaskState(qty, completed, materials,
            new Decision((Long)task.get("version"),(BigDecimal)task.get("current_limit")));
    }

    public record MaterialDelta(int lineNo, String productId, BigDecimal qty) { }
    private record Material(String productId, BigDecimal required, BigDecimal issued, BigDecimal cap,
                            BigDecimal reconciled, BigDecimal loss,Object id,String warehouse,String unit) { }
    private record TaskState(BigDecimal qty, BigDecimal completed, Map<Integer, Material> materials, Decision decision) { }
    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
}
