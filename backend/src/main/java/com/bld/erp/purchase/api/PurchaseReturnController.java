package com.bld.erp.purchase.api;

import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.shared.application.PurchaseWriteCoordinator;

import com.bld.erp.purchase.application.PurchaseReturnAppService;
import com.bld.erp.purchase.application.PurchaseReturnAppService.PurchaseReturnDraftRequest;
import com.bld.erp.purchase.application.PurchaseReturnAppService.ReplenishmentReviewRequest;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/purchase-returns")
public class PurchaseReturnController {
    private final BillLifecycleService lifecycle;
    private final PurchaseWriteCoordinator writes;
    private final PurchaseReturnAppService appService;
    private final DocumentLockService lockService;

    public PurchaseReturnController(PurchaseWriteCoordinator writes, PurchaseReturnAppService appService, DocumentLockService lockService,
            BillLifecycleService lifecycle) {
        this.lifecycle = lifecycle;
        this.writes = writes;
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @GetMapping("/selectable-lines")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.CREATE)
    public Map<String, Object> selectableLines(@RequestParam String supplierCode) {
        return appService.selectableLines(supplierCode);
    }

    @GetMapping("/{billNo}/replenishment-preview")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.READ)
    public Map<String, Object> replenishmentPreview(@PathVariable String billNo) {
        return appService.replenishmentPreview(billNo);
    }

    @PostMapping("/{billNo}/replenishment-review")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.AUDIT)
    public Map<String, Object> reviewReplenishment(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        var request = writes.parse(body, ReplenishmentReviewRequest.class);
        return writes.execute("purchaseReturn", billNo, "REVIEW_REPLENISHMENT", null, body, () -> {
            lockService.assertWritable("purchaseReturn", billNo);
            return appService.reviewReplenishment(billNo, request);
        });
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.CREATE)
    public Map<String, Object> saveDraft(@RequestBody String raw, jakarta.servlet.http.HttpServletResponse response) {
        var body = writes.body(raw);
        var request = writes.parse(raw, PurchaseReturnDraftRequest.class);
        if (request.billNo() == null || request.billNo().isBlank()) response.setStatus(HttpStatus.CREATED.value());
        return writes.execute("purchaseReturn", request.billNo(), "SAVE", null, body, () -> {
            lockService.assertWritable("purchaseReturn", request.billNo());
            var result = appService.saveDraft(request);
            lockService.releaseIfOwned("purchaseReturn", String.valueOf(result.getOrDefault("billNo", request.billNo())));
            return result;
        });
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseReturn", billNo, "AUDIT", null, body, () -> {
            return appService.audit(billNo);
        });
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseReturn", billNo, "REVERSE", null, body, () -> {
            return appService.reverse(billNo);
        });
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.DELETE)
    public Map<String, Object> delete(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        return writes.execute("purchaseReturn", billNo, "DELETE", null, body, () -> {
            return appService.delete(billNo);
        });
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody(required = false) JsonNode body) {
        writes.requireVoidReason(body);
        var request = writes.parse(body, VoidRequest.class);
        return lifecycle.withBatchAuthorization(request, () ->
            writes.execute("purchaseReturn", billNo, "VOID", null, body, () -> appService.voidBill(billNo, request)));
    }
}
