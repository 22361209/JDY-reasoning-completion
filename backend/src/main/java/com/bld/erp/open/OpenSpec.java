package com.bld.erp.open;

import com.bld.erp.system.security.OpenAccess;
import java.util.*;

public final class OpenSpec {
    private OpenSpec() {}
    // OpenAPI 3.1 names cookie-based authentication schemes apiKey.
    private static final String COOKIE_SCHEME_TYPE="apiKey";
    private static final Map<String,String> TEXT=Map.of("type","string");
    private static final Map<String,String> DATE=Map.of("type","string","format","date");
    private static final Map<String,Object> OBJECT=Map.of("type","object");
    private static final Map<String,String> BOOL=Map.of("type","boolean");

    private static Object array(Object item) { return Map.of("type","array","items",item); }
    private static Object object(Map<String,?> props,String... required) {
        return Map.of("type","object","properties",props,"required",List.of(required));
    }
    private static Object content(Object schema) { return Map.of("application/json",Map.of("schema",schema)); }
    private static Object query(String name,Object schema) {
        return Map.of("in","query","name",name,"schema",schema);
    }

    private static Object operation(String title,Object response,List<?> parameters,Object body) {
        var op=new LinkedHashMap<String,Object>();
        op.put("summary",title);
        if (response==OBJECT) op.put("security",List.of(Map.of("bearer",List.of()),Map.of("session",List.of())));
        op.put("parameters",parameters);
        if (body!=null) op.put("requestBody",Map.of("required",true,"content",content(body)));
        op.put("responses",Map.of("200",Map.of("description","成功","content",content(response)),
            "400",Map.of("description","参数无效"),"401",Map.of("description","认证失败"),
            "403",Map.of("description","账套或权限不符"),"409",Map.of("description","幂等键冲突或没有审核人"),
            "429",Map.of("description","超过分钟限额","headers",Map.of("Retry-After",
                Map.of("schema",Map.of("type","integer"),"description","重试前等待秒数")))));
        return Map.of(body==null?"get":"post",op);
    }

    private static Object draft(boolean sales) {
        var line=object(Map.of("productCode",TEXT,"warehouseCode",TEXT,
            "qty",Map.of("type","number","exclusiveMinimum",0),
            "unitPrice",Map.of("type","number","minimum",0,"description","人民币不含税单价"),
            "taxRate",Map.of("type","number","minimum",0,"maximum",100,"description","百分数"),
            "planDeliveryDate",DATE),"productCode","warehouseCode","qty","unitPrice","taxRate");
        var body=object(Map.of("partnerCode",Map.of("type","string","description",sales?"客户编码":"供应商编码"),
            "billDate",DATE,"remark",Map.of("type","string","maxLength",500),
            "lines",Map.of("type","array","minItems",1,"maxItems",100,"items",line)),"partnerCode","lines");
        return operation(sales?"新建销售订单草稿":"新建采购订单草稿",
            object(Map.of("billNo",TEXT,"status",Map.of("const","DRAFT"),"replayed",BOOL),"billNo","status","replayed"),
            List.of(Map.of("in","header","name","X-Idempotency-Key","required",true,
                "schema",Map.of("type","string","pattern","^[a-zA-Z0-9_.:-]{1,128}$"))),body);
    }

    private static Object page(String title,String fields,String... filters) {
        var params=new ArrayList<Object>();
        params.add(query("page",Map.of("type","integer","minimum",1,"maximum",200,"default",1)));
        params.add(query("size",Map.of("type","integer","minimum",1,"maximum",100,"default",20)));
        for (var name:filters) params.add(query(name,name.equals("partnerType")
            ?Map.of("type","string","enum",List.of("customer","supplier"),"default","customer")
            :Map.of("type","string","maxLength",100)));
        var props=new LinkedHashMap<String,Object>();
        for (var field:fields.split(" ")) {
            String type=switch(field) {
                case "totalAmount","defaultSalePrice","inTransit","qty","completedQty","issuedQty","unitPrice","lineNo" -> "number";
                case "taxIncluded" -> "boolean";
                default -> "string";
            };
            props.put(field,Map.of("type",List.of(type,"null")));
        }
        return operation(title,object(Map.of("page",Map.of("type","integer"),"size",Map.of("type","integer"),
            "items",array(object(props))),"page","size","items"),params,null);
    }

    public static Map<String,Object> document() {
        var paths=new LinkedHashMap<String,Object>();
        paths.put("/openapi.json",operation("接口文档（也可通过登录会话读取）",OBJECT,List.of(),null));
        paths.put("/whoami",operation("当前密钥",object(Map.of("name",TEXT,"accountName",TEXT,"accountCode",TEXT,
            "scopes",array(TEXT),"allowWriteDraft",BOOL,"expiresAt",Map.of("type",List.of("string","null"),"format","date-time"))),List.of(),null));
        paths.put("/stock",page("实时库存","code name unit warehouseCode stockOnHand stockReserved stockAvailable stockInTransit","q","warehouseCode"));
        paths.put("/materials",page("物料资料","code name spec unit category warehouseCode defaultSalePrice","q"));
        String order="billNo billDate partnerCode partner status closeStatus totalAmount currency dueDate";
        paths.put("/sales-orders",page("销售订单",order,"billNo","customer","status"));
        paths.put("/purchase-orders",page("采购订单",order+" inTransit","billNo","supplier","status"));
        paths.put("/production-tasks",page("生产进度","billNo lineNo productCode productName qty completedQty issuedQty workshop dueDate status","q","status"));
        paths.put("/prices/history",page("价目及有出入库读取权的历史成交价","source date code name partner partnerCode unitPrice taxIncluded currency","q","partnerType","partner"));
        paths.put("/drafts/sales-orders",draft(true));
        paths.put("/drafts/purchase-orders",draft(false));
        return Map.of("openapi","3.1.0","info",Map.of("title","BLD ERP 开放接口","version","1.0.0"),
            "servers",List.of(Map.of("url",OpenAccess.ROOT)),"paths",paths,
            "components",Map.of("securitySchemes",Map.of("bearer",Map.of("type","http","scheme","bearer"),
                "session",Map.of("type",COOKIE_SCHEME_TYPE,"in","cookie","name","SESSION"))),
            "security",List.of(Map.of("bearer",List.of())));
    }
}
