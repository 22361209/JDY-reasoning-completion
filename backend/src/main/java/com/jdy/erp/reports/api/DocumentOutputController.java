package com.jdy.erp.reports.api;

import com.jdy.erp.reports.application.PrintRegistry;

import java.util.List;
import java.util.Map;

import com.jdy.erp.system.security.RequirePermission;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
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

    @GetMapping("/print-capabilities")
    public List<PrintRegistry.PrintDocumentMeta> capabilities() {
        return registry.capabilities();
    }

    @GetMapping("/{documentType}/{billNo}/print-data")
    public PrintRegistry.PrintDocumentPayload printDataHttp(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "OWN") String displayMode,
            @org.springframework.web.bind.annotation.RequestHeader(value = "X-Account-Set-Id", required = false) String expected,
            jakarta.servlet.http.HttpServletResponse response) {
        if (!com.jdy.erp.system.tenant.TenantContext.requireTenant().accountSetId().equals(expected)) {
            response.setHeader("X-Account-Conflict", "true");
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT,
                "账套已切换，请刷新后重试");
        }
        DisplayMode mode;
        try {
            mode = DisplayMode.valueOf(displayMode);
        } catch (IllegalArgumentException invalid) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "不支持的编码模式");
        }
        return printData(documentType, billNo, mode);
    }

    public PrintRegistry.PrintDocumentPayload printData(String documentType, String billNo, DisplayMode displayMode) {
        return registry.printData(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    public ResponseEntity<String> exportCsv(String documentType, String billNo) {
        return registry.exportCsv(documentType, billNo);
    }

    @GetMapping("/{documentType}/{billNo}/export.csv")
    public ResponseEntity<String> exportCsv(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "OWN") DisplayMode displayMode) {
        return registry.exportCsv(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    public ResponseEntity<String> printHtml(String documentType, String billNo) {
        return registry.printHtml(documentType, billNo);
    }

    @GetMapping("/{documentType}/{billNo}/print.html")
    public ResponseEntity<String> printHtml(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "OWN") DisplayMode displayMode) {
        return registry.printHtml(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }

    @GetMapping("/{documentType}/print-template")
    public Map<String, Object> printTemplateConfig(@PathVariable String documentType) {
        return registry.printTemplateConfig(documentType);
    }

    @GetMapping("/print-templates")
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

    @GetMapping("/{documentType}/{billNo}/print.pdf")
    public ResponseEntity<byte[]> printPdf(@PathVariable String documentType, @PathVariable String billNo,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "OWN") DisplayMode displayMode) {
        return registry.printPdf(documentType, billNo, PrintRegistry.DisplayMode.valueOf(displayMode.name()));
    }
}
