package com.bld.erp.sales.api;

import com.bld.erp.shared.application.BillLifecycleService.VersionRequest;
import java.util.Map;

import com.bld.erp.sales.application.DeliveryNoticeAppService;
import com.bld.erp.sales.application.PackingService;
import com.bld.erp.sales.application.DeliveryNoticeAppService.DeliveryNoticeDraftRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/delivery-notices")
public class DeliveryNoticeController {
    private final DeliveryNoticeAppService appService;
    private final DocumentLockService lockService;
    private final PackingService packing;

    public DeliveryNoticeController(DeliveryNoticeAppService appService, DocumentLockService lockService, PackingService packing) {
        this.packing=packing;
        this.appService = appService;
        this.lockService = lockService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    @PostMapping("/draft")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody DeliveryNoticeDraftRequest request) {
        lockService.assertWritable("deliveryNotice", request.billNo());
        var result = appService.saveDraft(request);
        lockService.releaseIfOwned("deliveryNotice", String.valueOf(result.getOrDefault("billNo", request.billNo())));
        return result;
    }

    @GetMapping("/packing/recipients")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.AUDIT)
    public java.util.List<PackingService.Recipient> recipients() {
        return packing.recipients();
    }

    @PostMapping("/{billNo}/packing-reports")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.AUDIT)
    public Map<String,Object> pack(@PathVariable String billNo, @RequestBody PackingService.Request request) {
        return packing.report(billNo,request);
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return appService.audit(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return appService.reverse(billNo, version == null ? null : version.expectedVersion());
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.DELETE)
    public Map<String, Object> delete(
        @PathVariable String billNo,
        @RequestParam(required = false) String expectedVersion,
        @RequestBody(required = false) com.fasterxml.jackson.databind.JsonNode body
    ) {
        var version = com.bld.erp.shared.application.BillLifecycleService.parseExpectedVersion(body, expectedVersion);
        lockService.assertWritable("deliveryNotice", billNo);
        var result = appService.delete(billNo, version);
        lockService.releaseIfOwned("deliveryNotice", billNo);
        return result;
    }

    @GetMapping("/selectable-lines")
    @RequireDocumentPermission(type = "salesOut", action = DocumentAction.CREATE)
    public Map<String, Object> selectableLines(@RequestParam String customerCode) {
        return appService.selectableLines(customerCode);
    }

    @GetMapping("/{billNo}/stock")
    @RequireDocumentPermission(type = "deliveryNotice", action = DocumentAction.READ)
    public Map<String, Object> stockSnapshot(@PathVariable String billNo) {
        return appService.stockSnapshot(billNo);
    }
}
