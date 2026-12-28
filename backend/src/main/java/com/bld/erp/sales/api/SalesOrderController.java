package com.bld.erp.sales.api;

import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.TextNode;
import org.springframework.web.server.ResponseStatusException;

import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.sales.application.SalesOrderAppService;
import com.bld.erp.sales.application.SalesOrderAppService.SalesOrderDraftRequest;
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
@RequestMapping("/api/sales-orders")
public class SalesOrderController {
    private final SalesOrderAppService appService;
    private final DocumentLockService lockService;

    public SalesOrderController(SalesOrderAppService appService, DocumentLockService lockService) {
        this.appService = appService;
        this.lockService = lockService;
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(SalesOrderAppService.LegacyPoException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    public Map<String,Object> incompatiblePo(SalesOrderAppService.LegacyPoException error) {
        return Map.of("status",400,"message",error.getMessage());
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody SalesOrderDraftRequest request) {
        lockService.assertWritable("salesOrder", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("salesOrder", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo,
            @RequestBody(required = false) JsonNode body,
            @RequestParam(required = false) String expectedVersion) {
        return appService.audit(billNo, lifecycleVersion(body, expectedVersion));
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo,
            @RequestBody(required = false) JsonNode body,
            @RequestParam(required = false) String expectedVersion) {
        return appService.reverse(billNo, lifecycleVersion(body, expectedVersion));
    }

    private static JsonNode lifecycleVersion(JsonNode body, String queryVersion) {
        if (body != null && (!body.isObject() || (body.has("expectedVersion") && queryVersion != null))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "销售订单版本参数无效，请重新打开核对。");
        }
        if (queryVersion != null) return TextNode.valueOf(queryVersion);
        if (body == null || !body.hasNonNull("expectedVersion"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请提供销售订单版本 expectedVersion");
        return body.get("expectedVersion");
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.DELETE)
    public Map<String, Object> delete(
        @PathVariable String billNo,
        @RequestParam(required = false) String expectedVersion,
        @RequestBody(required = false) JsonNode body
    ) {
        var version = com.bld.erp.shared.application.BillLifecycleService.parseExpectedVersion(body, expectedVersion);
        lockService.assertWritable("salesOrder", billNo);
        var result = appService.delete(billNo, version);
        lockService.releaseIfOwned("salesOrder", billNo);
        return result;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @GetMapping("/selectable-lines")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.CREATE)
    public Map<String, Object> selectableLines(@RequestParam String customerCode) {
        return appService.selectableLines(customerCode);
    }

    @GetMapping("/{billNo}/export")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.READ)
    public Map<String, Object> export(@PathVariable String billNo) {
        return appService.export(billNo);
    }

    @GetMapping("/{billNo}/print")
    @RequireDocumentPermission(type = "salesOrder", action = DocumentAction.READ)
    public Map<String, Object> print(@PathVariable String billNo) {
        return appService.print(billNo);
    }
}
