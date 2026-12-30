package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletResponse;
import java.io.*;

@RestController
@RequestMapping("/api/sales/catalog")
public class CatalogController {
    private final CatalogService service;
    private final CatalogAccess access;
    private final ExportTemplates templates;
    CatalogController(CatalogService service,CatalogAccess access,ExportTemplates templates) {
        this.templates=templates;
        this.service=service;
        this.access=access;
    }

    @GetMapping @RequirePermission(READ)
    public Object list(@ModelAttribute CatalogService.Filter filter, @RequestParam org.springframework.util.MultiValueMap<String,String> params) {
        return service.list(filter.withTerms(params.get("terms")),access.permissions().hasPermission(PRICE));
    }

    @PutMapping("/{id}") @RequirePermission(MANAGE)
    public Object profile(@PathVariable UUID id,@RequestBody CatalogService.Profile profile) {
        access.actor();
        return Map.of("version",service.profile(id,profile));
    }

    @PutMapping("/{id}/price") @RequirePermission(EDIT_PRICE)
    public Object price(@PathVariable UUID id,@RequestBody CatalogService.Price price) {
        access.actor();
        return Map.of("version",service.price(id,price));
    }

    @PutMapping("/{id}/packaging") @RequirePermission({READ,"master.product.write"})
    public Object packaging(@PathVariable UUID id,@RequestBody CatalogService.Packaging packaging) {
        return Map.of("version",service.packaging(id,packaging,access.actor()));
    }

    @GetMapping("/{id}/image") @RequirePermission(READ)
    public void image(@PathVariable UUID id,HttpServletResponse response) throws IOException {
        byte[] bytes=service.picture(id);
        response.setHeader("Cache-Control","private, no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
        response.setContentType(bytes[0]==(byte)0x89?"image/png":"image/jpeg");
        response.getOutputStream().write(bytes);
    }

    @GetMapping("/templates") @RequirePermission(READ)
    public Object choices() { return templates.choices(access.permissions().hasPermission(PRICE)); }

    @GetMapping("/templates/manage") @RequirePermission(ExportTemplates.MANAGE_TEMPLATE)
    public Object templates(@RequestParam(defaultValue="1") int page, @RequestParam(defaultValue="20") int size) {
        return templates.list(page,size);
    }

    @GetMapping("/templates/manage/{id}") @RequirePermission(ExportTemplates.MANAGE_TEMPLATE)
    public Object template(@PathVariable UUID id) { return templates.detail(id); }

    @PostMapping("/templates/manage") @RequirePermission(ExportTemplates.MANAGE_TEMPLATE)
    public Object save(@RequestBody ExportTemplates.Layout layout) {
        access.actor();
        return Map.of("id",templates.save(layout));
    }

    @GetMapping("/export") @RequirePermission(READ)
    public void export(@ModelAttribute CatalogService.Filter filter, @RequestParam org.springframework.util.MultiValueMap<String,String> params,@RequestParam(defaultValue="false") boolean english,
                       @RequestParam(required=false) UUID templateId,HttpServletResponse response) throws IOException {
        boolean prices=access.permissions().hasPermission(PRICE);
        var file=java.nio.file.Files.createTempFile("bld-catalog-", ".xlsx",
            java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rw-------")));
        try {
            try (var out=java.nio.file.Files.newOutputStream(file)) {
                service.export(filter.withTerms(params.get("terms")),english,templateId,prices,out);
            }
            download(response,"catalog.xlsx");
            response.setContentLengthLong(java.nio.file.Files.size(file));
            java.nio.file.Files.copy(file,response.getOutputStream());
        } finally { java.nio.file.Files.deleteIfExists(file); }
    }

    static void download(HttpServletResponse response,String file) {
        response.setHeader("Cache-Control","private, no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
        String clean=file.replaceAll("[^\\p{L}\\p{N}._ -]","_");
        response.setHeader("Content-Disposition",org.springframework.http.ContentDisposition.attachment()
            .filename(clean,java.nio.charset.StandardCharsets.UTF_8).build().toString());
        response.setContentType(file.endsWith(".zip")?"application/zip":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }
}
