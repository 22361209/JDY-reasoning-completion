package com.bld.erp.production.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import java.util.Map;
import com.bld.erp.inventory.planttransfer.TransitService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.production.application.ProductionPlanSourceQuery;
import com.bld.erp.production.application.ProductionPreviewService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;
import com.fasterxml.jackson.databind.JsonNode;
import com.bld.erp.production.application.ProductionWriteCoordinator;
import com.bld.erp.system.security.CurrentPermissionService;
import org.springframework.web.bind.annotation.RequestParam;

import com.bld.erp.production.application.MaterialIssueAppService;
import com.bld.erp.production.application.MaterialIssueAppService.IssueDraftRequest;
import com.bld.erp.production.application.MaterialIssueAppService.IssueRequest;
import com.bld.erp.production.application.MaterialIssueAppService.RedReverseRequest;
import com.bld.erp.production.application.ProductInAppService;
import com.bld.erp.production.application.ProductInAppService.CompleteRequest;
import com.bld.erp.production.application.ProductInAppService.ProductInDraftRequest;
import com.bld.erp.production.application.ProductionTaskAppService;
import com.bld.erp.production.application.ProductionTaskAppService.BomAuditRequest;
import com.bld.erp.production.application.ProductionTaskAppService.BomRequest;
import com.bld.erp.production.application.ProductionTaskAppService.PlanRequest;
import com.bld.erp.production.application.ProductionTaskAppService.TaskRequest;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import com.bld.erp.system.security.RequirePermission;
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
    private final com.bld.erp.production.application.ProductionConfirmationService confirmations;
    private final ProductionWriteCoordinator writes;
    private final CurrentPermissionService permissions;
    private final ProductionTaskAppService taskAppService;
    private final MaterialIssueAppService materialIssueAppService;
    private final ProductInAppService productInAppService;

    private final ProductionPlanSourceQuery salesSources;
    private final ProductionPreviewService previews;
    private final CurrentSessionService session;
    public ProductionController(CurrentSessionService session,com.bld.erp.production.application.ProductionConfirmationService confirmations, ProductionWriteCoordinator writes,ProductionPlanSourceQuery salesSources,ProductionPreviewService previews,
        CurrentPermissionService permissions,
        ProductionTaskAppService taskAppService,
        MaterialIssueAppService materialIssueAppService,
        ProductInAppService productInAppService
    ) {
        this.session=session;
        this.confirmations=confirmations;
        this.salesSources=salesSources;
        this.previews=previews;
        this.writes=writes;
        this.permissions = permissions;
        this.taskAppService = taskAppService;
        this.materialIssueAppService = materialIssueAppService;
        this.productInAppService = productInAppService;
    }

    @org.springframework.web.bind.annotation.ExceptionHandler(ProductionWriteCoordinator.QueueBusy.class)
    public ResponseEntity<Map<String,Object>> busy(ProductionWriteCoordinator.QueueBusy conflict) {
        return ResponseEntity.status(409).body(Map.of("status",409,"reason",conflict.getReason(),"message",conflict.getReason()));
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

    @GetMapping("/boms/task-reference")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.CREATE)
    public Map<String,Object> taskBom(@RequestParam String code) {
        return taskAppService.taskBom(code);
    }

    @RequirePermission(value = {"master.data.manage", "production.task.read", "production.task.create"}, anyOf = true)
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
    public Map<String, Object> createTask(@RequestBody JsonNode body) {
        var request = writes.parse(body, TaskRequest.class);
        return writes.execute("productionTask", null, "SAVE", body, () -> taskAppService.createTask(request));
    }

    @GetMapping("/tasks/{billNo}")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.READ)
    public Map<String, Object> taskDetail(@PathVariable String billNo) {
        return taskAppService.taskDetail(billNo);
    }

    @DeleteMapping("/tasks/{billNo}")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.DELETE)
    public Map<String,Object> deleteTask(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionTask", billNo, "DELETE", body, () -> taskAppService.deleteTaskDraft(billNo));
    }

    @PostMapping("/tasks/{billNo}/audit")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.AUDIT)
    public Map<String, Object> auditTask(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionTask", billNo, "AUDIT", body, () -> taskAppService.auditTask(billNo));
    }

    @PostMapping("/tasks/{billNo}/reverse")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseTask(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionTask", billNo, "REVERSE", body, () -> taskAppService.reverseTask(billNo));
    }

    @GetMapping("/plans/sales-sources")
    @RequirePermission({"production.task.read","sales.order.read"})
    public Map<String,Object> salesSources(@RequestParam(defaultValue="1") int page,
            @RequestParam(defaultValue="30") int size,@RequestParam(defaultValue="") String keyword, @RequestParam MultiValueMap<String,String> params) {
        return salesSources.page(page,size,SearchTerms.whole(params.get("terms"), keyword));
    }

    @PostMapping("/plans/netting-preview")
    @RequireDocumentPermission(type="productionPlan",action=DocumentAction.READ)
    public ResponseEntity<Map<String,Object>> preview(@RequestBody JsonNode body) {
        try {
            if (!body.hasNonNull("previewToken")) return ResponseEntity.ok(previews.preview(body));
            if (!body.path("previewToken").isTextual()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            return ResponseEntity.ok(previews.verifyPreviewToken(body,body.path("previewToken").asText()));
        } catch (ResponseStatusException ex) {
            var status=ex.getStatusCode();
            if (status.value()!=400 && status.value()!=409) throw ex;
            String message=status.value()==400?"请核对计划和释放数量":"试算依据已变化或计划不可用，请重新试算";
            return ResponseEntity.status(status).contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                .body(Map.of("status",status.value(),"error",status.toString(),"message",message,"reason",message));
        }
    }

    @PostMapping("/plans")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createPlan(@RequestBody JsonNode body) {
        for (var qty:body.findValues("qty")) {
            if (!(qty.isNumber()?qty.decimalValue().toPlainString():qty.asText()).matches("[0-9]{1,14}([.][0-9]{1,4})?"))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"计划数量最多四位小数，整数最多十四位");
        }
        var request = writes.parse(body, PlanRequest.class);
        if ("SALES".equals(request.sourceType()==null?"":request.sourceType().strip())) {
            permissions.requirePermission("production.task.read");
            permissions.requirePermission("sales.order.read");
        }
        return writes.execute("productionPlan",null,"SAVE",body,()->taskAppService.createPlan(request));
    }

    @GetMapping("/plans/{billNo}")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.READ)
    public Map<String, Object> planDetail(@PathVariable String billNo) {
        return taskAppService.planDetail(billNo);
    }

    @DeleteMapping("/plans/{billNo}")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.DELETE)
    public Map<String,Object> deletePlan(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionPlan", billNo, "DELETE", body, () -> taskAppService.deletePlanDraft(billNo));
    }

    @PostMapping("/plans/{billNo}/audit")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.AUDIT)
    public Map<String, Object> auditPlan(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionPlan", billNo, "AUDIT", body, () -> taskAppService.auditPlan(billNo));
    }

    @PostMapping("/plans/{billNo}/reverse")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.REVERSE)
    public Map<String, Object> reversePlan(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionPlan", billNo, "REVERSE", body, () -> taskAppService.reversePlan(billNo));
    }

    @PostMapping("/plans/{billNo}/generate-tasks")
    @RequireDocumentPermission(type="productionTask",action=DocumentAction.CREATE)
    public Map<String,Object> generateTasks(@PathVariable String billNo,@RequestBody JsonNode body) {
        permissions.requirePermission("production.task.read");
        return writes.execute("productionPlan",billNo,"GENERATE_TASKS",body,()->confirmations.generate(billNo,body,false));
    }

    @PostMapping("/plans/{billNo}/generate-requisition")
    @RequireDocumentPermission(type="purchaseRequisition",action=DocumentAction.CREATE)
    public Map<String,Object> generateRequisition(@PathVariable String billNo,@RequestBody JsonNode body) {
        permissions.requirePermission("production.task.read");
        return writes.execute("productionPlan",billNo,"GENERATE_REQUISITION",body,()->confirmations.generate(billNo,body,true));
    }

    @PostMapping("/plans/{billNo}/push-down")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushDownPlan(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productionPlan", billNo, "PUSH_DOWN", body, () -> taskAppService.pushDownPlan(billNo));
    }

    @PostMapping("/plans/{billNo}/tasks")
    @RequireDocumentPermission(type = "productionTask", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> createTaskFromPlan(@PathVariable String billNo, @RequestBody JsonNode body) {
        var request = writes.parse(body, TaskRequest.class);
        return writes.execute("productionPlan", billNo, "TASKS", body, () -> taskAppService.createTaskFromPlan(billNo, request));
    }

    @GetMapping("/plans/{billNo}/kit-analysis")
    @RequireDocumentPermission(type = "productionPlan", action = DocumentAction.READ)
    public Map<String, Object> kitAnalysis(@PathVariable String billNo) {
        return Map.of("planNo", billNo, "rows", taskAppService.kitAnalysis(billNo));
    }

    @PostMapping("/tasks/{billNo}/issue")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> issue(@PathVariable String billNo, @RequestBody JsonNode body) {
        if (supplementIntent(body,body.path("issueType").asText(null))) permissions.requirePermission("production.document.audit");
        for (var line:body.path("parentLines"))
            if (supplementIntent(line,line.path("issueType").asText(null))) permissions.requirePermission("production.document.audit");
        return writes.pushParents(billNo,"ISSUE",body,(execution,data)->{
            var request=writes.parse(data,IssueRequest.class);
            return materialIssueAppService.issue(execution,request);
        });
    }

    @GetMapping("/tasks/{billNo}/material-issue-preview")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.CREATE)
    public Map<String, Object> materialIssuePreview(@PathVariable String billNo,@RequestParam Map<String,String> parameters) {
        var fields=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        parameters.forEach(fields::put);
        ProductionWriteCoordinator.checkMaterialFields(fields);
        return materialIssueAppService.previewFromTask(billNo,fields);
    }

    private boolean supplementIntent(JsonNode body, String type) {
        return "SUPPLEMENT".equals(MaterialIssueAppService.issueType(type))
            || body.has("approvedSupplementLimit") || body.has("supplementReason");
    }

    @PostMapping("/material-issues/draft")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveIssueDraft(@RequestBody JsonNode body) {
        var input=ProductionWriteCoordinator.singleParent(body);
        if (supplementIntent(input, input.path("issueType").asText(null)))
            permissions.requirePermission("production.document.audit");
        var request = writes.parse(input, IssueDraftRequest.class);
        materialIssueAppService.checkDraftPermission(request.billNo());
        return writes.execute("materialIssue", null, "SAVE", input, () -> materialIssueAppService.saveDraft(
            writes.parse(input.deepCopy().put("sourceOrderNo",writes.executionNo(input,true)),IssueDraftRequest.class)));
    }

    @PostMapping("/material-issues/{billNo}/audit")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.AUDIT)
    public Map<String, Object> auditIssue(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialIssue", billNo, "AUDIT", body, () -> materialIssueAppService.audit(billNo));
    }

    @PostMapping("/material-issues/{billNo}/reverse")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseIssue(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("materialIssue", billNo, "REVERSE", body, () -> materialIssueAppService.reverse(billNo));
    }

    @PostMapping("/material-issues/{billNo}/red-reverse")
    @RequireDocumentPermission(type = "materialIssue", action = DocumentAction.REVERSE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> redReverseIssue(@PathVariable String billNo, @RequestBody JsonNode body) {
        if (body.has("lines") || body.has("qty"))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"领料仅支持整单红冲");
        var request = writes.parse(body, RedReverseRequest.class);
        return writes.execute("materialIssue", billNo, "RED_REVERSE", body, () -> materialIssueAppService.redReverse(billNo, request));
    }

    @PostMapping("/material-issues/{billNo}/push-product-in")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushProductInFromIssue(@PathVariable String billNo, @RequestBody JsonNode body) {
        var input=writes.singleParent(body);
        var request = writes.parse(input, CompleteRequest.class);
        return writes.execute("materialIssue", billNo, "PUSH_PRODUCT_IN", input, () -> productInAppService.completeFromIssue(billNo, request));
    }

    @PostMapping("/product-ins/{billNo}/lines/{lineId}/replenish")
    @RequireDocumentPermission(type="productionTask", action=DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String,Object> replenish(@PathVariable String billNo,@PathVariable java.util.UUID lineId,@RequestBody JsonNode body) {
        permissions.requirePermission("production.document.read");
        return writes.replenish(billNo,lineId,body);
    }

    @PostMapping("/product-ins/draft")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.CREATE)
    public ResponseEntity<Map<String,Object>> saveProductIn(@RequestBody JsonNode body) {
        var saved = saveProductInDraft(body);
        return ResponseEntity.status(body.hasNonNull("expectedVersion") ? HttpStatus.OK : HttpStatus.CREATED).body(saved);
    }

    public Map<String, Object> saveProductInDraft(JsonNode body) {
        var input=ProductionWriteCoordinator.singleParent(body);
        return writes.execute("productIn", null, "SAVE", input, () -> productInAppService.saveDraft(
            writes.parse(input.deepCopy().put("sourceOrderNo",writes.executionNo(input,false)),ProductInDraftRequest.class)));
    }

    // Bind legs while the parser still sees the original literal, before conversion to a JSON tree.
    public static final class CompletionAudit {
        private static final com.fasterxml.jackson.databind.ObjectMapper JSON=new com.fasterxml.jackson.databind.ObjectMapper();
        final com.fasterxml.jackson.databind.node.ObjectNode body=com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        @com.fasterxml.jackson.annotation.JsonAnySetter
        public void field(String name,JsonNode value) { body.set(name,value); }
        @com.fasterxml.jackson.annotation.JsonSetter("directLines")
        public void direct(TransitService.Leg[] lines) {
            body.set("directLines",JSON.valueToTree(lines));
        }
    }

    @PostMapping("/product-ins/{billNo}/audit")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.AUDIT)
    public Map<String, Object> auditCompletion(@PathVariable String billNo, @RequestBody CompletionAudit input) {
        return auditCompletion(billNo,input.body);
    }

    @RequireDocumentPermission(type = "productIn", action = DocumentAction.AUDIT)
    public Map<String,Object> auditCompletion(String billNo,JsonNode body) {
        if (body.has("directLines")) {
            session.prepareTransfer(TransitService.COMPLETE,TransitService.SEND);
            var direct=writes.parse(body.get("directLines"),TransitService.Leg[].class);
            if (direct==null || direct.length==0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请填写直送行");
            return writes.execute("productIn",billNo,"AUDIT",body,
                ()->productInAppService.audit(billNo,java.util.Arrays.asList(direct)));
        }
        return writes.execute("productIn", billNo, "AUDIT", body, () -> productInAppService.audit(billNo));
    }

    @PostMapping("/tasks/{billNo}/complete")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.CREATE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> complete(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.pushParents(billNo,"COMPLETE",body,(execution,data)->
            productInAppService.complete(execution,writes.parse(data,CompleteRequest.class)));
    }

    @PostMapping("/product-ins/{billNo}/reverse")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.REVERSE)
    public Map<String, Object> reverseCompletion(@PathVariable String billNo, @RequestBody JsonNode body) {
        return writes.execute("productIn", billNo, "REVERSE", body, () -> productInAppService.reverse(billNo));
    }

    @PostMapping("/product-ins/{billNo}/red-reverse")
    @RequireDocumentPermission(type = "productIn", action = DocumentAction.REVERSE)
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> redReverseCompletion(@PathVariable String billNo, @RequestBody JsonNode body) {
        var request = writes.parse(body, RedReverseRequest.class);
        return writes.execute("productIn", billNo, "RED_REVERSE", body, () -> productInAppService.redReverse(billNo, request));
    }
}
