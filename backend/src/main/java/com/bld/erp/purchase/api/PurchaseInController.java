package com.bld.erp.purchase.api;

import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.shared.application.PurchaseWriteCoordinator;

import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.purchase.application.PurchaseInAppService;
import com.bld.erp.purchase.application.PurchaseInAppService.PurchaseInDraftRequest;
import com.bld.erp.purchase.application.PurchaseInAppService.RedReverseRequest;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/purchase-ins")
public class PurchaseInController {
    private final BillLifecycleService lifecycle;
    private final PurchaseWriteCoordinator writes;
    private final PurchaseInAppService appService;
    private final DocumentLockService lockService;

    public PurchaseInController(PurchaseWriteCoordinator writes, PurchaseInAppService appService, DocumentLockService lockService,
            BillLifecycleService lifecycle) {
        this.lifecycle = lifecycle;
        this.writes = writes;
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/policy/direct")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.CREATE)
    public Map<String,Boolean> directPolicy() {
        return Map.of("directPurchaseIn",appService.directPurchaseAllowed());
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.CREATE)
    public Map<String, Object> saveDraft(@RequestBody String raw, jakarta.servlet.http.HttpServletResponse response) {
        var body = writes.body(raw);
        var request = writes.parse(raw, PurchaseInDraftRequest.class);
        if (request.billNo() == null || request.billNo().isBlank()) response.setStatus(HttpStatus.CREATED.value());
        return writes.execute("purchaseIn", request.billNo(), "SAVE", null, body, () -> {
            lockService.assertWritable("purchaseIn", request.billNo());
            var result = appService.saveDraft(request);
            lockService.releaseIfOwned("purchaseIn", String.valueOf(result.getOrDefault("billNo", request.billNo())));
            return result;
        });
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseIn", billNo, "AUDIT", null, body, () -> {
            return appService.audit(billNo);
        });
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseIn", billNo, "REVERSE", null, body, () -> {
            return appService.reverse(billNo);
        });
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.DELETE)
    public Map<String, Object> delete(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseIn", billNo, "DELETE", null, body, () -> {
            return appService.delete(billNo);
        });
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        writes.requireVoidReason(body);
        var request = writes.parse(body, VoidRequest.class);
        return lifecycle.withBatchAuthorization(request, () ->
            writes.execute("purchaseIn", billNo, "VOID", null, body, () -> appService.voidBill(billNo, request)));
    }

    @PostMapping("/{billNo}/red-reverse")
    @RequireDocumentPermission(type = "purchaseIn", action = DocumentAction.REVERSE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> redReverse(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, RedReverseRequest.class);
        return writes.execute("purchaseIn", billNo, "RED_REVERSE", null, body, () -> {
            return appService.redReverse(billNo, request);
        });
    }
}
