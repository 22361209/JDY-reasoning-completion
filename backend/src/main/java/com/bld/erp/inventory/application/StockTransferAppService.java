package com.bld.erp.inventory.application;

import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class StockTransferAppService {
    private final TenantJdbc jdbcTemplate;

    public StockTransferAppService(TenantJdbc jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    public Map<String, Object> detail(String billNo) {
        var billRows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS id,
                   b.bill_no AS "billNo",
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.department,
                   b.business_type AS "businessType",
                   b.status, b.version,
                   b.owner_name AS "ownerName",
                   COALESCE(b.remark, '') AS remark
            FROM stock_transfer b
            WHERE b.bill_no = ?
            """, billNo);
        if (billRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "调拨单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   l.product_id::text AS "productId",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   sw.code AS "warehouseCode",
                   tw.code AS "targetWarehouseCode",
                   l.qty::text,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM stock_transfer_line l
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse sw ON sw.id = l.source_warehouse_id
            JOIN md_warehouse tw ON tw.id = l.target_warehouse_id
            JOIN stock_transfer b ON b.id = l.bill_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, billNo);
        return Map.of("action", "DETAIL", "document", com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"stock_transfer",billRows.get(0)), "lines", lines);
    }

    private static ResponseStatusException retired() {
        return new ResponseStatusException(HttpStatus.GONE, "历史调拨单只读，请使用调拨出库单和调拨入库单");
    }

    public Map<String, Object> saveDraft(StockTransferDraftRequest request) { throw retired(); }
    public Map<String, Object> audit(String billNo, Long expectedVersion) { throw retired(); }
    public Map<String, Object> reverse(String billNo, Long expectedVersion) { throw retired(); }
    public Map<String, Object> deleteDraft(String billNo, Long expectedVersion) { throw retired(); }
    public Map<String, Object> voidBill(String billNo, VoidRequest request) { throw retired(); }

    public record StockTransferDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, String remark, List<StockTransferLineRequest> lines, Long expectedVersion) {
        public StockTransferDraftRequest(String billNo, String supplierCode, String billDate, String department, String ownerName, List<StockTransferLineRequest> lines) {
            this(billNo, supplierCode, billDate, department, ownerName, null, lines, null);
        }

        public StockTransferDraftRequest {
            if (lines == null || lines.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "至少需要一条分录");
            }
        }
    }

    public record StockTransferLineRequest(String productId, String productCode, String warehouseCode, String targetWarehouseCode, Integer sourceLineNo, BigDecimal qty, BigDecimal unitPrice, String lineRemark) {
    }
}
