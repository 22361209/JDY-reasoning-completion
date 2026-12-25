package com.bld.erp.sales.api;

import java.util.Map;
import java.util.UUID;
import com.bld.erp.shared.application.DocumentFxCalculator.Currency;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;

import com.bld.erp.sales.application.SalesPriceMemoryService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/sales-prices")
public class SalesPriceController {
    private final SalesPriceMemoryService priceMemoryService;
    private final CurrentPermissionService permissions;

    public SalesPriceController(SalesPriceMemoryService priceMemoryService, CurrentPermissionService permissions) {
        this.permissions = permissions;
        this.priceMemoryService = priceMemoryService;
    }

    @RequireDocumentPermission(type="salesOrder", action=DocumentAction.READ)
    @GetMapping("/unit-price")
    public Map<String, Object> unitPrice(@RequestParam String customerCode, @RequestParam String productCode,
            @RequestParam(defaultValue="CNY") Currency currencyCode,
            @RequestParam(required=false) UUID partnerMappingId,
            @RequestParam(defaultValue="") String partnerCodeNorm, @RequestParam(required=false) String unit,
            @RequestParam(defaultValue="false") boolean taxIncluded) {
        checkMapping(partnerMappingId, partnerCodeNorm);
        return priceMemoryService.unitPrice(customerCode, productCode,
            new SalesPriceMemoryService.Bucket(currencyCode, partnerMappingId, partnerCodeNorm, unit, taxIncluded));
    }

    @RequireDocumentPermission(type="salesOrder", action=DocumentAction.READ)
    @GetMapping("/unit-price-sources")
    public Map<String, Object> unitPriceSources(@RequestParam String customerCode, @RequestParam String productCodes,
            @RequestParam(defaultValue="CNY") Currency currencyCode,
            @RequestParam(required=false) UUID partnerMappingId,
            @RequestParam(defaultValue="") String partnerCodeNorm, @RequestParam(required=false) String unit,
            @RequestParam(defaultValue="false") boolean taxIncluded) {
        checkMapping(partnerMappingId, partnerCodeNorm);
        return priceMemoryService.unitPriceSources(customerCode, productCodes,
            new SalesPriceMemoryService.Bucket(currencyCode, partnerMappingId, partnerCodeNorm, unit, taxIncluded));
    }

    private void checkMapping(UUID id, String code) {
        if (id != null || code != null && !code.isBlank()) requireMappingRead();
    }

    private void requireMappingRead() {
        if (!permissions.hasPermission("master.customerMaterialPrice.manage"))
            permissions.requirePermission("master.customerMaterialPrice.read");
    }

    @PostMapping("/unit-price-sources")
    @RequireDocumentPermission(type="salesOrder", action=DocumentAction.READ)
    public Map<String,Object> batch(@RequestBody SalesPriceMemoryService.Batch request) {
        if (request.lines()==null || request.lines().isEmpty() || request.lines().size()>100
                || request.lines().stream().anyMatch(line -> line==null || line.productCode()==null || line.productCode().isBlank()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"商品明细无效");
        if (request.lines().stream().anyMatch(line -> line.partnerMappingId()!=null
                || line.partnerCodeNorm()!=null && !line.partnerCodeNorm().isBlank())) requireMappingRead();
        return priceMemoryService.batch(request);
    }
}
