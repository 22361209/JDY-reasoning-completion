package com.bld.erp.sales.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.sales.exportdoc.ExportDocuments;
import com.bld.erp.sales.exportdoc.ExportDocuments.Action;
import com.bld.erp.sales.exportdoccore.CiPlWorkbookExporter;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.RequirePermission;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.ByteArrayOutputStream;
import java.util.UUID;
import java.util.concurrent.Semaphore;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/sales/export-docs")
public class ExportDocController {
    private final ExportDocuments service;
    private final CurrentSessionService session;
    private final Semaphore exports=new Semaphore(2);

    public ExportDocController(ExportDocuments service,CurrentSessionService session) {
        this.service=service;
        this.session=session;
    }

    @GetMapping
    @RequirePermission("sales.export_doc.view")
    public Object list(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) { return service.list(SearchTerms.whole(params.get("terms"), q)); }

    @GetMapping("/{id}")
    @RequirePermission("sales.export_doc.view")
    public Object detail(@PathVariable UUID id) { return service.detail(id); }

    @GetMapping("/references")
    @RequirePermission({"sales.export_doc.view","sales.export_doc.manage"})
    public Object references(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params) { return service.references(SearchTerms.whole(params.get("terms"), q)); }

    @PostMapping("/consignees")
    @RequirePermission({"sales.export_doc.view","sales.export_doc.manage"})
    public Object branch(@RequestBody JsonNode body) { return service.execute(actor(),Action.BRANCH,body); }

    @PostMapping("/save")
    @RequirePermission({"sales.export_doc.view","sales.export_doc.manage"})
    public Object save(@RequestBody JsonNode body) { return service.execute(actor(),Action.SAVE,body); }

    @PostMapping("/lock")
    @RequirePermission({"sales.export_doc.view","sales.export_doc.manage"})
    public Object lock(@RequestBody JsonNode body) { return service.execute(actor(),Action.LOCK,body); }

    private UUID actor() { return UUID.fromString(session.currentUserId()); }

    @GetMapping("/{id}/xlsx")
    @RequirePermission({"sales.export_doc.view","sales.export_doc.export"})
    public void export(@PathVariable UUID id,HttpServletResponse response) throws IOException {
        if (!exports.tryAcquire()) throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS,"导出繁忙，请稍后重试");
        try {
            var doc=service.workbook(id);
            String filename="CI-PL-"+doc.number().replaceAll("[^A-Za-z0-9-]","")+".xlsx";
            try (var bytes=new ByteArrayOutputStream()) {
                new CiPlWorkbookExporter().write(doc,null,bytes);
                response.setContentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                response.setHeader("X-Content-Type-Options","nosniff");
                response.setHeader("Cache-Control","private, no-store");
                response.setHeader("Content-Disposition","attachment; filename=\""+filename+"\"; filename*=UTF-8''"+filename);
                response.setContentLength(bytes.size());
                bytes.writeTo(response.getOutputStream());
            }
        } finally {
            exports.release();
        }
    }
}
