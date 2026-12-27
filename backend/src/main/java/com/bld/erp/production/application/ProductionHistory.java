package com.bld.erp.production.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class ProductionHistory {
    private ProductionHistory() {}
    private static ResponseStatusException immutable() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"单据已有过账历史，只能修改备注");
    }

    static Map<String,Object> remarks(TenantJdbc db,String table,UUID id,String number,JsonNode body) {
        String key=switch (table) {
            case "production_material_issue" -> "issue_id";
            case "production_material_return" -> "return_id";
            case "production_material_scrap" -> "scrap_id";
            case "production_completion" -> "completion_id";
            default -> throw immutable();
        };
        boolean scrap=key.equals("scrap_id");
        boolean fromIssue=scrap || key.equals("return_id");
        String source=db.queryForObject("SELECT s.bill_no FROM "+table+" h JOIN "+
            (fromIssue ? "production_material_issue s ON s.id=h.source_issue_id" : "production_task s ON s.id=h.task_id")+
            " WHERE h.id=?",String.class,id);
        if (fromIssue) {
            if (!source.equals(body.path(scrap?"sourceIssueNo":"sourceOrderNo").asText())) throw immutable();
        } else {
            var parent=ProductionParents.select(db,body.path("sourceOrderNo").asText(),body);
            if (!source.equals(parent.number())) throw immutable();
            ProductionParents.verifyParent(parent,body);
            if (key.equals("issue_id")) ProductionParents.verifyMaterialKeys(db,parent,body);
        }
        var head=db.queryForMap("SELECT * FROM "+table+" WHERE id=?",id);
        for (var entry:Map.of("moldNo","mold_no","issueType","issue_type","supplementReason","supplement_reason").entrySet()) {
            // Legacy manual drafts serialize their unspecified issue mode as null.
            if (entry.getKey().equals("issueType") && "MANUAL".equals(head.get("issue_type"))
                    && !body.hasNonNull("issueType")) continue;
            if (head.containsKey(entry.getValue()) && body.has(entry.getKey())
                    && !Objects.toString(head.get(entry.getValue()),"").equals(body.path(entry.getKey()).asText(""))) throw immutable();
        }
        if (body.has("approvedSupplementLimit") && (body.hasNonNull("approvedSupplementLimit") || head.get("approved_supplement_limit")!=null)) {
            try {
                if (!(head.get("approved_supplement_limit") instanceof BigDecimal limit)
                        || limit.compareTo(new BigDecimal(body.path("approvedSupplementLimit").asText()))!=0) throw immutable();
            } catch (NumberFormatException e) { throw immutable(); }
        }
        for (String field:List.of("billDate","businessType")) {
            String keyName=field.equals("billDate")?"bill_date":"business_type";
            if (field.equals("billDate") && !head.containsKey(keyName) && body.has(field)) {
                String date=db.queryForObject("SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD') FROM "+table+" WHERE id=?",String.class,id);
                if (!Objects.equals(date,body.path(field).asText(""))) throw immutable();
            }
            if (head.containsKey(keyName) && body.has(field) && !Objects.equals(
                Objects.toString(head.get(keyName),""),body.path(field).asText(""))) throw immutable();
        }
        var lines=body.path("lines");
        var rows=db.queryForList("SELECT l.*,btrim(l."+(scrap?"target_warehouse":"warehouse")+"_code_snapshot) AS warehouse FROM "+table+"_line l WHERE l."+key+"=? ORDER BY l.line_no FOR UPDATE OF l",id);
        if (!lines.isArray() || rows.size()!=lines.size()) throw immutable();
        for(int i=0;i<rows.size();i++) {
            var old=rows.get(i);
            var line=lines.get(i);
            if (line.has("heatLotNo") && !Objects.toString(old.get("heat_lot_no"),"").equals(line.path("heatLotNo").asText("")))
                throw immutable();
            String qty=scrap?"scrapQty":"qty";
            if ((line.hasNonNull("lineId") && !old.get("id").toString().equals(line.get("lineId").asText()))
                || (line.hasNonNull("productId") && !old.get("product_id").toString().equals(line.get("productId").asText()))
                || (line.hasNonNull("warehouseId") && !Objects.equals(String.valueOf(old.get("warehouse_id")),line.get("warehouseId").asText()))
                || (key.equals("issue_id") && line.hasNonNull("sourceLineNo")
                    && line.get("sourceLineNo").asInt()!=((Number)old.get("line_no")).intValue())
                || (line.hasNonNull("lineNo") && line.get("lineNo").asInt()!=((Number)old.get("line_no")).intValue())
                || (fromIssue && !old.get("source_issue_line_id").toString().equals(line.path("sourceIssueLineId").asText()))
                || (!scrap && !Objects.equals(Objects.toString(old.get("product_code_snapshot"),"").strip(),line.path("productCode").asText("")))
                || (scrap && line.has("sourceWarehouseCode") && !Objects.equals(Objects.toString(old.get("source_warehouse_code_snapshot"),"").strip(),line.path("sourceWarehouseCode").asText("")))
                || !Objects.equals(Objects.toString(old.get("warehouse"),""),line.path(scrap?"targetWarehouseCode":"warehouseCode").asText("")))
                throw immutable();
            try {
                if (old.get("unit_price") instanceof BigDecimal price && line.has("unitPrice")
                    && price.compareTo(new BigDecimal(line.path("unitPrice").asText()))!=0) throw immutable();
                if (new BigDecimal(line.path(qty).asText()).compareTo((BigDecimal)old.get(scrap?"scrap_qty":"qty"))!=0)
                    throw immutable();
                if (key.equals("completion_id") && (
                    new BigDecimal(line.path("scrapQty").asText("0")).compareTo((BigDecimal)old.get("scrap_qty"))!=0
                    || !Objects.equals(Objects.toString(old.get("scrap_reason"),""),line.path("scrapReason").asText(""))
                    || line.has("isFinalScrapOutput") && !Objects.equals(old.get("is_final_scrap_output"),line.path("isFinalScrapOutput").asBoolean())))
                    throw immutable();
                if (scrap && (!Objects.equals(old.get("is_stock_in"),line.path("isStockIn").asBoolean())
                    || new BigDecimal(line.path("reissueQty").asText("0")).compareTo((BigDecimal)old.get("reissue_qty"))!=0
                    || !Objects.equals(Objects.toString(old.get("scrap_reason"),""),line.path("scrapReason").asText("")))) throw immutable();
            } catch (NumberFormatException e) { throw immutable(); }
            if (!scrap && line.has("lineRemark"))
                db.update("UPDATE "+table+"_line SET line_remark=? WHERE id=?",line.get("lineRemark").asText(null),old.get("id"));
        }
        if (body.has("remark")) db.update("UPDATE "+table+" SET remark=?,updated_at=now() WHERE id=?",body.get("remark").asText(null),id);
        return Map.of("billNo",number,"id",id,"status","DRAFT");
    }
}
