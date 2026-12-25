package com.bld.erp.inventory.api;

import java.util.Map;
import com.bld.erp.inventory.application.StockCountBaselineService.MutationRequest;

import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.inventory.application.StockCountAppService;
import com.bld.erp.inventory.application.StockCountAppService.StockCountDraftRequest;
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
@RequestMapping("/api/stock-counts")
public class StockCountController {
    private final StockCountAppService appService;
    private final DocumentLockService lockService;

    public StockCountController(StockCountAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/book-quantity")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.CREATE)
    public Map<String, Object> bookQuantity(
        @RequestParam(required = false) String productId,
        @RequestParam(required = false) String productCode,
        @RequestParam String warehouseCode,
        @RequestParam(required = false) String billNo
    ) {
        return appService.bookQuantity(productId, productCode, warehouseCode, billNo);
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody StockCountDraftRequest request) {
        lockService.assertWritable("stockCount", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("stockCount", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) MutationRequest request) {
        return appService.audit(billNo, request);
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) MutationRequest request) {
        return appService.reverse(billNo, request);
    }

    @PostMapping("/{billNo}/recount-preview")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.CREATE)
    public Map<String, Object> recountPreview(@PathVariable String billNo, @RequestBody MutationRequest request) {
        lockService.assertWritable("stockCount", billNo);
        return appService.recountPreview(billNo, request);
    }

    @PostMapping("/{billNo}/recount")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.CREATE)
    public Map<String, Object> recount(@PathVariable String billNo, @RequestBody StockCountAppService.RecountRequest request) {
        lockService.assertWritable("stockCount", billNo);
        var result = appService.recount(billNo, request);
        lockService.releaseIfOwned("stockCount", billNo);
        return result;
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "stockCount", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return appService.voidBill(billNo, request);
    }
}
