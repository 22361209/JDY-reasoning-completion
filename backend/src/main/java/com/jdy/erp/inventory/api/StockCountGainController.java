package com.jdy.erp.inventory.api;

import java.util.Map;
import com.jdy.erp.inventory.application.StockCountBaselineService.MutationRequest;

import com.jdy.erp.shared.application.BillLifecycleService.VoidRequest;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.inventory.application.StockCountGainAppService;
import com.jdy.erp.inventory.application.StockCountGainAppService.StockCountGainDraftRequest;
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
@RequestMapping("/api/stock-count-gains")
public class StockCountGainController {
    private final StockCountGainAppService appService;
    private final DocumentLockService lockService;

    public StockCountGainController(StockCountGainAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "stockCountGain", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "stockCountGain", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody StockCountGainDraftRequest request) {
        lockService.assertWritable("stockCountGain", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("stockCountGain", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "stockCountGain", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) MutationRequest request) {
        return appService.audit(billNo, request);
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "stockCountGain", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) MutationRequest request) {
        return appService.reverse(billNo, request);
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "stockCountGain", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return appService.voidBill(billNo, request);
    }
}
