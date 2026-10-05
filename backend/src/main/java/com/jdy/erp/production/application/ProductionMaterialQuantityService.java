package com.jdy.erp.production.application;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Frozen task material quantities. Mutating callers hold their document lock, then the task lock. */
@Service
public class ProductionMaterialQuantityService {
    private final JdbcTemplate jdbc;

    public ProductionMaterialQuantityService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public void lockExecutableTask(Object taskId) {
        var rows = jdbc.queryForList("""
            SELECT id FROM production_task WHERE id=?::uuid AND status='AUDITED'
                AND close_status='OPEN' AND frozen_status='NORMAL' FOR UPDATE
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

    public void assertCompletionDelta(Object taskId, BigDecimal delta) {
        var state = state(taskId);
        var candidate = state.completed().add(delta);
        if (candidate.signum() < 0 || candidate.compareTo(state.qty()) > 0)
            throw conflict("完工数量不能小于0或超过任务数量");
        for (var material : state.materials().values()) {
            // Cross multiplication is exact; task.issued_qty is only a rounded display aggregate.
            if (material.issued().multiply(state.qty()).compareTo(material.required().multiply(candidate)) < 0)
                throw conflict("完工套数不能超过净已领材料可支持的套数，请先审核生产领料单");
        }
    }

    public BigDecimal remainingCompletableQty(Object taskId) {
        var state = state(taskId);
        var available = state.qty();
        for (var material : state.materials().values()) {
            if (material.required().signum() > 0)
                available = available.min(material.issued().multiply(state.qty()).divide(material.required(), 4, RoundingMode.FLOOR));
        }
        return available.subtract(state.completed()).max(BigDecimal.ZERO).setScale(4, RoundingMode.FLOOR);
    }

    public void assertMaterialDeltas(Object taskId, List<MaterialDelta> deltas) {
        var state = state(taskId);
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
            if (candidate.signum() < 0 || candidate.compareTo(material.required()) > 0)
                throw conflict("调整后任务净已领量不能小于0或超过冻结需领量；退料后再次领料须先处理后续领料");
            if (candidate.compareTo(minimumRetained(material.required(), state.completed(), state.qty())) < 0)
                throw conflict("退料或领料逆向后净已领量不足以保留已审核完工用料");
        }
    }

    public void assertIssueDelta(Object issueId, Object taskId, BigDecimal sign) {
        var rows = jdbc.queryForList("""
            SELECT line_no, product_id::text AS product_id, qty
            FROM production_material_issue_line WHERE issue_id=?::uuid ORDER BY line_no
            """, issueId);
        if (rows.isEmpty()) throw conflict("生产领料单缺少来源分录");
        assertMaterialDeltas(taskId, rows.stream().map(row -> new MaterialDelta(
            ((Number) row.get("line_no")).intValue(), String.valueOf(row.get("product_id")),
            ((BigDecimal) row.get("qty")).multiply(sign))).toList());
    }

    private TaskState state(Object taskId) {
        var tasks = jdbc.queryForList("SELECT qty,completed_qty FROM production_task WHERE id=?::uuid", taskId);
        if (tasks.isEmpty()) throw conflict("生产任务不存在");
        var task = tasks.getFirst();
        var qty = (BigDecimal) task.get("qty");
        var completed = (BigDecimal) task.get("completed_qty");
        if (qty == null || qty.signum() <= 0 || completed == null || completed.signum() < 0 || completed.compareTo(qty) > 0)
            throw conflict("生产任务数量状态不合法，不能调整用料或完工");
        var materials = new LinkedHashMap<Integer, Material>();
        for (var row : jdbc.queryForList("""
            SELECT line_no,product_id::text AS product_id,required_qty,issued_qty
            FROM production_task_material_snapshot WHERE task_id=?::uuid ORDER BY line_no
            """, taskId)) {
            var required = (BigDecimal) row.get("required_qty");
            var issued = (BigDecimal) row.get("issued_qty");
            if (required == null || required.signum() < 0 || issued == null || issued.signum() < 0
                || issued.compareTo(required) > 0 || issued.multiply(qty).compareTo(required.multiply(completed)) < 0)
                throw conflict("生产任务冻结用料或净已领数量状态不合法");
            materials.put(((Number) row.get("line_no")).intValue(),
                new Material(String.valueOf(row.get("product_id")), required, issued));
        }
        if (materials.isEmpty()) throw conflict("生产任务缺少冻结用料快照");
        return new TaskState(qty, completed, materials);
    }

    public record MaterialDelta(int lineNo, String productId, BigDecimal qty) { }
    private record Material(String productId, BigDecimal required, BigDecimal issued) { }
    private record TaskState(BigDecimal qty, BigDecimal completed, Map<Integer, Material> materials) { }
    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
}
