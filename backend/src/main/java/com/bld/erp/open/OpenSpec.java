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
    private static final Map<String,Object> WAREHOUSE=Map.of("type","string","maxLength",80);
    private static final List<String> BASES=List.of("ORDER","OUTBOUND");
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
            "413",Map.of("description","结果超过 4 MiB，请缩小筛选范围"),
            "429",Map.of("description","超过分钟限额","headers",Map.of("Retry-After",
                Map.of("schema",Map.of("type","integer"),"description","重试前等待秒数")))));
        return Map.of(body==null?"get":"post",op);
    }

    private static Object draft(boolean sales) {
        var line=object(Map.of("productCode",TEXT,"warehouseCode",WAREHOUSE,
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

    private static Map<String,Object> fields(String names) {
        var props=new LinkedHashMap<String,Object>();
        for (var field:names.split(" ")) {
            String type=switch(field) {
                case "lineNo","lineCount","missingFxCount","rank","orderCount","customerCount","distinctCustomerCount","distinctProductCount",
                     "orderCountDelta","distinctProductCountDelta","growingCount","decliningCount","newCount",
                     "flatCount","churnedCount","distinctSupplierCount","pricedLineCount","missingCostLineCount" -> "integer";
                case "taxIncluded","linesTruncated","purchaseIncluded","purchaseDetailsIncluded","productionIncluded" -> "boolean";
                case "qtyOnHandAfter","totalAmount","defaultSalePrice","inTransit","qty","unitPrice","amount" -> "number";
                default -> field.endsWith("Qty") || field.endsWith("Amount") || field.endsWith("Delta")
                    || field.endsWith("GrowthRate")?"number":"string";
            };
            props.put(field,field.equals("warehouseCode")?Map.of("type",List.of(type,"null"),"maxLength",80)
                :Map.of("type",List.of(type,"null")));
        }
        return props;
    }

    private static Object limited(int max,Object item) {
        return Map.of("type","array","maxItems",max,"items",item);
    }

    private static Object filter(String name) {
        return query(name,switch(name) {
            case "partnerType" -> Map.of("type","string","enum",List.of("customer","supplier"),"default","customer");
            case "product" -> Map.of("type","string","maxLength",100,"description","物料编码、名称或规格型号，不区分大小写的子串");
            case "warehouseCode" -> Map.of("type","string","maxLength",80,"description","精确匹配启用仓库，省略时汇总全仓");
            case "dateFrom","dateTo","compareFrom","compareTo" -> DATE;
            default -> Map.of("type","string","maxLength",100);
        });
    }

    private static Object page(String title,String names,String... filters) {
        return page(title,fields(names),filters);
    }

    private static Object page(String title,Map<String,Object> props,String... filters) {
        var params=new ArrayList<Object>();
        params.add(query("page",Map.of("type","integer","minimum",1,"maximum",200,"default",1)));
        params.add(query("size",Map.of("type","integer","minimum",1,"maximum",100,"default",20)));
        for (var name:filters) params.add(filter(name));
        return operation(title,object(Map.of("page",Map.of("type","integer"),"size",Map.of("type","integer"),
            "items",array(object(props))),"page","size","items"),params,null);
    }

    private static Object order(boolean sales) {
        var header=fields("billNo billDate partnerCode partner status closeStatus totalAmount currency dueDate lineCount linesTruncated"
            +(sales?"":" inTransit"));
        var lines=fields("lineNo productCode productName spec unit warehouseCode qty unitPrice amount dueDate "
            +(sales?"shippedQty pendingQty":"receivedQty inTransitQty"));
        header.put("lines",limited(50,object(lines)));
        return page((sales?"销售":"采购")+"订单，按单据日期和物料筛选，整单匹配，每单最多 50 行且不超过 30 KiB，截断见 linesTruncated",
            header,"billNo",sales?"customer":"supplier","status","product","dateFrom","dateTo");
    }

    private static Object shortage() {
        var row=fields("code name spec unit warehouseCode onHandQty lockedQty availableQty purchaseInTransitQty "
            +"salesPendingQty productionInProgressQty immediateShortageQty netShortageQty "
            +"purchaseIncluded purchaseDetailsIncluded productionIncluded formulaNote");
        row.put("excludedSupply",array(Map.of("type","string","enum",List.of("purchaseInTransit","productionInProgress"))));
        String line="billNo lineNo dueDate ";
        row.put("salesOrders",limited(20,object(fields(line+"customerCode customerName warehouseCode orderQty shippedQty pendingQty"))));
        row.put("purchaseOrders",limited(20,object(fields(line+"supplierCode supplierName warehouseCode orderQty receivedQty inTransitQty"))));
        row.put("productionTasks",limited(20,object(fields(line+"workshop planQty completedQty inProgressQty status"))));
        row.put("immediateShortageQty",Map.of("type","number","minimum",0,"description","未发量减可用库存，最低为零"));
        row.put("netShortageQty",Map.of("type","number","minimum",0,"description","仅扣有权查看的可执行采购在途与生产在制，最低为零"));
        return page("按型号查供需，需库存及销售订单读取权。未授权的采购在途或生产在制为 null，明细为空且不抵减缺口，每类按交期取前 20 行",
            row,"q","warehouseCode");
    }

    private static Object salesAnalytics() {
        var params=new ArrayList<Object>();
        for (String name:List.of("dateFrom","dateTo"))
            params.add(Map.of("in","query","name",name,"required",true,"schema",DATE));
        for (String name:List.of("product","customer","compareFrom","compareTo")) params.add(filter(name));
        params.add(query("currency",Map.of("type","string","enum",List.of("CNY","USD","EUR","HKD","JPY","GBP"))));
        params.add(query("basis",Map.of("type","string","enum",BASES,"default","ORDER",
            "description","订单扣短闭和无需补发的审核退货，出库按销售报表净额统计，另需 sales.out.read")));
        params.add(query("comparePreviousYear",Map.of("type","boolean","default",false,
            "description","对比去年同期，成对指定的 compareFrom 和 compareTo 优先")));
        params.add(query("topN",Map.of("type","integer","minimum",1,"maximum",50,"default",10)));
        var money=array(object(fields("currency amount orderCount qty")));
        var summary=fields("orderCount distinctProductCount distinctCustomerCount totalQty currency totalAmount knownBaseNetAmount missingFxCount");
        summary.put("byCurrency",money);
        var product=fields("productCode productName spec unit orderCount customerCount qty currency amount knownBaseNetAmount missingFxCount");
        product.put("byCurrency",money);
        var customer=fields("customerCode customerName orderCount distinctProductCount qty currency amount knownBaseNetAmount missingFxCount");
        customer.put("byCurrency",money);
        var ranked=new LinkedHashMap<>(customer);
        ranked.put("rank",Map.of("type","integer"));
        String changes="currency currentAmount previousAmount amountDelta amountGrowthRate amountTrend";
        var delta=fields(changes+" currentQty previousQty qtyDelta qtyGrowthRate qtyTrend orderCountDelta distinctProductCountDelta currentKnownBaseNetAmount previousKnownBaseNetAmount missingFxCount");
        delta.put("byCurrencyComparison",array(object(fields(changes))));
        var item=new LinkedHashMap<>(delta);
        item.putAll(fields("customerCode customerName changeBasis changeCurrency"));
        var comparison=new LinkedHashMap<>(delta);
        comparison.put("dateFrom",DATE);
        comparison.put("dateTo",DATE);
        comparison.put("previousSummary",object(summary));
        comparison.putAll(fields("changeCurrency changeNote changeBasis"));
        comparison.put("growingCustomers",limited(50,object(item)));
        comparison.put("decliningCustomers",limited(50,object(item)));
        comparison.put("customerChangeSummary",object(fields("growingCount decliningCount flatCount newCount churnedCount")));
        return operation("销售统计，需销售订单读取权。区间含首尾，最长五年。增幅单位为百分比，同期为零时为空。跨币种按已知本位币净额，汇率不全时不排金额榜，逐客按可比金额或数量分类",
            object(Map.of("period",object(Map.of("dateFrom",DATE,"dateTo",DATE,"basis",Map.of("type","string","enum",BASES))),
                "summary",object(summary),"comparison",object(comparison),"rankingCurrency",Map.of("type",List.of("string","null")),
                "rankingBasis",TEXT,"rankingNote",TEXT,
                "products",limited(50,object(product)),"customers",limited(50,object(customer)),
                "topCustomersByAmount",limited(50,object(ranked)),"topCustomersByQty",limited(50,object(ranked)))),
            params,null);
    }

    private static Object nullable(Map<String,Object> props) {
        return Map.of("type",List.of("object","null"),"properties",props);
    }

    private static Object analysis(String route,String title,Map<String,Object> response) {
        var params=new ArrayList<Object>();
        for (var key:OpenAnalytics.FILTERS.get(route).split(" ")) {
            if (key.startsWith("date")) {
                params.add(Map.of("in","query","name",key,"required",!route.equals("outsourcing"),"schema",DATE,"description","起止成对，合法日历日期，区间含首尾且最长五年"));
                continue;
            }
            params.add(query(key,switch(key) {
                case "currency" -> Map.of("type","string","enum",List.of("CNY","USD","EUR","HKD","JPY","GBP"));
                case "basis" -> Map.of("type","string","enum",BASES,"default","ORDER");
                case "window" -> Map.of("type","string","enum",List.of("TODAY","WEEK","MONTH"),"default","TODAY");
                case "granularity" -> Map.of("type","string","enum",List.of("MONTH","QUARTER"),"default","MONTH");
                case "mode" -> Map.of("type","string","enum",List.of("PLAN","TASK"));
                case "comparePreviousYear" -> Map.of("type","boolean","default",false);
                case "topN","size","page","dormantDays" -> Map.of("type","integer","minimum",1,
                    "maximum",key.equals("page")?200:key.equals("dormantDays")?3650:50,
                    "default",key.equals("page")?1:key.equals("dormantDays")?90:key.equals("size")?20:10);
                case "productCode","warehouseCode" -> WAREHOUSE;
                case "qty" -> Map.of("type","number","exclusiveMinimum",0,"exclusiveMaximum",1000000000000L,"multipleOf",0.0001);
                default -> Map.of("type","string","maxLength",100);
            }));
        }
        return operation(title,object(response),params,null);
    }

    private static Object tradeNet(boolean sales,Object money) {
        var net=fields("basisNote rankingBasis rankingNote currency orderCount totalQty totalAmount knownBaseNetAmount missingFxCount distinctProductCount "+
            (sales?"distinctCustomerCount":"distinctSupplierCount"));
        net.put("byCurrency",money);
        net.put("returnsIncluded",BOOL);
        net.put(sales?"topCustomers":"topSuppliers",limited(50,OBJECT));
        net.put("previousYear",object(Map.copyOf(net)));
        return nullable(net);
    }

    private static void analytics(Map<String,Object> paths) {
        var money=array(object(fields("currency amount orderCount qty")));
        var values=fields("period orderCount qty currency amount knownBaseNetAmount missingFxCount");
        values.put("byCurrency",money);
        var series=array(object(values));
        var trends=new LinkedHashMap<String,Object>();
        trends.put("series",series);
        trends.put("previousSeries",series);
        trends.put("categoryShare",limited(100,OBJECT));
        trends.put("categoryShareTruncated",BOOL);
        for (String key:List.of("topProductsByAmount","topProductsByQty","slowMovingProducts","overdueOrders"))
            trends.put(key,limited(50,OBJECT));
        trends.put("quotationConversion",object(Map.of("quotationCount",Map.of("type","integer"),
            "convertedCount",Map.of("type","integer"),"conversionRate",Map.of("type",List.of("number","null")),"topUnconverted",limited(50,OBJECT))));
        trends.put("overdueOrderCount",Map.of("type","integer"));
        trends.put("overdueLineCount",Map.of("type","integer"));
        trends.put("onTimeDeliveryRate",Map.of("type",List.of("number","null")));
        trends.put("deliveryIncluded",BOOL);
        trends.put("returnsIncluded",BOOL);
        trends.put("returnsSummary",nullable(Map.of("byCurrency",money,"returnCount",Map.of("type","integer"),
            "returnRate",Map.of("type",List.of("number","null")),"topCustomers",limited(50,OBJECT),"topProducts",limited(50,OBJECT))));
        paths.put("/analytics/sales-trends",analysis("sales-trends","销售趋势需 sales.order.read，出库口径、交付率和退货另需 sales.out.read，比例为百分比",trends));
        paths.put("/analytics/inventory",analysis("inventory","库存分析需 inventory.stock.view，参考货值另需 master.supplierMaterialPrice.read",
            Map.of("safetyStockAlerts",object(Map.of("totalAlertCount",Map.of("type","integer"),"belowSafety",limited(50,OBJECT),"aboveMax",limited(50,OBJECT))),
                "dormantStock",object(Map.of("agingBasis",Map.of("const","LAST_MOVEMENT_DAYS"),"items",limited(50,OBJECT))),
                "warehouseDistribution",limited(100,OBJECT),"warehouseDistributionTruncated",BOOL,
                "categoryDistribution",limited(100,OBJECT),"categoryDistributionTruncated",BOOL,"valuationIncluded",BOOL,
                "referenceValuation",nullable(Map.of("costBasis",TEXT,"disclaimer",TEXT,"pricedSkuCount",Map.of("type","integer"),
                    "missingPriceSkuCount",Map.of("type","integer"),"byCurrency",money,"byCategory",limited(100,OBJECT),"byCategoryTruncated",BOOL,"topProducts",array(OBJECT))))));
        var integer=Map.of("type","integer");
        paths.put("/analytics/inventory-movements",analysis("inventory-movements","库存收发需 inventory.stock.view，最近流水按整个筛选区间返回",
            Map.of("page",integer,"size",integer,"items",limited(50,object(fields("code name spec unit openingQty inQty outQty closingQty"))),
                "recentTxns",limited(50,object(fields("code name spec unit billDate billType billNo warehouseCode qtyDelta qtyOnHandAfter"))),
                "txnsTruncated",BOOL,"totalTxnCount",integer)));
        var bottleneck=object(fields("materialCode materialName spec unit issueWarehouseCode requiredQty availableQty shortageQty unissuedQty supportedSets bottleneck"));
        var document=object(Map.of("billNo",TEXT,"materialCount",integer,"shortageCount",integer,
            "kittingRate",Map.of("type",List.of("number","null")),"truncated",BOOL,"bottlenecks",limited(100,bottleneck)));
        paths.put("/analytics/bom-kitting",analysis("bom-kitting","需 inventory.stock.view 与 production.task.read。只传 productCode 和 qty 试算，采购在途另需 purchase.order.read。或指定 mode 查现单",
            Map.of("purchaseIncluded",BOOL,"canFulfill",BOOL,"maxProducibleQty",integer,"components",limited(100,OBJECT),
                "truncated",BOOL,"bottlenecks",limited(100,OBJECT),"mode",TEXT,"page",integer,"size",integer,"items",limited(50,document))));
        var sales=tradeNet(true,money);
        var purchases=tradeNet(false,money);
        var margin=fields("costBasis disclaimer coverageNote currency pricedNetAmount marginAmount pricedLineCount missingCostLineCount");
        margin.put("marginRate",Map.of("type",List.of("number","null")));
        for (String key:List.of("topProducts","bottomProducts","topCustomers","bottomCustomers")) margin.put(key,limited(50,OBJECT));
        margin.put("previousYear",object(Map.copyOf(margin)));
        margin.put("marginGrowthRate",Map.of("type",List.of("number","null")));
        paths.put("/analytics/trade-and-margin",analysis("trade-and-margin","至少需 sales.out.read 或 purchase.in.read，扣减采购退货另需 purchase.return.read。估算毛利需销售出库和供应商价格读取权，入库取价另需 purchase.in.read",
            Map.of("salesIncluded",BOOL,"salesOutboundNet",sales,"purchaseIncluded",BOOL,"purchaseInboundNet",purchases,
                "marginIncluded",BOOL,"referenceMargin",nullable(margin))));
    }

    private static Map<String,Object> metrics(String names) {
        var result=fields(names);
        for (var key:result.keySet()) {
            if (key.endsWith("Count") || key.equals("totalAuditedReports") || key.endsWith("Days") || key.equals("count"))
                result.put(key,Map.of("type",List.of("integer","null")));
            if (key.endsWith("Rate") || key.endsWith("Price") || key.equals("qtyBalance")) result.put(key,Map.of("type",List.of("number","null")));
            if (key.endsWith("Included") || key.endsWith("Truncated") || key.equals("truncated"))
                result.put(key,Map.of("type",List.of("boolean","null")));
        }
        return result;
    }

    private static void ranking(Map<String,Object> props,String key,String names,boolean gated) {
        props.put(key,Map.of("type",gated?List.of("array","null"):"array","items",object(metrics(names)),"maxItems",50));
        props.put(key+"Truncated",gated?Map.of("type",List.of("boolean","null")):BOOL);
    }

    private static void operations(Map<String,Object> paths) {
        String product="productCode productName spec unit ";
        String supplier="supplierCode supplierName ";
        var purchase=metrics("rankingBasis rankingCurrency rankingNote overdueOrderCount overdueLineCount truncated receiptsIncluded returnsIncluded");
        var money=metrics("currency totalAmount totalQty orderCount knownBaseNetAmount missingFxCount distinctSupplierCount distinctProductCount");
        money.put("byCurrency",array(object(metrics("currency amount qty orderCount"))));
        purchase.put("summary",object(money));
        var receipts=new LinkedHashMap<>(money);
        receipts.put("basisNote",TEXT);
        purchase.put("receiptsSummary",nullable(receipts));
        var comparison=metrics("dateFrom dateTo changeBasis changeNote changeCurrency qtyDelta amountDelta");
        for (var key:List.of("growingSuppliers","decliningSuppliers"))
            ranking(comparison,key,supplier+"currentQty previousQty qtyDelta amountDelta changeBasis changeCurrency",false);
        comparison.put("supplierChangeSummary",object(metrics("growingCount decliningCount newCount flatCount churnedCount")));
        purchase.put("comparison",nullable(comparison));
        for (var key:List.of("topSuppliersByAmount","topSuppliersByQty"))
            ranking(purchase,key,supplier+"rank qty amount currency knownBaseNetAmount missingFxCount orderCount",false);
        purchase.put("overduePurchaseOrders",limited(50,object(metrics(supplier+"billNo dueDate overdueDays lineCount remainingQty"))));
        ranking(purchase,"onTimeDelivery",supplier+"dueLineCount onTimeLineCount onTimeRate",true);
        ranking(purchase,"priceVolatility",product+"currency latestPrice previousPrice priceDelta changeRate latestDate",true);
        var returns=new LinkedHashMap<>(money);
        returns.putAll(metrics("returnRate rateBasis"));
        ranking(returns,"topSuppliers",supplier+"rank qty amount currency",false);
        ranking(returns,"topProducts",product+"rank qty amount currency",false);
        purchase.put("returnsSummary",nullable(returns));
        paths.put("/analytics/purchase",analysis("purchase","需 purchase.order.read，准交与入库单价需 purchase.in.read，退货及入库扣减另需 purchase.return.read",purchase));

        var production=metrics("tasksIncluded scrapIncluded routingIncluded overdueTaskCount");
        ranking(production,"workshopOutput","workshop workshopCode plannedQty completedQty finalScrapQty achievementRate",true);
        ranking(production,"overdueTasks","billNo dueDate overdueDays remainingQty",true);
        var scrap=metrics("totalQty");
        ranking(scrap,"topProducts",product+"workshop workshopCode kind scrapQty",false);
        production.put("scrapSummary",nullable(Map.of("MATERIAL",object(scrap),"COMPLETION_FINAL",object(scrap),
            "OUTSOURCING",object(scrap),"OUTSOURCING_POOL",object(scrap))));
        var routing=metrics("enabledRoutingCount stepsIncluded");
        ranking(routing,"steps","stepName execMode taskCount",true);
        production.put("routingSummary",nullable(routing));
        paths.put("/analytics/production",analysis("production","production.task.read 查产量，production.document.read 查四类报废，至少具备其一。路线另需 production.routing.read，工序分布还需任务权",production));

        var outsourcing=metrics("vendorCount materialCount balanceCount truncated periodIncluded openWorkOrderCount overdueWorkOrderCount feeNote");
        outsourcing.put("vendorPoolBalances",limited(50,object(metrics(product+"vendorCode vendorName qtyBalance"))));
        for (var key:List.of("openWorkOrders","overdueWorkOrders"))
            ranking(outsourcing,key,"billNo vendorCode vendorName dueDate remainingQty overdueQty",false);
        outsourcing.put("periodSummary",nullable(metrics("issuedQty receivedQty returnedQty materialReturnedQty scrapQty poolScrapQty")));
        paths.put("/analytics/outsourcing",analysis("outsourcing","需 production.document.read，实时在制及毛坯池，成对传日期另查区间收发报废",outsourcing));

        var quality=metrics("truncated");
        quality.put("summary",object(metrics("totalAuditedReports passedCount failedCount voidedCount draftCount passRate")));
        ranking(quality,"failedReports","reportNo productCode productName spec inspectedAt",false);
        ranking(quality,"topDefectiveProducts","productCode productName spec auditedCount failedCount defectRate",false);
        ranking(quality,"topOutOfToleranceItems","productCode itemId itemName outOfToleranceCount failedReportCount",false);
        quality.put("openFailedTodos",object(Map.of("count",Map.of("type","integer"),"truncated",BOOL,
            "items",limited(20,object(fields("reportNo summary dueDate"))))));
        paths.put("/analytics/quality",analysis("quality","需 quality.inspection.view，合格率仅按已有结论的批次计算，待办按当前状态",quality));

        var brief=metrics("window dateFrom dateTo asOfDate");
        brief.put("includedSections",limited(7,TEXT));
        brief.put("excludedSections",limited(7,TEXT));
        for (String name:OpenAccess.BRIEF.keySet()) brief.put(name+"Included",BOOL);
        var outbound=metrics("orderCount netQty byCurrencyTruncated");
        outbound.put("byCurrency",limited(100,object(metrics("currency orderCount qty amount"))));
        brief.put("outbound",nullable(outbound));
        var sales=new LinkedHashMap<>(outbound);
        sales.putAll(metrics("overdueOrderCount draftOrderCount outboundIncluded"));
        sales.put("outbound",nullable(outbound));
        brief.put("sales",nullable(sales));
        brief.put("inventory",nullable(metrics("belowSafetyCount aboveMaxCount")));
        brief.put("purchase",nullable(metrics("orderCount overdueOrderCount draftOrderCount")));
        brief.put("production",nullable(metrics("openTaskCount overdueTaskCount newTaskCount")));
        brief.put("outsourcing",nullable(metrics("openWorkOrderCount overdueWorkOrderCount balanceCount")));
        brief.put("quality",nullable(metrics("totalAuditedReports failedCount passRate openFailedTodoCount")));
        paths.put("/analytics/boss-brief",analysis("boss-brief","账套今日、周一或月初至今，至少一项读取权，按区块授权 "+new TreeMap<>(OpenAccess.BRIEF),brief));
    }

    public static Map<String,Object> document() {
        var paths=new LinkedHashMap<String,Object>();
        paths.put("/openapi.json",operation("接口文档（也可通过登录会话读取）",OBJECT,List.of(),null));
        paths.put("/whoami",operation("当前密钥",object(Map.of("name",TEXT,"accountName",TEXT,"accountCode",TEXT,
            "scopes",array(TEXT),"allowWriteDraft",BOOL,"expiresAt",Map.of("type",List.of("string","null"),"format","date-time"))),List.of(),null));
        paths.put("/stock",page("实时库存","code name spec unit warehouseCode stockOnHand stockReserved stockAvailable stockInTransit","q","warehouseCode"));
        paths.put("/materials",page("物料资料","code name spec unit category warehouseCode defaultSalePrice","q"));
        paths.put("/shortage",shortage());
        paths.put("/analytics/sales",salesAnalytics());
        analytics(paths);
        operations(paths);
        paths.put("/sales-orders",order(true));
        paths.put("/purchase-orders",order(false));
        paths.put("/production-tasks",page("生产进度","billNo lineNo productCode productName spec qty completedQty issuedQty workshop dueDate status","q","status"));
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
