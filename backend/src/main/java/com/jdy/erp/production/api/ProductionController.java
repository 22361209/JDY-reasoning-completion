package com.jdy.erp.production.api;

import java.util.Map;
import com.jdy.erp.system.security.CurrentPermissionService;
import org.springframework.web.bind.annotation.RequestParam;

import com.jdy.erp.production.application.MaterialIssueAppService;
import com.jdy.erp.production.application.MaterialIssueAppService.IssueDraftRequest;
import com.jdy.erp.production.application.MaterialIssueAppService.IssueRequest;
import com.jdy.erp.production.application.MaterialIssueAppService.RedReverseRequest;
import com.jdy.erp.production.application.ProductInAppService;
import com.jdy.erp.production.application.ProductInAppService.CompleteRequest;
import com.jdy.erp.production.application.ProductInAppService.ProductInDraftRequest;
import com.jdy.erp.production.application.ProductionTaskAppService;
import com.jdy.erp.production.application.ProductionTaskAppService.BomAuditRequest;
import com.jdy.erp.production.application.ProductionTaskAppService.BomRequest;
import com.jdy.erp.production.application.ProductionTaskAppService.PlanRequest;
import com.jdy.erp.production.application.ProductionTaskAppService.TaskRequest;
import com.jdy.erp.shared.application.DocumentAction;
import com.jdy.erp.system.security.RequireDocumentPermission;
import com.jdy.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/production")
public class ProductionController {
    private final CurrentPermissionService permissions;
    private final ProductionTaskAppService taskAppService;
    private final MaterialIssueAppService materialIssueAppService;
    private final ProductInAppService productInAppService;

    public ProductionController(
        CurrentPermissionService permissions,
        ProductionTaskAppService taskAppService,
        MaterialIssueAppService materialIssueAppService,
        ProductInAppService productInAppService
    ) {
        this.permissions = permissions;
        this.taskAppService = taskAppService;
        this.materialIssueAppService = materialIssueAppService;
        this.productInAppService = productInAppService;
    }

