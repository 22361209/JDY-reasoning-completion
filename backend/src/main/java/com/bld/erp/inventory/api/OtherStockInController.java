package com.bld.erp.inventory.api;

import com.bld.erp.shared.application.DocumentRevision;

import java.util.Map;

import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.inventory.application.OtherStockInAppService;
import com.bld.erp.inventory.application.OtherStockInAppService.OtherStockInDraftRequest;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/other-stock-ins")
public class OtherStockInController {
    private final OtherStockInAppService appService;
    private final DocumentLockService lockService;

    public OtherStockInController(OtherStockInAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "otherStockIn", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "otherStockIn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody OtherStockInDraftRequest request) {
        lockService.assertWritable("otherStockIn", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("otherStockIn", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "otherStockIn", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody DocumentRevision revision) {
        return appService.audit(billNo, revision);
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "otherStockIn", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody DocumentRevision revision) {
        return appService.reverse(billNo, revision);
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "otherStockIn", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return appService.voidBill(billNo, request);
    }
}
