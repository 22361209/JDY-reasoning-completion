package com.jdy.erp.production.api;

import java.util.Map;
import com.jdy.erp.production.application.MaterialReturnAppService;
import com.jdy.erp.production.application.MaterialReturnAppService.ReturnDraftRequest;
import com.jdy.erp.shared.application.DocumentLockService;
import com.jdy.erp.shared.application.DocumentAction;
import com.jdy.erp.system.security.RequireDocumentPermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/production/material-returns")
public class MaterialReturnController {
    private final MaterialReturnAppService service;
    private final DocumentLockService locks;
    public MaterialReturnController(MaterialReturnAppService service,DocumentLockService locks) { this.service=service;this.locks=locks; }
    @GetMapping("/preview")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.CREATE)
    public Map<String,Object> preview(@RequestParam String sourceIssueNo) { return service.preview(sourceIssueNo); }
    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.READ)
    public Map<String,Object> detail(@PathVariable String billNo) { return service.detail(billNo); }
    @PostMapping("/draft")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String,Object> save(@RequestBody ReturnDraftRequest request) {
        locks.assertWritable("materialReturn",request.billNo());
        var result=service.saveDraft(request);
        locks.releaseIfOwned("materialReturn",String.valueOf(result.get("billNo")));
        return result;
    }
    @PostMapping("/{billNo}/audit")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.AUDIT)
    public Map<String,Object> audit(@PathVariable String billNo) { return service.audit(billNo); }
    @PostMapping("/{billNo}/reverse")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.REVERSE)
    public Map<String,Object> reverse(@PathVariable String billNo) { return service.reverse(billNo); }
    @DeleteMapping("/{billNo}")
    @RequireDocumentPermission(type = "materialReturn", action = DocumentAction.DELETE)
    public Map<String,Object> delete(@PathVariable String billNo) { return service.deleteDraft(billNo); }
}
