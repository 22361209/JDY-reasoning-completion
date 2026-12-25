package com.bld.erp.purchase.api;

import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.shared.application.PurchaseWriteCoordinator;

import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.purchase.application.PurchaseOrderAppService;
import com.bld.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderDraftRequest;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/purchase-orders")
public class PurchaseOrderController {
    private final PurchaseWriteCoordinator writes;
    private final PurchaseOrderAppService appService;
    private final DocumentLockService lockService;

    public PurchaseOrderController(PurchaseWriteCoordinator writes, PurchaseOrderAppService appService, DocumentLockService lockService) {
        this.writes = writes;
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @GetMapping("/selectable-lines")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.CREATE)
    public Map<String, Object> selectableLines(@RequestParam String supplierCode) {
        return appService.selectableLines(supplierCode);
    }

    @GetMapping("/selectable-requisition-lines")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.CREATE)
    public Map<String, Object> selectableRequisitionLines(@RequestParam String supplierCode, @RequestParam(required=false) String editingBillNo) {
        return appService.selectableRequisitionLines(supplierCode,editingBillNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.CREATE)
    public Map<String, Object> saveDraft(@RequestBody String raw, jakarta.servlet.http.HttpServletResponse response) {
        var body = writes.body(raw);
        var request = writes.parse(raw, PurchaseOrderDraftRequest.class);
        if (request.billNo() == null || request.billNo().isBlank()) response.setStatus(HttpStatus.CREATED.value());
        return writes.execute("purchaseOrder", request.billNo(), "SAVE", null, body, () -> {
            lockService.assertWritable("purchaseOrder", request.billNo());
            var result = appService.saveDraft(request);
            lockService.releaseIfOwned("purchaseOrder", String.valueOf(result.getOrDefault("billNo", request.billNo())));
            return result;
        });
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseOrder", billNo, "AUDIT", null, body, () -> {
            return appService.audit(billNo);
        });
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseOrder", billNo, "REVERSE", null, body, () -> {
            return appService.reverse(billNo);
        });
    }

    @org.springframework.web.bind.annotation.DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.DELETE)
    public Map<String, Object> delete(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseOrder", billNo, "DELETE", null, body, () -> {
            return appService.delete(billNo);
        });
    }
}
