package com.bld.erp.sales.api;

import com.bld.erp.shared.application.BillLifecycleService.VersionRequest;
import java.util.Map;

import com.bld.erp.sales.application.SalesQuoteAppService;
import com.bld.erp.sales.application.SalesQuoteAppService.SalesQuoteDraftRequest;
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
@RequestMapping("/api/sales-quotes")
public class SalesQuoteController {
    private final SalesQuoteAppService appService;
    private final DocumentLockService lockService;

    public SalesQuoteController(SalesQuoteAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "salesQuote", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody SalesQuoteDraftRequest request) {
        lockService.assertWritable("salesQuote", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("salesQuote", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "salesQuote", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return appService.audit(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "salesQuote", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return appService.reverse(billNo, version == null ? null : version.expectedVersion());
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "salesQuote", action = DocumentAction.DELETE)
    public Map<String, Object> delete(
        @PathVariable String billNo,
        @RequestParam(required = false) String expectedVersion,
        @RequestBody(required = false) com.fasterxml.jackson.databind.JsonNode body
    ) {
        var version = com.bld.erp.shared.application.BillLifecycleService.parseExpectedVersion(body, expectedVersion);
        lockService.assertWritable("salesQuote", billNo);
        var result = appService.delete(billNo, version);
        lockService.releaseIfOwned("salesQuote", billNo);
        return result;
    }

    @PostMapping("/{billNo}/valid")
    @RequireDocumentPermission(type = "salesQuote", action = DocumentAction.AUDIT)
    public Map<String, Object> setValid(@PathVariable String billNo, @RequestBody Map<String, Boolean> request) {
        return appService.setValid(billNo, Boolean.TRUE.equals(request.get("valid")));
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "salesQuote", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @GetMapping("/selectable-lines")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.CREATE)
    public Map<String, Object> selectableLines(@RequestParam String customerCode) {
        return appService.selectableLines(customerCode);
    }
}
