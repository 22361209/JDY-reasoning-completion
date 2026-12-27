package com.bld.erp.production.api;

import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.production.application.ProductionWriteCoordinator;

import com.bld.erp.production.application.MaterialScrapAppService;
import com.bld.erp.production.application.MaterialScrapAppService.ScrapDraftRequest;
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
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
public class MaterialScrapController {
    private final ProductionWriteCoordinator writes;
    private final MaterialScrapAppService materialScrapAppService;
    private final DocumentLockService lockService;

    public MaterialScrapController(ProductionWriteCoordinator writes,
        MaterialScrapAppService materialScrapAppService,
        DocumentLockService lockService
    ) {
        this.writes=writes;
        this.materialScrapAppService = materialScrapAppService;
        this.lockService = lockService;
    }

    @GetMapping("/production/material-scraps/{billNo}")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo) {
        return materialScrapAppService.detail(billNo);
    }

    @GetMapping("/production/material-issues/{billNo}/material-scrap-preview")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.CREATE)
    public Map<String, Object> previewFromIssue(@PathVariable String billNo) {
        return materialScrapAppService.previewFromIssue(billNo);
    }

    @PostMapping("/production/material-issues/{billNo}/push-material-scrap")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushFromIssue(@PathVariable String billNo, @RequestBody JsonNode body) {
        var input=ProductionWriteCoordinator.singleParent(body);
        var request = writes.parse(input, ScrapDraftRequest.class);
        return writes.execute("materialIssue", billNo, "PUSH_MATERIAL_SCRAP", input, () -> materialScrapAppService.pushFromIssue(billNo, request));
    }

    @PostMapping("/production/material-scraps/draft")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveDraft(@RequestBody JsonNode body) {
        var input=ProductionWriteCoordinator.singleParent(body);
        var request = writes.parse(input, ScrapDraftRequest.class);
        return writes.execute("materialScrap", null, "SAVE", input, () -> {
            lockService.assertWritable("materialScrap", request.billNo());
            var result = materialScrapAppService.saveDraft(request);
            lockService.releaseIfOwned(
                "materialScrap",
                String.valueOf(result.getOrDefault("billNo", request.billNo()))
            );
            return result;
        });
    }

    @DeleteMapping("/production/material-scraps/{billNo}")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.DELETE)
    public Map<String, Object> deleteDraft(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialScrap", billNo, "DELETE", body, () -> materialScrapAppService.deleteDraft(billNo));
    }

    @PostMapping("/production/material-scraps/{billNo}/audit")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.AUDIT)
    public Map<String, Object> audit(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialScrap", billNo, "AUDIT", body, () -> materialScrapAppService.audit(billNo));
    }

    @PostMapping("/production/material-scraps/{billNo}/reverse")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.REVERSE)
    public Map<String, Object> reverse(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialScrap", billNo, "REVERSE", body, () -> materialScrapAppService.reverse(billNo));
    }

    @PostMapping("/production/material-scraps/{billNo}/stock-in")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.AUDIT)
    public Map<String, Object> stockIn(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialScrap", billNo, "STOCK_IN", body, () -> materialScrapAppService.stockIn(billNo));
    }

    @PostMapping("/production/material-scraps/{billNo}/reverse-stock-in")
    @RequireDocumentPermission(type = "materialScrap", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseStockIn(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialScrap", billNo, "REVERSE_STOCK_IN", body, () -> materialScrapAppService.reverseStockIn(billNo));
    }
}
