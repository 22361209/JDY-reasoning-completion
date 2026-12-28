package com.bld.erp.shared.application;

import java.math.BigDecimal;
import java.util.Map;
import java.util.List;
import java.util.HashSet;
import java.util.function.Function;
import java.util.UUID;

import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductSnapshotService {
    public enum Capability {
        PURCHASE("is_purchase", "可采购"), SALE("is_sale", "可销售"),
        INVENTORY("is_inventory", "可库存"), PRODUCE("is_produce", "可自制"),
        SUBCONTRACT("is_subcontract", "可委外"), BOM_PARENT("is_produce", "可自制或可委外");

        private final String column;
        private final String label;

        Capability(String column, String label) {
            this.column = column;
            this.label = label;
        }
    }

    // Only application-owned identifiers may enter the dynamic bill query.
    private static final Map<String, String> BILL_LINE_OWNERS = Map.ofEntries(
        Map.entry("sales_quote", "quote_id"), Map.entry("sales_order", "order_id"),
        Map.entry("delivery_notice", "bill_id"), Map.entry("sales_out", "bill_id"),
        Map.entry("purchase_order", "order_id"), Map.entry("purchase_in", "bill_id"),
        Map.entry("production_plan", "plan_id"), Map.entry("purchase_requisition", "requisition_id"), Map.entry("purchase_plan", "plan_id"),
        Map.entry("other_stock_in", "bill_id"), Map.entry("other_stock_out", "bill_id"),
        Map.entry("stock_transfer", "bill_id"), Map.entry("stock_count", "bill_id"),
        Map.entry("stock_count_gain", "bill_id"), Map.entry("stock_count_loss", "bill_id"),
        Map.entry("production_material_issue", "issue_id"), Map.entry("production_completion", "completion_id")
    );

    private final TenantJdbc jdbcTemplate;

    public ProductSnapshotService(TenantJdbc jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public ProductSnapshot resolve(String productId, String productCode, String label) {
        return resolve(productId, productCode, label, false);
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public ProductSnapshot resolveForReference(String productId, String productCode, String label) {
        return resolve(productId, productCode, label, true);
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public ProductSnapshot resolveForReference(String productId, String productCode, String label, Capability... required) {
        return resolve(productId, productCode, label, true, required);
    }

    /** Resolve both identity forms in one ordered statement, without reordering document lines.
     * A missing key must fail here, before a later lookup can discover a newly inserted row. */
    @TenantTransactional(propagation = Propagation.MANDATORY)
    public <T> void lockReferences(List<T> lines, Function<T,String> id, Function<T,String> code) {
        var ids = new HashSet<UUID>();
        var codes = new HashSet<String>();
        for (var line : lines) {
            if (line == null) continue; // The document owns empty-line validation.
            var value = id.apply(line);
            if (value != null && !value.isBlank()) {
                try { ids.add(UUID.fromString(value.trim())); }
                catch (IllegalArgumentException invalid) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "商品UUID格式不正确");
                }
            } else {
                var key = code.apply(line);
                if (key != null && !key.isBlank()) codes.add(key.trim());
            }
        }
        if (ids.isEmpty() && codes.isEmpty()) return;
        var rows = jdbcTemplate.queryForList("""
            SELECT id, code FROM md_product
            WHERE id = ANY(?::uuid[]) OR code = ANY(?::text[])
            ORDER BY id ASC FOR SHARE
            """, ids.toArray(UUID[]::new), codes.toArray(String[]::new));
        for (var row : rows) {
            ids.remove(row.get("id"));
            codes.remove(row.get("code"));
        }
        if (!ids.isEmpty() || !codes.isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "商品不存在、未审核或已禁用");
    }

    @TenantTransactional(propagation = Propagation.MANDATORY)
    public List<Map<String,Object>> lockPostingLines(List<Map<String,Object>> lines) {
        lockReferences(lines, row -> null, row -> (String)row.get("productCode"));
        return lines;
    }

    /** Lock the draft header before reading its replaceable lines. Never rewrite snapshots. */
    @TenantTransactional(propagation = Propagation.MANDATORY)
    public void requireForBill(BillLifecycleTarget target, String billNo, Capability... required) {
        if (target == null || !BILL_LINE_OWNERS.containsKey(target.headerTable())
            || !(target.headerTable() + "_line").equals(target.lineTable())
            || !BILL_LINE_OWNERS.get(target.headerTable()).equals(target.lineOwnerColumn())) {
            throw new IllegalArgumentException("Unsupported material capability bill target");
        }
        var headers = jdbcTemplate.queryForList("SELECT id::text AS id FROM " + target.headerTable()
            + " WHERE bill_no = ? FOR UPDATE", billNo);
        if (headers.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        }
        var productIds = jdbcTemplate.queryForList("SELECT DISTINCT product_id::text AS id FROM "
            + target.lineTable() + " WHERE " + target.lineOwnerColumn() + " = ?::uuid ORDER BY id",
            headers.get(0).get("id"));
        lockReferences(productIds, row -> (String)row.get("id"), row -> null);
        for (var row : productIds) {
            resolve(String.valueOf(row.get("id")), null, "单据物料", true, required);
        }
    }

    private ProductSnapshot resolve(String productId, String productCode, String label,
                                    boolean lockForReference, Capability... required) {
        String field;
        String value;
        if (productId != null && !productId.isBlank()) {
            value = productId.trim();
            try {
                UUID.fromString(value);
            } catch (IllegalArgumentException ex) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "UUID格式不正确");
            }
            field = "id = ?::uuid";
        } else {
            if (productCode == null || productCode.isBlank()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能为空");
            }
            value = productCode.trim();
            field = "code = ?";
        }
        // SHARE also conflicts with non-key capability updates. KEY SHARE remains the legacy
        // reference contract for source-based reverse operations, which do not require new flags.
        var lock = !lockForReference ? "" : required.length == 0 ? " FOR KEY SHARE" : " FOR SHARE";
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id, code, name, COALESCE(spec, '') AS spec,
                   COALESCE(unit, '') AS unit, net_weight AS "netWeight", gross_weight AS "grossWeight",
                   is_purchase, is_sale, is_inventory, is_produce, is_subcontract
            FROM md_product
            WHERE %s AND enabled = TRUE AND audit_status = 'AUDITED'
            """.formatted(field) + lock, value);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不存在、未审核或已禁用");
        }
        var row = rows.get(0);
        for (var capability : required) {
            if (capability == Capability.BOM_PARENT && !Boolean.TRUE.equals(row.get("is_produce"))) {
                if (Boolean.TRUE.equals(row.get("is_subcontract"))) continue;
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "母件“" + row.get("code") + "”需启用“可自制”或“可委外”才能建立 BOM");
            }
            if (!Boolean.TRUE.equals(row.get(capability.column))) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    label + "“" + row.get("code") + "”未启用“" + capability.label + "”，不能用于此业务");
            }
        }
        return new ProductSnapshot(String.valueOf(row.get("id")), String.valueOf(row.get("code")),
            String.valueOf(row.get("name")), String.valueOf(row.get("spec")), String.valueOf(row.get("unit")),
            decimal(row.get("netWeight")), decimal(row.get("grossWeight")));
    }

    public ProductSnapshot byId(String productId, String label) {
        return resolve(productId, null, label, false);
    }

    private BigDecimal decimal(Object value) {
        return value instanceof BigDecimal decimal ? decimal : null;
    }

    public record ProductSnapshot(String id, String code, String name, String spec, String unit, BigDecimal netWeight, BigDecimal grossWeight) {
    }
}
