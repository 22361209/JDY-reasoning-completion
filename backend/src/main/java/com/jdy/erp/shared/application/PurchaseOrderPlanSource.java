package com.jdy.erp.shared.application;

import java.math.BigDecimal;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

/** Plan identity shared by order writes and the generic draft deletion path. */
public record PurchaseOrderPlanSource(String planId, String lineId, String planNo, Integer lineNo,
                                      String supplierId, String productId, BigDecimal qty) {
    public PurchaseOrderPlanSource {
        if (planId == null || lineId == null || planNo == null || planNo.isBlank() || lineNo == null || lineNo <= 0) {
            throw conflict("采购计划来源必须同时填写计划 ID、行 ID、计划号和行号");
        }
        planId = canonicalId(planId);
        lineId = canonicalId(lineId);
    }

    private static String canonicalId(String id) {
        try {
            var canonical = UUID.fromString(id).toString();
            if (canonical.equalsIgnoreCase(id)) return canonical;
        } catch (IllegalArgumentException ignored) {
            // Malformed user input is a source conflict, not a PostgreSQL cast failure.
        }
        throw conflict("采购计划来源标识无效");
    }

    /** The caller owns the order header lock. Inspect every line before replacing or deleting it. */
    public static List<PurchaseOrderPlanSource> stored(JdbcTemplate db, String billNo) {
        return db.query("""
            SELECT l.source_purchase_plan_id, l.source_purchase_plan_line_id,
                   l.source_purchase_plan_no, l.source_purchase_plan_line_no,
                   h.supplier_id, l.product_id, l.qty
            FROM purchase_order h JOIN purchase_order_line l ON l.order_id=h.id
            WHERE h.bill_no=? AND (l.source_purchase_plan_id IS NOT NULL
                OR l.source_purchase_plan_line_id IS NOT NULL OR l.source_purchase_plan_no IS NOT NULL
                OR l.source_purchase_plan_line_no IS NOT NULL)
            ORDER BY l.id FOR UPDATE OF l
            """, (rs, index) -> new PurchaseOrderPlanSource(rs.getString(1),rs.getString(2),rs.getString(3),
                rs.getObject(4,Integer.class),rs.getString(5),rs.getString(6),rs.getBigDecimal(7)), billNo);
    }

    public static void lock(JdbcTemplate db, List<PurchaseOrderPlanSource> sources) {
        for (var source : sources.stream().sorted(Comparator.comparing(PurchaseOrderPlanSource::planNo)
                .thenComparingInt(PurchaseOrderPlanSource::lineNo)).toList()) {
            var rows = db.queryForList("""
                SELECT l.id FROM purchase_plan p JOIN purchase_plan_line l ON l.plan_id=p.id
                WHERE p.id=?::uuid AND p.bill_no=? AND l.id=?::uuid AND l.line_no=?
                  AND p.supplier_id=?::uuid AND l.product_id=?::uuid
                FOR UPDATE OF p,l
                """, source.planId(), source.planNo(), source.lineId(), source.lineNo(),
                source.supplierId(), source.productId());
            if (rows.size() != 1) throw conflict("采购计划来源、供应商或物料不一致");
        }
    }

    private static ResponseStatusException conflict(String reason) {
        return new ResponseStatusException(HttpStatus.CONFLICT, reason);
    }
}
