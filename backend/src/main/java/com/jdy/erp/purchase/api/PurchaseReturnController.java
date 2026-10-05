package com.jdy.erp.purchase.api;

import java.util.Map;

import com.jdy.erp.purchase.application.PurchaseReturnAppService;
import com.jdy.erp.purchase.application.PurchaseReturnAppService.PurchaseReturnDraftRequest;
import com.jdy.erp.purchase.application.PurchaseReturnAppService.ReplenishmentReviewRequest;
import com.jdy.erp.shared.application.BillLifecycleService.VoidRequest;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.shared.application.DocumentAction;
import com.jdy.erp.system.security.RequireDocumentPermission;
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
    private final PurchaseReturnAppService appService;
    private final DocumentLockService lockService;

    public PurchaseReturnController(PurchaseReturnAppService appService, DocumentLockService lockService) {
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
    public Map<String, Object> reviewReplenishment(@PathVariable String billNo,
                                                 @RequestBody ReplenishmentReviewRequest request) {
        lockService.assertWritable("purchaseReturn", billNo);
        return appService.reviewReplenishment(billNo, request);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody PurchaseReturnDraftRequest request) {
        lockService.assertWritable("purchaseReturn", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("purchaseReturn", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo) {
        return appService.audit(billNo);
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo) {
        return appService.reverse(billNo);
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.DELETE)
    public Map<String, Object> delete(@PathVariable String billNo) {
        return appService.delete(billNo);
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "purchaseReturn", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return appService.voidBill(billNo, request);
    }
}
