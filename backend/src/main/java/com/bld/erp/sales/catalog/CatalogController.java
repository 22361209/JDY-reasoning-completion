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
    CatalogController(CatalogService service,CatalogAccess access) {
        this.service=service;
        this.access=access;
    }

    @GetMapping @RequirePermission(READ)
    public Object list(@ModelAttribute CatalogService.Filter filter) {
        return service.list(filter,access.permissions().hasPermission(PRICE));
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
        response.setHeader("Cache-Control","no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
        response.setContentType(bytes[0]==(byte)0x89?"image/png":"image/jpeg");
        response.getOutputStream().write(bytes);
    }

    @GetMapping("/export") @RequirePermission(READ)
    public void export(@ModelAttribute CatalogService.Filter filter,@RequestParam(defaultValue="false") boolean english,
                       HttpServletResponse response) throws IOException {
        var products=service.export(filter,english);
        var buffer=new java.io.ByteArrayOutputStream();
        new CatalogExcelExporter().write(products,buffer,english);
        download(response,"catalog.xlsx");
        buffer.writeTo(response.getOutputStream());
    }

    static void download(HttpServletResponse response,String file) {
        response.setHeader("Cache-Control","no-store");
        response.setHeader("X-Content-Type-Options","nosniff");
        response.setHeader("Content-Disposition","attachment; filename="+file);
        response.setContentType(file.endsWith(".zip")?"application/zip":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }
}
