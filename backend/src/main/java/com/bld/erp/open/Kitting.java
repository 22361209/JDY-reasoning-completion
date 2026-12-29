package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import java.util.*;
import static java.math.BigDecimal.ZERO;
import static com.bld.erp.open.OpenQueries.invalid;
import static com.bld.erp.open.OpenAnalytics.*;
import com.bld.erp.production.application.BomQueryService;
import com.bld.erp.production.application.ProductionKitQuery;

final class Kitting {
    private Kitting() {}
    private static final String STOCK="""
        SELECT p.id::text AS pid,p.code,p.name,p.spec,p.unit,
               coalesce(sum(b.qty_available) FILTER (WHERE w.enabled),0) AS "availableQty"
        FROM md_product p LEFT JOIN inv_stock_balance b ON b.product_id=p.id
        LEFT JOIN md_warehouse w ON w.id=b.warehouse_id
        WHERE p.id=ANY(string_to_array(?,',')::uuid[]) GROUP BY p.id ORDER BY p.code
        """;
    private static final String INCOMING=OpenQueries.PURCHASE_SUPPLY+"""
        SELECT product_id::text AS pid,sum(qty) AS qty FROM supply
        WHERE product_id=ANY(string_to_array(?,',')::uuid[]) GROUP BY product_id
        """;

    static Object query(TenantJdbc db,BomQueryService boms,OpenAccess token,Params p) {
        if (!p.get("mode").isEmpty()) {
            if (!Set.of("PLAN","TASK").contains(p.get("mode")) || p.values().containsKey("qty")
                    || p.values().containsKey("productCode")) throw invalid();
            return documents(db,p);
        }
        if (!p.values().keySet().equals(Set.of("productCode","qty"))
                || !p.get("qty").matches("(0|[1-9][0-9]{0,11})([.][0-9]{1,4})?")) throw invalid();
        var qty=new BigDecimal(p.get("qty"));
        if (qty.signum()<=0) throw invalid();
        var leaves=boms.kitRequirements(p.get("productCode"));
        String ids=String.join(",",leaves.keySet());
        boolean purchase=token.scopes().contains("purchase.order.read");
        var supply=new HashMap<String,BigDecimal>();
        if (purchase) for (var row:db.queryForList(INCOMING,ids))
            supply.put((String)row.get("pid"),decimal(row,"qty"));
        var rows=db.queryForList(STOCK,ids);
        if (rows.isEmpty() || rows.size()!=leaves.size()) throw invalid();
        BigInteger max=null;
        for (var row:rows) {
            var id=(String)row.remove("pid");
            var demand=leaves.get(id);
            var required=demand.required(qty);
            var transit=supply.getOrDefault(id,ZERO);
            var available=decimal(row,"availableQty").add(transit);
            row.put("purchaseInTransitQty",purchase?transit:null);
            row.put("requiredQty",required);
            row.put("shortageQty",required.subtract(available).max(ZERO));
            var capacity=demand.capacity(available);
            row.put("supportedSets",capacity);
            max=max==null?capacity:max.min(capacity);
        }
        var limit=max;
        rows.sort(Comparator.comparing((Map<String,Object> row)->decimal(row,"shortageQty")).reversed());
        return Map.of("mode","TRIAL","productCode",p.get("productCode"),"qty",qty,"purchaseIncluded",purchase,
            "canFulfill",decimal(rows.getFirst(),"shortageQty").signum()==0,"maxProducibleQty",limit,
            "bottlenecks",rows.stream().filter(row->limit.equals(row.get("supportedSets"))).limit(100).toList(),
            "components",rows.stream().limit(100).toList(),"truncated",rows.size()>100);
    }

    private static final String PLAN="""
        SELECT h.bill_no FROM production_plan h JOIN production_plan_line l ON l.plan_id=h.id
        WHERE h.status='AUDITED' AND h.frozen_status='NORMAL' AND l.line_frozen_status='NORMAL'
          AND EXISTS (SELECT 1 FROM prod_bom_line s WHERE s.bom_id=l.bom_id AND s.issue_strategy='ISSUE')
          AND (?='' OR h.bill_no=?)
          AND strpos(lower(concat_ws(' ',h.bill_no,l.product_code_snapshot,l.product_name_snapshot,l.bom_code_snapshot)),lower(?))>0
        GROUP BY h.id ORDER BY h.updated_at DESC,h.bill_no LIMIT ? OFFSET ?
        """;
    private static final String TASK="""
        SELECT h.bill_no FROM production_task h JOIN production_task_parent_line link ON link.task_id=h.id
        JOIN production_task t ON t.id=link.id
        WHERE h.status='AUDITED' AND h.close_status='OPEN' AND h.frozen_status='NORMAL'
          AND NOT link.closed AND NOT link.frozen
          AND EXISTS (SELECT 1 FROM production_task_material_snapshot s WHERE s.task_id=t.id AND s.issue_strategy='ISSUE'
                      AND s.line_close_status='OPEN' AND s.line_frozen_status='NORMAL')
          AND t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
          AND (?='' OR h.bill_no=?)
          AND strpos(lower(concat_ws(' ',h.bill_no,t.product_code_snapshot,t.product_name_snapshot,t.product_spec_snapshot)),lower(?))>0
        GROUP BY h.id ORDER BY h.updated_at DESC,h.bill_no LIMIT ? OFFSET ?
        """;
    private static Object documents(TenantJdbc db,Params p) {
        boolean task=p.get("mode").equals("TASK");
        var items=new ArrayList<Map<String,Object>>();
        var numbers=db.queryForList(task?TASK:PLAN,String.class,p.get("billNo"),p.get("billNo"),p.get("q"),p.size(),p.offset())
            .toArray(String[]::new);
        var grouped=new HashMap<String,List<Map<String,Object>>>();
        if (numbers.length>0) {
            var page=task?ProductionKitQuery.taskRows(db,numbers):ProductionKitQuery.planRows(db,numbers,true);
            for (var row:page)
                grouped.computeIfAbsent((String)row.get(task?"taskNo":"planNo"),key->new ArrayList<>()).add(row);
        }
        for (var no:numbers) {
            var rows=grouped.get(no);
            if (rows==null) continue;
            var missing=new ArrayList<Map<String,Object>>();
            for (var row:rows) {
                if (decimal(row,"shortageQty").signum()<=0) continue;
                var component=new LinkedHashMap<String,Object>();
                for (var key:List.of("materialCode","materialName","spec","unit","issueWarehouseCode","requiredQty",
                        "availableQty","shortageQty","unissuedQty","supportedSets","bottleneck"))
                    if (row.containsKey(key)) component.put(key,key.endsWith("Qty")?decimal(row,key):row.get(key));
                missing.add(component);
            }
            missing.sort(Comparator.comparing((Map<String,Object> row)->decimal(row,"shortageQty")).reversed());
            var item=new LinkedHashMap<String,Object>();
            item.put("billNo",no);
            item.put("materialCount",rows.size());
            item.put("shortageCount",missing.size());
            item.put("kittingRate",rate(BigDecimal.valueOf(rows.size()-missing.size()),BigDecimal.valueOf(rows.size())));
            item.put("bottlenecks",missing.stream().limit(100).toList());
            item.put("truncated",missing.size()>100);
            items.add(item);
        }
        return Map.of("mode",p.get("mode"),"purchaseIncluded",false,"page",p.page(),"size",p.size(),"items",items);
    }
}
