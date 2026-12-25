package com.bld.erp.production.api;

import java.util.Map;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.production.application.ProductionWriteCoordinator;
import com.bld.erp.production.application.MaterialReturnAppService;
import com.bld.erp.production.application.MaterialReturnAppService.ReturnDraftRequest;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/production/material-returns")
public class MaterialReturnController {
    private final ProductionWriteCoordinator writes;
    private final MaterialReturnAppService service;
    private final DocumentLockService locks;
    public MaterialReturnController(ProductionWriteCoordinator writes, MaterialReturnAppService service,DocumentLockService locks) {
        this.writes=writes; this.service=service;this.locks=locks; }
    @GetMapping("/preview")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.CREATE)
    public Map<String,Object> preview(@RequestParam String sourceIssueNo) { return service.preview(sourceIssueNo); }
    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.READ)
    public Map<String,Object> detail(@PathVariable String billNo) { return service.detail(billNo); }
    @PostMapping("/draft")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String,Object> save(@RequestBody JsonNode body) {
        var request = writes.parse(body, ReturnDraftRequest.class);
        return writes.execute("materialReturn", null, "SAVE", body, () -> {
            locks.assertWritable("materialReturn",request.billNo());
            var result=service.saveDraft(request);
            locks.releaseIfOwned("materialReturn",String.valueOf(result.get("billNo")));
            return result;
        });
    }
    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.AUDIT)
    public Map<String,Object> audit(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialReturn", billNo, "AUDIT", body, () -> service.audit(billNo));
    }
    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.REVERSE)
    public Map<String,Object> reverse(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialReturn", billNo, "REVERSE", body, () -> service.reverse(billNo));
    }
    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.DELETE)
    public Map<String,Object> delete(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialReturn", billNo, "DELETE", body, () -> service.deleteDraft(billNo));
    }
}
