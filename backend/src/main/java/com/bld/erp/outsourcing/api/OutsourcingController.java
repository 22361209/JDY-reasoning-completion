package com.bld.erp.outsourcing.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.system.tenant.TenantContextInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.List;
import com.bld.erp.outsourcing.application.VendorPoolQuery;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.Settlement;
import org.springframework.web.bind.annotation.PutMapping;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.Batch;
import java.util.Map;

import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.QtyRequest;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.WorkOrderRequest;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/outsourcing")
public class OutsourcingController {
    private final OutsourcingDocumentAppService documentAppService;

    private final VendorPoolQuery query;
    public OutsourcingController(OutsourcingDocumentAppService documentAppService, VendorPoolQuery query) {
        this.query=query;
        this.documentAppService = documentAppService;
    }

    public record VersionRequest(Long expectedVersion,String closeReason) {}

    @PostMapping("/{kind}/{billNo}/void")
    @RequirePermission({"production.document.read", "production.document.delete"})
    public Map<String, Object> voidDraft(@PathVariable String kind, @PathVariable String billNo,
                                         @RequestBody(required=false) VersionRequest request) {
        Long version=request==null?null:request.expectedVersion();
        if (kind.equals("material-returns") || kind.equals("pool-scraps"))
            return documentAppService.settle(kind.equals("pool-scraps"),billNo,version,"void");
        return documentAppService.voidDraft(kind, billNo, version);
    }

    @DeleteMapping("/work-orders/{billNo}")
    @RequirePermission({"production.document.read", "production.document.delete"})
    public Map<String,Object> deleteWorkOrder(@PathVariable String billNo, @RequestBody VersionRequest request) {
        return documentAppService.deleteWorkOrder(billNo, request.expectedVersion());
    }

    @PostMapping("/work-orders/draft")
    @RequirePermission({"production.document.read", "production.document.create"})
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveWorkOrder(@RequestBody WorkOrderRequest request) {
        return documentAppService.saveWorkOrder(request);
    }

    @PostMapping("/work-orders/{billNo}/audit")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String, Object> auditWorkOrder(
        @PathVariable String billNo, @RequestBody(required = false) VersionRequest request) {
        return documentAppService.auditWorkOrder(billNo, request == null ? null : request.expectedVersion());
    }

