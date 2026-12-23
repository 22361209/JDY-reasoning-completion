package com.jdy.erp.purchase.api;

import java.util.Map;
import java.util.Set;
import com.jdy.erp.purchase.application.RequisitionOrders;
import com.fasterxml.jackson.databind.JsonNode;
import com.jdy.erp.shared.application.PurchaseWriteCoordinator;

import com.jdy.erp.purchase.application.PurchaseRequisitionAppService;
import com.jdy.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest;
import com.jdy.erp.shared.application.DocumentAction;
import com.jdy.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/purchase-requisitions")
public class PurchaseRequisitionController {
    private final RequisitionOrders orders;
    private final PurchaseWriteCoordinator writes;
    private final PurchaseRequisitionAppService appService;

    public PurchaseRequisitionController(RequisitionOrders orders, PurchaseWriteCoordinator writes, PurchaseRequisitionAppService appService) {
        this.orders=orders;
        this.writes = writes;
        this.appService = appService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    private static void fields(JsonNode node,String... allowed) {
        var names=Set.of(allowed);
        if (node==null || !node.isObject()) throw invalid();
        node.fieldNames().forEachRemaining(key->{if (!names.contains(key)) throw invalid();});
    }

    private static org.springframework.web.server.ResponseStatusException invalid() {
        return new org.springframework.web.server.ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查请购请求字段");
    }

    private void validateLines(JsonNode body,boolean manual) {
        if (body.has("currency") && body.has("currencyCode")) throw invalid();
        for (var line:body.path("lines")) {
            fields(line,"id","qty","productId","productCode","supplierId","supplierCode","warehouseCode",
                "unitPrice","taxRate","taxIncluded","originalUnitPrice","partnerMappingId","mappingVersion",
                "priceVersion","priceSource","partnerMaterialCode","partnerMaterialName","needDate",
                "planDeliveryDate","lineRemark","currencyCode","exchangeRate","fxStatus");
            if (line.hasNonNull("priceSource") && !Set.of("MANUAL","UNPRICED","MAPPING").contains(line.path("priceSource").asText()))
                throw invalid();
            if (manual && (line.has("id") || line.has("priceSource"))) throw invalid();
        }
    }

    @PostMapping("/manual")
    @RequireDocumentPermission(type="purchaseRequisition",action=DocumentAction.CREATE)
    public Map<String,Object> manual(@RequestBody String raw) {
        var body=writes.body(raw);
        fields(body,"requestId","currency","currencyCode","exchangeRate","remark","lines");
        validateLines(body,true);
        var request=writes.parse(raw,PurchaseRequisitionDraftRequest.class);
        var result=writes.execute("purchaseRequisition",null,"MANUAL",null,body,()->appService.saveDraft(request));
        if (!result.containsKey("replayed")) return result;
        var response=new java.util.LinkedHashMap<>(appService.detail(result.get("billNo").toString()));
        for (String key:java.util.List.of("billNo","id","version")) response.put(key,result.get(key));
        return response;
    }

    @PostMapping("/{billNo}/orders/preview")
    @RequireDocumentPermission(type="purchaseOrder",action=DocumentAction.CREATE)
    public Map<String,Object> preview(@PathVariable String billNo,@RequestBody String raw) {
        return convert(billNo,raw,true);
    }

    @PostMapping("/{billNo}/orders")
    @RequireDocumentPermission(type="purchaseOrder",action=DocumentAction.CREATE)
    public Map<String,Object> orders(@PathVariable String billNo,@RequestBody String raw) {
        return convert(billNo,raw,false);
    }

    private Map<String,Object> convert(String no,String raw,boolean preview) {
        var body=writes.body(raw);
        fields(body,"id","expectedVersion","lines","allRemaining","confirmDrafts","requestId");
        for (var line:body.path("lines")) fields(line,"lineId","qty");
        var request=writes.parse(raw,RequisitionOrders.Selection.class);
        return writes.execute("purchaseRequisition",no,preview?"PREVIEW":"ORDERS",null,body,
            ()->orders.convert(no,request,preview));
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.CREATE)
    public Map<String, Object> saveDraft(@RequestBody String raw, jakarta.servlet.http.HttpServletResponse response) {
        var body = writes.body(raw);
        fields(body,"id","documentId","billNo","expectedVersion","currency","currencyCode","exchangeRate","remark","lines","requestId");
        validateLines(body,false);
        if (!body.hasNonNull("billNo")) throw invalid();
        var request = writes.parse(raw, PurchaseRequisitionDraftRequest.class);
        if (request.billNo() == null || request.billNo().isBlank()) response.setStatus(HttpStatus.CREATED.value());
        return writes.execute("purchaseRequisition", request.billNo(), "SAVE", null, body, () -> {
            return appService.saveDraft(request);
        });
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) String raw) {
        var body=writes.body(raw);
        return writes.execute("purchaseRequisition", billNo, "AUDIT", null, body, () -> {
            return appService.audit(billNo);
        });
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) String raw) {
        var body=writes.body(raw);
        return writes.execute("purchaseRequisition", billNo, "REVERSE", null, body, () -> {
            return appService.reverse(billNo);
        });
    }

    @PostMapping("/{billNo}/push-down")
    @RequireDocumentPermission(type = "purchasePlan", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushDown(@PathVariable String billNo) {
        throw PurchasePlanController.retired();
    }

    @org.springframework.web.bind.annotation.DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.DELETE)
    public Map<String, Object> delete(@PathVariable String billNo, @RequestBody(required = false) String raw) {
        var body=writes.body(raw);
        return writes.execute("purchaseRequisition", billNo, "DELETE", null, body, () -> {
            return appService.delete(billNo);
        });
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "purchaseRequisition", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody(required = false) String raw) {
        var body=writes.body(raw);
        var request = writes.parse(body, ReasonRequest.class);
        return writes.execute("purchaseRequisition", billNo, "VOID", null, body, () -> {
            return appService.voidBill(billNo, request.reason());
        });
    }

    public record ReasonRequest(String reason) {}
}
