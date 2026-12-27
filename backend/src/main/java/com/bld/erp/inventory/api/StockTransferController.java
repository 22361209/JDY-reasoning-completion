package com.bld.erp.inventory.api;

import com.bld.erp.system.tenant.TenantContextInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import com.bld.erp.shared.application.BillLifecycleService.VersionRequest;
import java.util.Map;

import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.inventory.application.StockTransferAppService;
import com.bld.erp.inventory.application.StockTransferAppService.StockTransferDraftRequest;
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
@RequestMapping("/api/stock-transfers")
public class StockTransferController {
    private final StockTransferAppService appService;
    private final DocumentLockService lockService;

    public StockTransferController(StockTransferAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody StockTransferDraftRequest request) {
        lockService.assertWritable("stockTransfer", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("stockTransfer", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return appService.audit(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return appService.reverse(billNo, version == null ? null : version.expectedVersion());
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.DELETE)
    public Map<String,Object> delete(@PathVariable String billNo, @RequestBody VersionRequest request) {
        lockService.assertWritable("stockTransfer", billNo);
        var result=appService.deleteDraft(billNo,request.expectedVersion());
        lockService.releaseIfOwned("stockTransfer", billNo);
        return result;
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return appService.voidBill(billNo, request);
    }
}
