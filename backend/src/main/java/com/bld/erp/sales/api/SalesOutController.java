package com.bld.erp.sales.api;

import com.bld.erp.system.tenant.TenantContextInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import com.bld.erp.shared.application.BillLifecycleService.VersionRequest;
import java.util.Map;

import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.shared.application.BillLifecycleService.VoidRequest;
import com.bld.erp.sales.application.SalesOutAppService;
import com.bld.erp.sales.application.SalesOutAppService.RedReverseRequest;
import com.bld.erp.sales.application.SalesOutAppService.SalesOutDraftRequest;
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
@RequestMapping("/api/sales-outs")
public class SalesOutController {
    private final SalesOutAppService salesOutAppService;
    private final DocumentLockService lockService;

    public SalesOutController(SalesOutAppService salesOutAppService, DocumentLockService lockService) {
        this.salesOutAppService = salesOutAppService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return salesOutAppService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody SalesOutDraftRequest request) {
        lockService.assertWritable("salesOut", request.billNo());
        var result = salesOutAppService.saveDraft(request);
        lockService.releaseIfOwned("salesOut", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return salesOutAppService.audit(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return salesOutAppService.reverse(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/{billNo}/void")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.DELETE)
    public Map<String, Object> voidBill(@PathVariable String billNo, @RequestBody VoidRequest request) {
        return salesOutAppService.voidBill(billNo, request);
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.DELETE)
    public Map<String, Object> delete(
        @PathVariable String billNo,
        @RequestParam(required = false) String expectedVersion,
        @RequestBody(required = false) com.fasterxml.jackson.databind.JsonNode body
    ) {
        var version = com.bld.erp.shared.application.BillLifecycleService.parseExpectedVersion(body, expectedVersion);
        lockService.assertWritable("salesOut", billNo);
        var result = salesOutAppService.delete(billNo, version);
        lockService.releaseIfOwned("salesOut", billNo);
        return result;
    }

    @PostMapping("/{billNo}/red-reverse")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.REVERSE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> redReverse(@PathVariable String billNo, @RequestBody RedReverseRequest request) {
        return salesOutAppService.redReverse(billNo, request);
    }
}