    @GetMapping("/work-orders/{billNo}")
    @RequirePermission("production.document.read")
    public Map<String, Object> workOrderDetail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.workOrderDetail(billNo);
    }

    @PostMapping("/work-orders/{billNo}/reverse")
    @RequirePermission({"production.document.read", "production.document.reverse"})
    public Map<String, Object> reverseWorkOrder(
        @PathVariable String billNo, @RequestBody(required = false) VersionRequest request) {
        return documentAppService.reverseWorkOrder(billNo, request == null ? null : request.expectedVersion());
    }

    @GetMapping("/completion-sources")
    @RequirePermission({"production.document.read", "production.document.create"})
    public List<Map<String, Object>> completionSources(@RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "") String productCode,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.completionSources(q, productCode);
    }

    @GetMapping("/work-orders/sources")
    @RequirePermission({"production.document.read", "production.document.create"})
    public List<Map<String, Object>> workOrderSources(@RequestParam(defaultValue = "issue") String target) {
        return documentAppService.workOrderSources(target);
    }

    @PostMapping("/work-orders/{billNo}/push-issue")
    @RequirePermission({"production.document.read", "production.document.create"})
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushIssue(@PathVariable String billNo, @org.springframework.web.bind.annotation.RequestHeader(value="Idempotency-Key",required=false) String key) {
        return documentAppService.pushIssue(billNo,key);
    }

    @PostMapping("/work-orders/{billNo}/push-receipt")
    @RequirePermission({"production.document.read", "production.document.create"})
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushReceipt(@PathVariable String billNo, @RequestBody(required = false) QtyRequest request, @org.springframework.web.bind.annotation.RequestHeader(value="Idempotency-Key",required=false) String key) {
        return documentAppService.pushReceipt(billNo, request,key);
    }

    @PostMapping("/issues/{billNo}/audit")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String, Object> auditIssue(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.auditIssue(billNo,r==null?null:r.expectedVersion());
    }

    @GetMapping("/issues/{billNo}")
    @RequirePermission("production.document.read")
    public Map<String, Object> issueDetail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.issueDetail(billNo);
    }

    @PostMapping("/issues/{billNo}/reverse")
    @RequirePermission({"production.document.read", "production.document.reverse"})
    public Map<String, Object> reverseIssue(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.reverseIssue(billNo,r==null?null:r.expectedVersion());
    }

    @PostMapping("/receipts/{billNo}/audit")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String, Object> auditReceipt(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.auditReceipt(billNo,r==null?null:r.expectedVersion());
    }

    @GetMapping("/receipts/{billNo}")
    @RequirePermission("production.document.read")
    public Map<String, Object> receiptDetail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.receiptDetail(billNo);
    }

    @PostMapping("/receipts/{billNo}/reverse")
    @RequirePermission({"production.document.read", "production.document.reverse"})
    public Map<String, Object> reverseReceipt(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.reverseReceipt(billNo,r==null?null:r.expectedVersion());
    }

    @GetMapping("/receipts/sources")
    @RequirePermission({"production.document.read", "production.document.create"})
    public List<Map<String, Object>> receiptSources(@RequestParam(defaultValue = "return") String target) {
        return documentAppService.receiptSources(target);
    }

    @PostMapping("/receipts/{billNo}/push-return")
    @RequirePermission({"production.document.read", "production.document.create"})
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushReturn(@PathVariable String billNo, @RequestBody(required = false) QtyRequest request) {
        return documentAppService.pushReturn(billNo, request);
    }

    @PostMapping("/receipts/{billNo}/push-scrap")
    @RequirePermission({"production.document.read", "production.document.create"})
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> pushScrap(@PathVariable String billNo, @RequestBody(required = false) QtyRequest request) {
        return documentAppService.pushScrap(billNo, request);
    }

    @PostMapping("/returns/{billNo}/audit")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String, Object> auditReturn(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return documentAppService.auditReturn(billNo, version == null ? null : version.expectedVersion());
    }

    @GetMapping("/returns/{billNo}")
    @RequirePermission("production.document.read")
    public Map<String, Object> returnDetail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.returnDetail(billNo);
    }

    @PostMapping("/returns/{billNo}/reverse")
    @RequirePermission({"production.document.read", "production.document.reverse"})
    public Map<String, Object> reverseReturn(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return documentAppService.reverseReturn(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/scraps/{billNo}/audit")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String, Object> auditScrap(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return documentAppService.auditScrap(billNo, version == null ? null : version.expectedVersion());
    }

    @GetMapping("/scraps/{billNo}")
    @RequirePermission("production.document.read")
    public Map<String, Object> scrapDetail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.scrapDetail(billNo);
    }

    @PostMapping("/scraps/{billNo}/reverse")
    @RequirePermission({"production.document.read", "production.document.reverse"})
    public Map<String, Object> reverseScrap(@PathVariable String billNo, @RequestBody(required = false) VersionRequest version) {
        return documentAppService.reverseScrap(billNo, version == null ? null : version.expectedVersion());
    }

    @PostMapping("/surface-processes/draft")
    @RequirePermission("production.document.audit")
    @ResponseStatus(HttpStatus.CREATED)
    public Map<String, Object> saveSurfaceDraft() {
        throw retiredSurface();
    }

    @PostMapping("/surface-processes/{billNo}/audit")
    @RequirePermission("production.document.audit")
    public Map<String, Object> auditSurface(@PathVariable String billNo) {
        throw retiredSurface();
    }

    @PostMapping("/surface-processes/{billNo}/complete")
    @RequirePermission("production.document.audit")
    public Map<String, Object> completeSurface(@PathVariable String billNo) {
        throw retiredSurface();
    }

    private ResponseStatusException retiredSurface() {
        return new ResponseStatusException(HttpStatus.GONE, "委外表面处理单据已废弃，不能继续新增、审核或完成");
    }

    @PutMapping("/issues/{billNo}")
    @RequirePermission({"production.document.read", "production.document.create"})
    public Map<String,Object> issues(@PathVariable String billNo, @RequestBody(required=false) Batch r) {
        return documentAppService.saveBatch(billNo,r,true);
    }

    @PutMapping("/receipts/{billNo}")
    @RequirePermission({"production.document.read", "production.document.create"})
    public Map<String,Object> receipts(@PathVariable String billNo, @RequestBody(required=false) Batch r) {
        return documentAppService.saveBatch(billNo,r,false);
    }

    @PostMapping("/work-orders/{billNo}/close")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String,Object> close(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.close(billNo,r==null?null:r.expectedVersion(),true,r==null?null:r.closeReason());
    }

    @PostMapping("/work-orders/{billNo}/reopen")
    @RequirePermission({"production.document.read", "production.document.audit"})
    public Map<String,Object> reopen(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.close(billNo,r==null?null:r.expectedVersion(),false,r==null?null:r.closeReason());
    }

    @PostMapping("/work-orders/{billNo}/audit-and-issue")
    @RequirePermission({"production.document.read", "production.document.audit", "production.document.create"})
    public Map<String,Object> auditAndIssue(@PathVariable String billNo, @RequestBody(required=false) VersionRequest r) {
        return documentAppService.quick(billNo,r==null?null:r.expectedVersion());
    }

    @GetMapping("/warehouses")
    @RequirePermission("production.document.read")
    public List<Map<String,Object>> warehouses() { return query.warehouses(); }

    @GetMapping({"/vendor-pool/{kind:summary|txns}","/{kind:material-returns|pool-scraps}"})
    @RequirePermission("production.document.read")
    public Map<String,Object> list(@PathVariable String kind,@RequestParam MultiValueMap<String,String> q) {
        return query.list(kind,q.toSingleValueMap(),SearchTerms.parse(q.get("terms")));
    }

    public Map<String,Object> list(String kind,Map<String,String> q) {
        return query.list(kind,q,java.util.List.of());
    }

    @GetMapping(value={"/vendor-pool/{kind:summary}/export.csv","/{kind:material-returns}/export.csv"},produces="text/csv;charset=UTF-8")
    @RequirePermission("production.document.read")
    public void csv(@PathVariable String kind,@RequestParam MultiValueMap<String,String> q,
                    jakarta.servlet.http.HttpServletResponse response) {
        try { query.csv(kind,q.toSingleValueMap(),SearchTerms.parse(q.get("terms")),response); } catch(java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
    }

    @GetMapping("/{kind:material-returns|pool-scraps}/{billNo}")
    @RequirePermission("production.document.read")
    public Map<String,Object> detail(@PathVariable String kind,@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return documentAppService.settlementDetail(kind.equals("pool-scraps"),billNo);
    }

    @PostMapping({"/{kind:material-returns|pool-scraps}/draft","/{kind:material-returns|pool-scraps}"})
    @RequirePermission({"production.document.read","production.document.create"})
    public Map<String,Object> create(@PathVariable String kind,@RequestBody Settlement r) {
        return documentAppService.saveSettlement(kind.equals("pool-scraps"),null,r);
    }

    @PutMapping("/{kind:material-returns|pool-scraps}/{billNo}")
    @RequirePermission({"production.document.read","production.document.create"})
    public Map<String,Object> update(@PathVariable String kind,@PathVariable String billNo,@RequestBody(required=false) Settlement r) {
        return documentAppService.saveSettlement(kind.equals("pool-scraps"),billNo,r);
    }

    @PostMapping("/{kind:material-returns|pool-scraps}/{billNo}/audit")
    @RequirePermission({"production.document.read","production.document.audit"})
    public Map<String,Object> auditSettlement(@PathVariable String kind,@PathVariable String billNo,@RequestBody(required=false) VersionRequest r) {
        return documentAppService.settle(kind.equals("pool-scraps"),billNo,r==null?null:r.expectedVersion(),"audit");
    }

    @PostMapping("/{kind:material-returns|pool-scraps}/{billNo}/reverse")
    @RequirePermission({"production.document.read","production.document.reverse"})
    public Map<String,Object> reverseSettlement(@PathVariable String kind,@PathVariable String billNo,@RequestBody(required=false) VersionRequest r) {
        return documentAppService.settle(kind.equals("pool-scraps"),billNo,r==null?null:r.expectedVersion(),"reverse");
    }

    @PostMapping("/vendor-pool/opening-init")
    @RequirePermission({"production.document.read","production.document.audit"})
    public Map<String,Object> opening(@RequestBody OutsourcingDocumentAppService.Opening request) {
        return documentAppService.opening(request);
    }
}
