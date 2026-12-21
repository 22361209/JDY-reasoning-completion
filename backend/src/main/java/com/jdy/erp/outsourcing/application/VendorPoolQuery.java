package com.jdy.erp.outsourcing.application;

import java.util.*;
import java.time.LocalDate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
@Transactional(readOnly=true)
public class VendorPoolQuery {
    private final JdbcTemplate db;
    public VendorPoolQuery(JdbcTemplate db) { this.db=db; }

    public List<Map<String,Object>> warehouses() {
        TenantDataScopeService.requireExclusiveSchema(db);
        return db.queryForList("SELECT id,code,name FROM md_warehouse WHERE enabled AND audit_status='AUDITED' ORDER BY code");
    }

    public Map<String,Object> list(String kind, Map<String,String> q,boolean export) {
        TenantDataScopeService.requireExclusiveSchema(db);
        boolean flow=kind.equals("txns"), summary=kind.equals("summary"), scrap=kind.equals("pool-scraps");
        String fields = summary ? """
            h.qty_balance AS "qtyBalance",h.total_issued_qty AS "totalIssuedQty",h.total_consumed_qty AS "totalConsumedQty",
            h.total_returned_qty AS "totalReturnedQty",h.total_scrap_qty AS "totalScrapQty",h.updated_at AS "updatedAt"
            """ : flow ? """
            h.txn_type AS "txnType",h.source_bill_no AS "sourceBillNo",h.work_order_bill_no AS "workOrderBillNo",
            h.delta_qty AS "deltaQty",h.balance_after AS "balanceAfter",h.biz_date AS "bizDate",h.remark,h.created_at AS "createdAt"
            """ : """
            h.bill_no AS "billNo",h.status,h.version,h.bill_date AS "billDate",h.remark,l.qty,
            CASE h.status WHEN 'DRAFT' THEN '草稿' WHEN 'AUDITED' THEN '已审核' ELSE '已作废' END AS "statusLabel",
            """+(scrap?"l.reason":"w.name AS warehouse");
        String from = switch(kind) {
            case "txns" -> "outsourcing_vendor_pool_txn h";
            case "summary" -> "outsourcing_vendor_pool_balance h";
            case "pool-scraps" -> "outsourcing_pool_scrap h JOIN outsourcing_pool_scrap_line l ON l.document_id=h.id";
            case "material-returns" -> "outsourcing_material_return h JOIN outsourcing_material_return_line l ON l.document_id=h.id JOIN md_warehouse w ON w.id=l.warehouse_id";
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        };
        String sql = """
            SELECT s.id AS "supplierId",s.code AS "supplierCode",s.name AS "supplierName",p.id AS "materialId",
                   p.code AS "materialCode",p.name AS "materialName",p.spec,p.unit,%s,count(*) over() AS total
            FROM %s JOIN md_supplier s ON s.id=h.supplier_id JOIN md_product p ON p.id=%s.material_id
            WHERE concat_ws(' ',s.code,s.name) ILIKE ? AND concat_ws(' ',p.code,p.name,p.spec) ILIKE ?
            """.formatted(fields,from,flow||summary?"h":"l");
        var args = new ArrayList<Object>();
        args.add("%"+q.getOrDefault("supplier","")+"%");
        args.add("%"+q.getOrDefault("keyword",q.getOrDefault("material",""))+"%");
        if (summary && Boolean.parseBoolean(q.get("onlyBalance"))) sql+=" AND h.qty_balance>0";
        for (var k:List.of("supplierId","materialId")) if (!q.getOrDefault(k,"").isBlank()) {
            sql+=k.equals("supplierId")?" AND s.id::text=?":" AND p.id::text=?";
            args.add(q.get(k));
        }
        try {
            if (flow) for (var k:List.of("dateFrom","dateTo")) if (!q.getOrDefault(k,"").isBlank()) {
                sql+=k.equals("dateFrom")?" AND h.biz_date>=?":" AND h.biz_date<=?";
                args.add(LocalDate.parse(q.get(k)));
            }
            sql+=summary?" ORDER BY s.code,p.code":flow?" ORDER BY h.created_at DESC,h.id":" ORDER BY h.created_at DESC,h.id,l.line_no";
            if (!export) {
                int size=Math.clamp(Integer.parseInt(q.getOrDefault("pageSize","50")),1,200);
                sql+=" LIMIT ? OFFSET ?";
                args.add(size);
                args.add(Math.max(0L,Integer.parseInt(q.getOrDefault("page","1"))-1L)*size);
            }
        } catch (RuntimeException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查日期或分页参数");
        }
        var rows=db.queryForList(sql,args.toArray());
        return Map.of("rows",rows,"total",rows.isEmpty()?0:rows.getFirst().get("total"));
    }

    public String csv(String kind,Map<String,String> q) {
        boolean summary=kind.equals("summary");
        var out=new StringBuilder("\ufeff外协厂,物料编码,物料名称,规格,单位,")
            .append(summary?"累计发料,累计退料,累计核销,累计报废,在制余额,更新时间":"单号,日期,状态,仓库,数量,备注").append("\r\n");
        String keys="supplierName materialCode materialName spec unit "+(summary?
            "totalIssuedQty totalReturnedQty totalConsumedQty totalScrapQty qtyBalance updatedAt":"billNo billDate statusLabel warehouse qty remark");
        for (var raw:(List<?>)list(kind,q,true).get("rows")) {
            var row=(Map<?,?>)raw;
            out.append(Arrays.stream(keys.split(" ")).map(k->cell(row.get(k))).collect(java.util.stream.Collectors.joining(","))).append("\r\n");
        }
        return out.toString();
    }

    private static String cell(Object value) {
        String s = Objects.toString(value,"");
        if (s.matches("(?s)^[\\p{Z}\\p{C}]*[=+@＝＋＠－-].*") || s.startsWith("\t") || s.startsWith("\r") || s.startsWith("\n"))
            s = "'"+s;
        return "\"" + s.replace("\"","\"\"") + "\"";
    }
}
