package com.bld.erp.reports.api;

import com.bld.erp.reports.application.PrintRegistry;

import java.util.List;
import java.util.Map;

import com.bld.erp.system.security.RequirePermission;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/documents")
public class DocumentOutputController {
    private final PrintRegistry registry;

    public DocumentOutputController(PrintRegistry registry) {
        this.registry = registry;
    }

    public enum DisplayMode { OWN, PARTNER, BOTH }

    @GetMapping("/calendar")
    @RequirePermission(read = RequirePermission.Read.SESSION)
    public Map<String,String> calendar() {
        return Map.of("timeZone",com.bld.erp.shared.application.AccountTimeZone.currentZone().getId(),
            "today",com.bld.erp.shared.application.AccountTimeZone.today().toString());
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/print-capabilities")
    public List<PrintRegistry.PrintDocumentMeta> capabilities() {
        return registry.capabilities();
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/{documentType}/{billNo}/print-data")
    public PrintRegistry.PrintDocumentPayload printDataHttp(@PathVariable String documentType, @PathVariable String billNo,
            @RequestParam(required=false) String displayMode, @RequestParam(required=false) String templateCode,
            @RequestParam(defaultValue="published") String stage, @RequestParam(required=false) String roleCode) {
        return registry.preview(documentType,billNo,mode(displayMode),templateCode,stage,roleCode);
    }

    private PrintRegistry.DisplayMode mode(String mode) {
        try {
            return mode == null ? null : PrintRegistry.DisplayMode.valueOf(mode);
        } catch (IllegalArgumentException invalid) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "不支持的编码模式");
        }
    }

    @GetMapping("/{documentType}/print-sample-data")
    @RequirePermission("system.print_template.manage")
    public PrintRegistry.PrintDocumentPayload sample(@PathVariable String documentType,
            @RequestParam(required=false) String displayMode, @RequestParam(required=false) String templateCode,
            @RequestParam(defaultValue="published") String stage, @RequestParam(required=false) String roleCode) {
        return registry.preview(documentType,null,mode(displayMode),templateCode,stage,roleCode);
    }

    public PrintRegistry.PrintDocumentPayload printData(String documentType, String billNo, DisplayMode displayMode) {
        return registry.printData(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    public ResponseEntity<String> exportCsv(String documentType, String billNo) {
        return registry.exportCsv(documentType, billNo);
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/{documentType}/{billNo}/export.csv")
    public ResponseEntity<String> exportCsv(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "OWN") DisplayMode displayMode) {
        return registry.exportCsv(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    public ResponseEntity<String> printHtml(String documentType, String billNo) {
        return registry.printHtml(documentType, billNo);
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/{documentType}/{billNo}/print.html")
    public ResponseEntity<String> printHtml(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(required = false) DisplayMode displayMode) {
        if (displayMode == null) return registry.printHtml(documentType,billNo);
        return registry.printHtml(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/{documentType}/print-template")
    public Map<String,Object> config(@PathVariable String documentType,@RequestParam(required=false) String roleCode) {
        return registry.config(documentType,roleCode);
    }

    public Map<String, Object> printTemplateConfig(@PathVariable String documentType) {
        return registry.printTemplateConfig(documentType);
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/print-templates")
    public List<Map<String,Object>> templates(@RequestParam(required=false) String documentType,
            @RequestParam(required=false) String roleCode) {
        return registry.templates(documentType,roleCode);
    }

    public List<Map<String, Object>> printTemplates() {
        return registry.printTemplates();
    }

    @PutMapping("/{documentType}/print-template")
    @RequirePermission("system.print_template.manage")
    public Map<String, Object> savePrintTemplate(@PathVariable String documentType, @RequestBody PrintRegistry.PrintTemplateRequest request) {
        return registry.savePrintTemplate(documentType, request);
    }

    public ResponseEntity<byte[]> printPdf(String documentType, String billNo) {
        return registry.printPdf(documentType, billNo);
    }

    public ResponseEntity<byte[]> printPdf(String documentType,String billNo,DisplayMode displayMode) {
        return registry.printPdf(documentType,billNo,displayMode==null?null:PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    @RequirePermission(read = RequirePermission.Read.PRINT_DOCUMENT)
    @GetMapping("/{documentType}/{billNo}/print.pdf")
    public ResponseEntity<byte[]> printPdf(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(required = false) DisplayMode displayMode,
            @org.springframework.web.bind.annotation.RequestParam(required = false) java.util.UUID requestId,
            jakarta.servlet.http.HttpServletRequest request) {
        return registry.printPdf(documentType,billNo,displayMode==null?null:
            PrintRegistry.DisplayMode.valueOf(displayMode.name()),requestId,"GET".equals(request.getMethod()));
    }

    @PostMapping("/{documentType}/{billNo}/print-record")
    @com.bld.erp.system.security.WriteAccess(com.bld.erp.system.security.WriteAccess.Policy.PRINT_RECORD)
    public Map<String,Long> recordPrint(@PathVariable String documentType,@PathVariable String billNo,
            @RequestBody PrintRequest request) {
        return Map.of("printCount",registry.recordPrint(documentType,billNo,request.requestId(),request.documentId(),
            request.displayMode(),request.templateCode()));
    }

    public record PrintRequest(java.util.UUID requestId,java.util.UUID documentId,PrintRegistry.DisplayMode displayMode,String templateCode) {}

    @PostMapping("/{documentType}/print-templates/clone")
    @RequirePermission("system.print_template.manage")
    public Map<String,Object> cloneTemplate(@PathVariable String documentType, @RequestBody String body) {
        return registry.cloneTemplate(documentType,body);
    }

    @PutMapping("/{documentType}/print-templates/{templateCode}/draft")
    @RequirePermission("system.print_template.manage")
    public Map<String,Object> saveDraft(@PathVariable String documentType, @PathVariable String templateCode, @RequestBody String body) {
        return registry.saveDraft(documentType,templateCode,body);
    }

    @PostMapping("/{documentType}/print-templates/{templateCode}/rename")
    @RequirePermission("system.print_template.manage")
    public Map<String,Object> rename(@PathVariable String documentType, @PathVariable String templateCode, @RequestBody String body) {
        return registry.rename(documentType,templateCode,body);
    }

    @PostMapping("/{documentType}/print-templates/{templateCode}/archive")
    @RequirePermission("system.print_template.manage")
    public Map<String,Object> archive(@PathVariable String documentType, @PathVariable String templateCode, @RequestBody String body) {
        return registry.archive(documentType,templateCode,body);
    }

    @PostMapping("/{documentType}/print-templates/{templateCode}/publish")
    @RequirePermission("system.print_template.manage")
    public Map<String,Object> publish(@PathVariable String documentType, @PathVariable String templateCode, @RequestBody String body) {
        return registry.publish(documentType,templateCode,body);
    }

    @PostMapping("/{documentType}/print-templates/default")
    @RequirePermission("system.print_template.manage")
    public Map<String,Object> setDefault(@PathVariable String documentType, @RequestBody String body) {
        return registry.setDefault(documentType,body);
    }

    @GetMapping("/{documentType}/print-templates/{templateCode}/revisions")
    @RequirePermission("system.print_template.manage")
    public List<Map<String,Object>> revisions(@PathVariable String documentType, @PathVariable String templateCode, @RequestParam(required=false) Integer revisionNo) {
        return registry.revisions(documentType,templateCode,revisionNo);
    }
}
