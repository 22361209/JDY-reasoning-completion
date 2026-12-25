package com.bld.erp.purchase.api;

import java.util.Map;

import com.bld.erp.purchase.application.PurchasePlanAppService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/purchase-plans")
public class PurchasePlanController {
    private final PurchasePlanAppService appService;

    public PurchasePlanController(PurchasePlanAppService appService) {
        this.appService = appService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchasePlan", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return appService.detail(billNo);
    }

    static org.springframework.web.server.ResponseStatusException retired() {
        return new com.bld.erp.shared.application.PurchasePlanRetired();
    }

    @RequestMapping(path = {"", "/draft", "/{billNo}", "/{billNo}/save"},
        method = {org.springframework.web.bind.annotation.RequestMethod.POST,
            org.springframework.web.bind.annotation.RequestMethod.PUT,
            org.springframework.web.bind.annotation.RequestMethod.PATCH})
    @RequireDocumentPermission(type = "purchasePlan", action = DocumentAction.CREATE)
    public void save() {
        throw retired();
    }

    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "purchasePlan", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo) {
        throw retired();
    }

    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "purchasePlan", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo) {
        throw retired();
    }

    @PostMapping("/{billNo}/push-down-order")
    @RequireDocumentPermission(type = "purchaseOrder", action = DocumentAction.CREATE)
    public Map<String, Object> pushDownOrder(@PathVariable String billNo) {
        throw retired();
    }

    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "purchasePlan", action = DocumentAction.DELETE)
    public Map<String, Object> deleteDraft(@PathVariable String billNo) {
        throw retired();
    }
}
