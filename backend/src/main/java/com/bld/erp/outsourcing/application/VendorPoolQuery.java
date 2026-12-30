package com.bld.erp.outsourcing.application;

import java.util.*;
import static com.bld.erp.reports.application.SqlReportQueryExecutor.EXPORT_ROW_LIMIT;
import org.springframework.jdbc.core.ColumnMapRowMapper;
import java.io.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import java.time.LocalDate;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@Service
@TenantTransactional(readOnly=true)
public class VendorPoolQuery {
    private final TenantJdbc db;
    public VendorPoolQuery(TenantJdbc db) { this.db=db; }

    public List<Map<String,Object>> warehouses() {
        TenantContext.requireTenant();
        return db.queryForList("SELECT id,code,name FROM md_warehouse WHERE enabled AND audit_status='AUDITED' ORDER BY code");
    }

    public Map<String,Object> list(String kind, Map<String,String> q,List<String> terms) {
        var query=build(kind,q,terms,false);
        var rows=db.queryForList(query.sql(),query.args());
        return Map.of("rows",rows,"total",rows.isEmpty()?0:rows.getFirst().get("total"));
    }

    private record Query(String sql,Object[] args) {}
    private Query build(String kind,Map<String,String> q,List<String> terms,boolean export) {
        TenantContext.requireTenant();
        boolean flow=kind.equals("txns"), summary=kind.equals("summary"), scrap=kind.equals("pool-scraps");
        String fields = summary ? """
            h.total_opening_qty AS "totalOpeningQty",h.qty_balance AS "qtyBalance",h.total_issued_qty AS "totalIssuedQty",h.total_consumed_qty AS "totalConsumedQty",
            h.total_returned_qty AS "totalReturnedQty",h.total_scrap_qty AS "totalScrapQty",h.updated_at AS "updatedAt"
            """ : flow ? """
            h.txn_type AS "txnType",h.source_bill_no AS "sourceBillNo",h.work_order_bill_no AS "workOrderBillNo",
            h.delta_qty AS "deltaQty",h.balance_after AS "balanceAfter",h.biz_date AS "bizDate",h.remark,h.created_at AS "createdAt"
            """ : """
            h.bill_no AS "billNo",h.status,h.version,h.bill_date AS "billDate",h.remark,l.qty::text AS qty,
            CASE h.status WHEN 'DRAFT' THEN '草稿' WHEN 'AUDITED' THEN '已审核' ELSE '已作废' END AS "statusLabel",
            """+(scrap?"l.reason":"w.name AS warehouse,l.remark AS line_remark");
        String from = switch(kind) {
            case "txns" -> "outsourcing_vendor_pool_txn h";
            case "summary" -> "outsourcing_vendor_pool_balance h";
            case "pool-scraps" -> "outsourcing_pool_scrap h JOIN outsourcing_pool_scrap_line l ON l.document_id=h.id";
            case "material-returns" -> "outsourcing_material_return h JOIN outsourcing_material_return_line l ON l.document_id=h.id JOIN md_warehouse w ON w.id=l.warehouse_id";
            default -> throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        };
        String sql = """
            SELECT s.id AS "supplierId",s.code AS "supplierCode",s.name AS "supplierName",p.id AS "materialId",
                   p.code AS "materialCode",p.name AS "materialName",p.spec,p.unit,%s%s
            FROM %s JOIN md_supplier s ON s.id=h.supplier_id JOIN md_product p ON p.id=%s.material_id
            WHERE strpos(lower(concat_ws(' ',s.code,s.name)),lower(?))>0
              AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(search.term))=0)
            """.formatted(fields,export?"":",count(*) over() AS total",from,flow||summary?"h":"l");
        var args = new ArrayList<Object>();
        args.add(q.getOrDefault("supplier",""));
        args.add(com.bld.erp.shared.application.SearchTerms.whole(terms,q.getOrDefault("keyword",q.getOrDefault("material",""))));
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
        return new Query(export?sql+" LIMIT "+(EXPORT_ROW_LIMIT+1):sql,args.toArray());
    }

    @TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public void csv(String kind,Map<String,String> q,List<String> terms,jakarta.servlet.http.HttpServletResponse response) throws IOException {
        var query=build(kind,q,terms,true);
        boolean summary=kind.equals("summary");
        var header=("\ufeff外协厂,物料编码,物料名称,规格,单位,"+(summary?"期初,累计发料,累计退料,累计核销,累计报废,在制余额,更新时间":"单号,日期,状态,仓库,数量,备注,行备注")+"\r\n").getBytes(UTF_8);
        var keys=("supplierName materialCode materialName spec unit "+(summary?
            "totalOpeningQty totalIssuedQty totalReturnedQty totalConsumedQty totalScrapQty qtyBalance updatedAt":"billNo billDate statusLabel warehouse qty remark line_remark")).split(" ");
        // Validate the same snapshot before committing any response bytes.
        stream(query,keys,OutputStream.nullOutputStream());
        response.setHeader("Content-Disposition","attachment; filename=\""+kind+".csv\"");
        response.setHeader("X-Content-Type-Options","nosniff");
        response.setContentType("text/csv;charset=UTF-8");
        var output=new BufferedOutputStream(response.getOutputStream());
        output.write(header);
        stream(query,keys,output);
        output.flush();
    }

    private void stream(Query query,String[] keys,OutputStream output) {
        var mapper=new ColumnMapRowMapper();
        db.query(connection->{
            var statement=connection.prepareStatement(query.sql());
            statement.setFetchSize(128);
            int i=0;
            for (var arg:query.args()) statement.setObject(++i,arg);
            return statement;
        },(org.springframework.jdbc.core.ResultSetExtractor<Void>)rs->{
            int count=0;
            long bytes=0;
            while(rs.next()) {
                var row=mapper.mapRow(rs,count++);
                var line=(Arrays.stream(keys).map(k->cell(row.get(k))).collect(java.util.stream.Collectors.joining(","))+"\r\n").getBytes(UTF_8);
                if (count>EXPORT_ROW_LIMIT || (bytes+=line.length)>32L*1024*1024)
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"导出最多 20000 行、32 MiB，请缩小筛选范围");
                try { output.write(line); } catch(IOException e) { throw new UncheckedIOException(e); }
            }
            return null;
        });
    }

    private static String cell(Object value) {
        String s = com.bld.erp.shared.application.AccountTimeZone.formatIfInstant(value);
        if (s.matches("(?s)^[\\p{Z}\\p{C}]*[=+@＝＋＠－-].*") || s.startsWith("\t") || s.startsWith("\r") || s.startsWith("\n"))
            s = "'"+s;
        return "\"" + s.replace("\"","\"\"") + "\"";
    }
}
