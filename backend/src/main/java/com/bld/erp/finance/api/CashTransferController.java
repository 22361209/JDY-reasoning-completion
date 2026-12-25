package com.bld.erp.finance.api;

import com.bld.erp.system.tenant.TenantContextInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.TextNode;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.server.ResponseStatusException;

import com.bld.erp.finance.application.CashTransferAppService;
import com.bld.erp.finance.application.CashTransferAppService.CashTransferDraftRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/cash-transfers")
public class CashTransferController {
    private final CashTransferAppService appService;
    private final DocumentLockService lockService;

    public CashTransferController(CashTransferAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequirePermission("finance.cash_transfer.audit")
    public Map<String, Object> detail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequirePermission("finance.cash_transfer.audit")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody CashTransferDraftRequest request) {
        lockService.assertWritable("cashTransfer", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("cashTransfer", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    private static JsonNode lifecycleVersion(JsonNode body, String query) {
        if (body != null && (!body.isObject() || (body.has("expectedVersion") && query != null))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "转账单版本参数无效");
        }
        if (query != null) return TextNode.valueOf(query);
        return body == null ? null : body.get("expectedVersion");
    }

    @PostMapping("/{billNo}/audit")
    @RequirePermission("finance.cash_transfer.audit")
    public Map<String, Object> audit(@PathVariable String billNo,
            @RequestBody(required = false) JsonNode body, @RequestParam(required = false) String expectedVersion) {
        lockService.assertWritable("cashTransfer", billNo);
        var result = appService.audit(billNo, lifecycleVersion(body, expectedVersion));
        lockService.releaseIfOwned("cashTransfer", billNo);
        return result;
    }

    @PostMapping("/{billNo}/reverse")
    @RequirePermission("finance.cash_transfer.audit")
    public Map<String, Object> reverse(@PathVariable String billNo,
            @RequestBody(required = false) JsonNode body, @RequestParam(required = false) String expectedVersion) {
        lockService.assertWritable("cashTransfer", billNo);
        var result = appService.reverse(billNo, lifecycleVersion(body, expectedVersion));
        lockService.releaseIfOwned("cashTransfer", billNo);
        return result;
    }
}
