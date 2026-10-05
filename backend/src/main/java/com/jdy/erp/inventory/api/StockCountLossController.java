package com.jdy.erp.inventory.api;

import java.util.Map;
import com.jdy.erp.inventory.application.StockCountBaselineService.MutationRequest;

import com.jdy.erp.shared.application.BillLifecycleService.VoidRequest;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.inventory.application.StockCountLossAppService;
import com.jdy.erp.inventory.application.StockCountLossAppService.StockCountLossDraftRequest;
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
@RequestMapping("/api/stock-count-losses")
public class StockCountLossController {
    private final StockCountLossAppService appService;
    private final DocumentLockService lockService;

    public StockCountLossController(StockCountLossAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "stockCountLoss", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "stockCountLoss", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody StockCountLossDraftRequest request) {
        lockService.assertWritable("stockCountLoss", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("stockCountLoss", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "stockCountLoss", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) MutationRequest request) {
        return appService.audit(billNo, request);
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "stockCountLoss", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) MutationRequest request) {
        return appService.reverse(billNo, request);
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "stockCountLoss", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return appService.voidBill(billNo, request);
    }
}
