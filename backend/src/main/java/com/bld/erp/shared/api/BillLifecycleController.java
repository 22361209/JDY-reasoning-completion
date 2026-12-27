package com.bld.erp.shared.api;

import java.util.Map;
import com.bld.erp.production.application.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.shared.application.PurchaseWriteCoordinator;

import com.bld.erp.purchase.application.PurchaseInAppService;
import com.bld.erp.purchase.application.PurchaseOrderAppService;
import com.bld.erp.purchase.application.PurchaseReturnAppService;

import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@RestController
@RequestMapping("/api/document-lifecycle")
@RequireDocumentPermission(action = DocumentAction.AUDIT)
public class BillLifecycleController {
    private final PurchaseWriteCoordinator writes;
    private final ProductionWriteCoordinator production;
    private final ProductionTaskAppService tasks;
    private final MaterialIssueAppService issues;
    private final MaterialReturnAppService materials;
    private final MaterialScrapAppService scraps;
    private final ProductInAppService completions;

    private VoidRequest productionVoid(JsonNode body) {
        String reason=ProductionWriteCoordinator.reason(body);
        if (reason.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请填写作废原因");
        var credentials=writes.parse(body,VoidRequest.class);
        return new VoidRequest(reason,credentials.username(),credentials.password());
    }

    private Map<String,Object> productionBatch(String type,String action,JsonNode body) {
        String reason=ProductionWriteCoordinator.reason(body);
        var verified=action.equals("void") ? productionVoid(body) : null;
        return lifecycleService.withBatchAuthorization(verified,()->production.batch(type,action.toUpperCase(java.util.Locale.ROOT),body,no -> switch(action) {
            case "close" -> lifecycleService.closeBill(target(type),no,reason);
            case "unclose" -> lifecycleService.reopenBill(target(type),no,reason);
            case "freeze" -> lifecycleService.freezeBill(target(type),no,reason);
            case "unfreeze" -> lifecycleService.unfreezeBill(target(type),no,reason);
            case "void" -> lifecycleService.voidBill(target(type),no,verified);
            case "delete" -> switch(type) {
                case "materialReturn" -> materials.deleteDraft(no);
                case "materialScrap" -> scraps.deleteDraft(no);
                default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"该生产单据不能删除");
            };
            default -> switch(type) {
                case "productionTask" -> action.equals("audit") ? tasks.auditTask(no) : tasks.reverseTask(no);
                case "productionPlan" -> action.equals("audit") ? tasks.auditPlan(no) : tasks.reversePlan(no);
                case "materialIssue" -> action.equals("audit") ? issues.audit(no) : issues.reverse(no);
                case "materialReturn" -> action.equals("audit") ? materials.audit(no) : materials.reverse(no);
                case "materialScrap" -> action.equals("audit") ? scraps.audit(no) : scraps.reverse(no);
                case "productIn" -> action.equals("audit") ? completions.audit(no) : completions.reverse(no);
                default -> throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"不支持的生产类型");
            };
        }));
    }

    private static final Map<String, BillLifecycleTarget> TARGETS = Map.ofEntries(
        Map.entry("salesQuote", new BillLifecycleTarget("sales_quote", "sales_quote_line", "quote_id", "SALES", "sales_quote")),
        Map.entry("salesOrder", new BillLifecycleTarget("sales_order", "sales_order_line", "order_id", "SALES", "sales_order")),
        Map.entry("deliveryNotice", new BillLifecycleTarget("delivery_notice", "delivery_notice_line", "bill_id", "SALES", "delivery_notice")),
        Map.entry("purchaseOrder", new BillLifecycleTarget("purchase_order", "purchase_order_line", "order_id", "PURCHASE", "purchase_order")),
        Map.entry("productionPlan", new BillLifecycleTarget("production_plan", "production_plan_line", "plan_id", "PRODUCTION", "production_plan")),
        Map.entry("productionTask", new BillLifecycleTarget("production_task", "production_task_material_snapshot", "task_id", "PRODUCTION", "production_task")),
        Map.entry("salesOut", new BillLifecycleTarget("sales_out", "sales_out_line", "bill_id", "SALES", "sales_out")),
        Map.entry("salesReturn", new BillLifecycleTarget("sales_return", "sales_return_line", "bill_id", "SALES", "sales_return")),
        Map.entry("purchaseIn", new BillLifecycleTarget("purchase_in", "purchase_in_line", "bill_id", "PURCHASE", "purchase_in")),
        Map.entry("purchaseReturn", new BillLifecycleTarget("purchase_return", "purchase_return_line", "bill_id", "PURCHASE", "purchase_return")),
        Map.entry("materialIssue", new BillLifecycleTarget("production_material_issue", "production_material_issue_line", "issue_id", "PRODUCTION", "production_material_issue")),
        Map.entry("materialReturn", new BillLifecycleTarget("production_material_return", "production_material_return_line", "return_id", "PRODUCTION", "production_material_return")),
        Map.entry("materialScrap", new BillLifecycleTarget("production_material_scrap", "production_material_scrap_line", "scrap_id", "PRODUCTION", "production_material_scrap")),
        Map.entry("productIn", new BillLifecycleTarget("production_completion", "production_completion_line", "completion_id", "PRODUCTION", "production_completion")),
        Map.entry("otherStockIn", new BillLifecycleTarget("other_stock_in", "other_stock_in_line", "bill_id", "INVENTORY", "other_stock_in")),
        Map.entry("otherStockOut", new BillLifecycleTarget("other_stock_out", "other_stock_out_line", "bill_id", "INVENTORY", "other_stock_out")),
        Map.entry("stockTransfer", new BillLifecycleTarget("stock_transfer", "stock_transfer_line", "bill_id", "INVENTORY", "stock_transfer")),
        Map.entry("stockCount", new BillLifecycleTarget("stock_count", "stock_count_line", "bill_id", "INVENTORY", "stock_count")),
        Map.entry("stockCountGain", new BillLifecycleTarget("stock_count_gain", "stock_count_gain_line", "bill_id", "INVENTORY", "stock_count_gain")),
        Map.entry("stockCountLoss", new BillLifecycleTarget("stock_count_loss", "stock_count_loss_line", "bill_id", "INVENTORY", "stock_count_loss"))
    );

    private final BillLifecycleService lifecycleService;

    private final PurchaseInAppService receipts;
    private final PurchaseReturnAppService returns;
    private final PurchaseOrderAppService orders;

    public BillLifecycleController(ProductionWriteCoordinator production, ProductionTaskAppService tasks,
                                   MaterialIssueAppService issues, MaterialReturnAppService materials,
                                   MaterialScrapAppService scraps, ProductInAppService completions,
                                   PurchaseWriteCoordinator writes, BillLifecycleService lifecycleService, PurchaseInAppService receipts,
                                   PurchaseReturnAppService returns, PurchaseOrderAppService orders) {
        this.production=production;
        this.tasks=tasks;
        this.issues=issues;
        this.materials=materials;
        this.scraps=scraps;
        this.completions=completions;
        this.writes = writes;
        this.lifecycleService = lifecycleService;
        this.receipts = receipts;
        this.returns = returns;
        this.orders = orders;
    }

    @PostMapping("/{type}/actions/batch/{action:audit|close|unclose|freeze|unfreeze}")
    public Map<String,Object> batchAudit(@PathVariable String type, @PathVariable String action, @RequestBody JsonNode body) {
        if (ProductionWriteCoordinator.supports(type)) return productionBatch(type,action,body);
        String reason = body.path("reason").asText("");
        return writes.batch(type,action.toUpperCase(java.util.Locale.ROOT),body,no -> switch(action) {
            case "close" -> lifecycleService.closeBill(target(type),no,reason);
            case "unclose" -> lifecycleService.reopenBill(target(type),no,reason);
            case "freeze" -> lifecycleService.freezeBill(target(type),no,reason);
            case "unfreeze" -> lifecycleService.unfreezeBill(target(type),no,reason);
            default -> switch(type) {
                case "purchaseOrder" -> orders.audit(no);
                case "purchaseIn" -> receipts.audit(no);
                default -> returns.audit(no);
            };
        });
    }

    @PostMapping("/{type}/actions/batch/reverse")
    @RequireDocumentPermission(action = DocumentAction.REVERSE)
    public Map<String,Object> batchReverse(@PathVariable String type, @RequestBody JsonNode body) {
        if (ProductionWriteCoordinator.supports(type)) return productionBatch(type,"reverse",body);
        return writes.batch(type,"REVERSE",body,no -> switch(type) {
            case "purchaseOrder" -> orders.reverse(no);
            case "purchaseIn" -> receipts.reverse(no);
            default -> returns.reverse(no);
        });
    }

    @PostMapping("/{type}/actions/batch/{action:void|delete}")
    @RequireDocumentPermission(action = DocumentAction.DELETE)
    public Map<String,Object> batchDelete(@PathVariable String type, @PathVariable String action, @RequestBody JsonNode body) {
        if (ProductionWriteCoordinator.supports(type)) return productionBatch(type,action,body);
        String reason = writes.validateBatch(type,body);
        if (action.equals("void") && reason.isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写作废原因");
        var request = action.equals("void") ? writes.parse(body,VoidRequest.class) : null;
        return lifecycleService.withBatchAuthorization(request, () -> writes.batch(type,action.toUpperCase(java.util.Locale.ROOT),body,no -> switch(type) {
            case "purchaseOrder" -> request==null ? orders.delete(no) : orders.voidBill(no,request);
            case "purchaseIn" -> request==null ? receipts.delete(no) : receipts.voidBill(no,request);
            default -> request==null ? returns.delete(no) : returns.voidBill(no,request);
        }));
    }

    @PostMapping("/{type}/{billNo}/close")
    public Map<String, Object> close(@PathVariable String type, @PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"CLOSE",body,() -> lifecycleService.closeBill(target(type), billNo, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.closeBill(target(type), billNo, request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "CLOSE", null, body, () -> {
            return lifecycleService.closeBill(target(type), billNo, request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/unclose")
    public Map<String, Object> unclose(@PathVariable String type, @PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = body == null ? null : writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"UNCLOSE",body,() -> lifecycleService.reopenBill(target(type), billNo, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.reopenBill(target(type), billNo, request == null ? null : request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "UNCLOSE", null, body, () -> {
            return lifecycleService.reopenBill(target(type), billNo, request == null ? null : request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/freeze")
    public Map<String, Object> freeze(@PathVariable String type, @PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"FREEZE",body,() -> lifecycleService.freezeBill(target(type), billNo, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.freezeBill(target(type), billNo, request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "FREEZE", null, body, () -> {
            return lifecycleService.freezeBill(target(type), billNo, request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/unfreeze")
    public Map<String, Object> unfreeze(@PathVariable String type, @PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = body == null ? null : writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"UNFREEZE",body,() -> lifecycleService.unfreezeBill(target(type), billNo, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.unfreezeBill(target(type), billNo, request == null ? null : request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "UNFREEZE", null, body, () -> {
            return lifecycleService.unfreezeBill(target(type), billNo, request == null ? null : request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/void")
    @RequireDocumentPermission(action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String type, @PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, VoidRequest.class);
        if (ProductionWriteCoordinator.supports(type)) {
            var verified=productionVoid(body);
            return lifecycleService.withBatchAuthorization(verified,()->production.execute(type,billNo,"VOID",body,
                ()->lifecycleService.voidBill(target(type),billNo,verified)));
        }
        if (!type.startsWith("purchase")) {
            return lifecycleService.voidBill(target(type), billNo, request);
        }
        target(type);
        writes.requireVoidReason(body);
        return lifecycleService.withBatchAuthorization(request, () -> writes.execute(type, billNo, "VOID", null, body, () -> {
            return switch (type) {
                case "purchaseIn" -> receipts.voidBill(billNo, request);
                case "purchaseReturn" -> returns.voidBill(billNo, request);
                case "purchaseOrder" -> orders.voidBill(billNo, request);
                default -> lifecycleService.voidBill(target(type), billNo, request);
            };
        }));
    }

    @PostMapping("/{type}/{billNo}/lines/{lineNo}/close")
    public Map<String, Object> closeLine(@PathVariable String type, @PathVariable String billNo, @PathVariable int lineNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"LINE_CLOSE",ProductionWriteCoordinator.lineCommand(body,lineNo),() -> lifecycleService.setLineClosed(target(type), billNo, lineNo, true, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.setLineClosed(target(type), billNo, lineNo, true, request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "LINE_CLOSE", lineNo, body, () -> {
            return lifecycleService.setLineClosed(target(type), billNo, lineNo, true, request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/lines/{lineNo}/unclose")
    public Map<String, Object> uncloseLine(@PathVariable String type, @PathVariable String billNo, @PathVariable int lineNo, @RequestBody(required = false) JsonNode body) {
        var request = body == null ? null : writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"LINE_UNCLOSE",ProductionWriteCoordinator.lineCommand(body,lineNo),() -> lifecycleService.setLineClosed(target(type), billNo, lineNo, false, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.setLineClosed(target(type), billNo, lineNo, false, request == null ? null : request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "LINE_UNCLOSE", lineNo, body, () -> {
            return lifecycleService.setLineClosed(target(type), billNo, lineNo, false, request == null ? null : request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/lines/{lineNo}/freeze")
    public Map<String, Object> freezeLine(@PathVariable String type, @PathVariable String billNo, @PathVariable int lineNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"LINE_FREEZE",ProductionWriteCoordinator.lineCommand(body,lineNo),() -> lifecycleService.setLineFrozen(target(type), billNo, lineNo, true, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.setLineFrozen(target(type), billNo, lineNo, true, request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "LINE_FREEZE", lineNo, body, () -> {
            return lifecycleService.setLineFrozen(target(type), billNo, lineNo, true, request.reason());
        });
    }

    @PostMapping("/{type}/{billNo}/lines/{lineNo}/unfreeze")
    public Map<String, Object> unfreezeLine(@PathVariable String type, @PathVariable String billNo, @PathVariable int lineNo, @RequestBody(required = false) JsonNode body) {
        var request = body == null ? null : writes.parse(body, ReasonRequest.class);
        if (ProductionWriteCoordinator.supports(type))
            return production.execute(type,billNo,"LINE_UNFREEZE",ProductionWriteCoordinator.lineCommand(body,lineNo),() -> lifecycleService.setLineFrozen(target(type), billNo, lineNo, false, ProductionWriteCoordinator.reason(body)));
        if (!type.startsWith("purchase")) {
            return lifecycleService.setLineFrozen(target(type), billNo, lineNo, false, request == null ? null : request.reason());
        }
        target(type);
        return writes.execute(type, billNo, "LINE_UNFREEZE", lineNo, body, () -> {
            return lifecycleService.setLineFrozen(target(type), billNo, lineNo, false, request == null ? null : request.reason());
        });
    }

    private BillLifecycleTarget target(String type) {
        var target = TARGETS.get(type);
        if (target == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "不支持的单据类型");
        }
        return target;
    }

    public record ReasonRequest(String reason) {
    }
}