    @GetMapping("/material-issues/{billNo}")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.READ)
    public Map<String, Object> issueDetail(@PathVariable String billNo) {
        return materialIssueAppService.detail(billNo);
    }

    @GetMapping("/product-ins/{billNo}")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.READ)
    public Map<String, Object> completionDetail(@PathVariable String billNo) {
        return productInAppService.detail(billNo);
    }

    @PostMapping("/boms")
    @RequirePermission("master.data.manage")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveBom(@RequestBody BomRequest request) {
        return taskAppService.saveBom(request);
    }

    public record Revision(String expectedRevision) {}
    private String revision(Revision request) { return request == null ? null : request.expectedRevision(); }

    @GetMapping("/boms/current-lookup")
    public Map<String,Object> currentBom(@RequestParam String productCode) {
        if (!permissions.hasPermission("master.data.manage") && !permissions.hasPermission("production.task.read"))
            permissions.requirePermission("production.task.create");
        var selected = taskAppService.currentBom(productCode);
        if (selected.isEmpty()) return Map.of();
        return Map.of("code", selected.get("code"), "versionNo", selected.get("versionNo"),
            "bomId", selected.get("bomId"), "revision", selected.get("revision"));
    }

    @GetMapping("/boms/{id}")
    @RequirePermission("master.data.manage")
    public Map<String, Object> bomDetail(@PathVariable String id) {
        return taskAppService.bomDetail(id);
    }

    @GetMapping("/boms/{id}/audit-preview")
    @RequirePermission("master.data.manage")
    public Map<String, Object> bomAuditPreview(@PathVariable String id) {
        return taskAppService.bomAuditPreview(id);
    }

    @PostMapping("/boms/{id}/audit")
    @RequirePermission("master.data.manage")
    public Map<String, Object> auditBom(@PathVariable String id, @RequestBody(required = false) BomAuditRequest request) {
        return taskAppService.auditBom(id, request);
    }

    @PostMapping("/boms/{id}/reverse")
    @RequirePermission("master.data.manage")
    public Map<String, Object> reverseBom(@PathVariable String id, @RequestBody(required = false) Revision request) {
        return taskAppService.reverseBom(id, revision(request));
    }

    @PostMapping("/boms/{id}/enable")
    @RequirePermission("master.data.manage")
    public Map<String, Object> enableBom(@PathVariable String id, @RequestBody(required = false) Revision request) {
        return taskAppService.setBomEnabled(id, revision(request), true);
    }

    @PostMapping("/boms/{id}/disable")
    @RequirePermission("master.data.manage")
    public Map<String, Object> disableBom(@PathVariable String id, @RequestBody(required = false) Revision request) {
        return taskAppService.setBomEnabled(id, revision(request), false);
    }

    @DeleteMapping("/boms/{id}")
    @RequirePermission("master.data.manage")
    public Map<String, Object> deleteBom(@PathVariable String id, @RequestBody(required = false) Revision request) {
        return taskAppService.deleteBom(id, revision(request));
    }

    @PostMapping("/tasks")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createTask(@RequestBody TaskRequest request) {
        return taskAppService.createTask(request);
    }

    @GetMapping("/tasks/{billNo}")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.READ)
    public Map<String, Object> taskDetail(@PathVariable String billNo) {
        return taskAppService.taskDetail(billNo);
    }

    @PostMapping("/tasks/{billNo}/audit")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.AUDIT)
    public Map<String, Object> auditTask(@PathVariable String billNo) {
        return taskAppService.auditTask(billNo);
    }

    @PostMapping("/tasks/{billNo}/reverse")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseTask(@PathVariable String billNo) {
        return taskAppService.reverseTask(billNo);
    }

    @PostMapping("/plans")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createPlan(@RequestBody PlanRequest request) {
        return taskAppService.createPlan(request);
    }

    @GetMapping("/plans/{billNo}")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.READ)
    public Map<String, Object> planDetail(@PathVariable String billNo) {
        return taskAppService.planDetail(billNo);
    }

    @PostMapping("/plans/{billNo}/audit")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.AUDIT)
    public Map<String, Object> auditPlan(@PathVariable String billNo) {
        return taskAppService.auditPlan(billNo);
    }

    @PostMapping("/plans/{billNo}/reverse")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.REVERSE)
    public Map<String, Object> reversePlan(@PathVariable String billNo) {
        return taskAppService.reversePlan(billNo);
    }

    @PostMapping("/plans/{billNo}/push-down")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushDownPlan(@PathVariable String billNo) {
        return taskAppService.pushDownPlan(billNo);
    }

    @PostMapping("/plans/{billNo}/tasks")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createTaskFromPlan(@PathVariable String billNo, @RequestBody TaskRequest request) {
        return taskAppService.createTaskFromPlan(billNo, request);
    }

    @GetMapping("/plans/{billNo}/kit-analysis")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.READ)
    public Map<String, Object> kitAnalysis(@PathVariable String billNo) {
        return Map.of("planNo", billNo, "rows", taskAppService.kitAnalysis(billNo));
    }

    @PostMapping("/tasks/{billNo}/issue")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> issue(@PathVariable String billNo, @RequestBody IssueRequest request) {
        return materialIssueAppService.issue(billNo, request);
    }

    @GetMapping("/tasks/{billNo}/material-issue-preview")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.CREATE)
    public Map<String, Object> materialIssuePreview(@PathVariable String billNo) {
        return materialIssueAppService.previewFromTask(billNo);
    }

    @PostMapping("/material-issues/draft")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveIssueDraft(@RequestBody IssueDraftRequest request) {
        return materialIssueAppService.saveDraft(request);
    }

    @PostMapping("/material-issues/{billNo}/audit")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.AUDIT)
    public Map<String, Object> auditIssue(@PathVariable String billNo) {
        return materialIssueAppService.audit(billNo);
    }

    @PostMapping("/material-issues/{billNo}/reverse")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseIssue(@PathVariable String billNo) {
        return materialIssueAppService.reverse(billNo);
    }

    @PostMapping("/material-issues/{billNo}/red-reverse")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.REVERSE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> redReverseIssue(@PathVariable String billNo, @RequestBody RedReverseRequest request) {
        return materialIssueAppService.redReverse(billNo, request);
    }

    @PostMapping("/material-issues/{billNo}/push-product-in")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushProductInFromIssue(@PathVariable String billNo, @RequestBody(required = false) CompleteRequest request) {
        return productInAppService.completeFromIssue(billNo, request);
    }

    @PostMapping("/product-ins/draft")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveProductInDraft(@RequestBody ProductInDraftRequest request) {
        return productInAppService.saveDraft(request);
    }

    @PostMapping("/product-ins/{billNo}/audit")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.AUDIT)
    public Map<String, Object> auditCompletion(@PathVariable String billNo) {
        return productInAppService.audit(billNo);
    }

    @PostMapping("/tasks/{billNo}/complete")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> complete(@PathVariable String billNo, @RequestBody CompleteRequest request) {
        return productInAppService.complete(billNo, request);
    }

    @PostMapping("/product-ins/{billNo}/reverse")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseCompletion(@PathVariable String billNo) {
        return productInAppService.reverse(billNo);
    }

    @PostMapping("/product-ins/{billNo}/red-reverse")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.REVERSE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> redReverseCompletion(@PathVariable String billNo, @RequestBody RedReverseRequest request) {
        return productInAppService.redReverse(billNo, request);
    }
}
