package com.jdy.erp.masterdata.api;

import com.jdy.erp.masterdata.application.SupplierMaterialPriceService;
import com.jdy.erp.masterdata.application.PartnerPriceWriter;
import com.jdy.erp.system.security.RequirePermission;
import java.util.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/master-data/supplier-material-prices")
public class SupplierMaterialPriceController {
    private static final String READ="master.supplierMaterialPrice.read";
    private static final String MANAGE="master.supplierMaterialPrice.manage";
    private final SupplierMaterialPriceService service;

    public SupplierMaterialPriceController(SupplierMaterialPriceService service) { this.service=service; }

    @ExceptionHandler({org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    @ResponseStatus(org.springframework.http.HttpStatus.BAD_REQUEST)
    public Map<String,String> invalidInput() { return Map.of("message","字段或参数格式无效"); }

    @GetMapping("/options")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public List<Map<String,Object>> options(@RequestParam boolean products,@RequestParam(defaultValue="") String q) {
        return service.options(products,q);
    }

    @GetMapping("/mappings")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public List<Map<String,Object>> mappings(@RequestParam(required=false) UUID partnerId,
        @RequestParam(required=false) UUID productId,@RequestParam(required=false) Boolean enabled,
        @RequestParam(defaultValue="") String q,@RequestParam(defaultValue="1") int page) {
        return service.mappings(partnerId,productId,enabled,q,page);
    }

    @GetMapping("/audit")
    @RequirePermission(value={READ,MANAGE},anyOf=true)
    public List<Map<String,Object>> audit(@RequestParam UUID mappingId,@RequestParam(required=false) String currencyCode,
        @RequestParam(required=false) UUID cursor) {
        return service.audit(mappingId,currencyCode,cursor);
    }

    @PostMapping("/mappings")
    @RequirePermission(MANAGE)
    public UUID create(@RequestBody SupplierMaterialPriceService.Create body) { return service.create(body); }

    @PatchMapping("/mappings/{id}")
    @RequirePermission(MANAGE)
    public UUID patch(@PathVariable UUID id,@RequestBody SupplierMaterialPriceService.Patch body) { return service.patch(id,body); }

    @PutMapping("/mappings/{id}/prices/{currency}")
    @RequirePermission(MANAGE)
    public UUID price(@PathVariable UUID id,@PathVariable PartnerPriceWriter.Currency currency,
                      @RequestBody PartnerPriceWriter.Price body) { return service.put(id,currency,body); }
}
