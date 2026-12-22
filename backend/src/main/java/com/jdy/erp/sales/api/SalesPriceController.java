package com.jdy.erp.sales.api;

import java.util.Map;

import com.jdy.erp.sales.application.SalesPriceMemoryService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/sales-prices")
public class SalesPriceController {
    private final SalesPriceMemoryService priceMemoryService;

    public SalesPriceController(SalesPriceMemoryService priceMemoryService) {
        this.priceMemoryService = priceMemoryService;
    }

    @GetMapping("/unit-price")
    public Map<String, Object> unitPrice(@RequestParam String customerCode, @RequestParam String productCode,
            @RequestParam(defaultValue="CNY") com.jdy.erp.shared.application.DocumentFxCalculator.Currency currencyCode,
            @RequestParam(required=false) java.util.UUID partnerMappingId,
            @RequestParam(defaultValue="") String partnerCodeNorm, @RequestParam(required=false) String unit,
            @RequestParam(defaultValue="false") boolean taxIncluded) {
        return priceMemoryService.unitPrice(customerCode, productCode,
            new SalesPriceMemoryService.Bucket(currencyCode, partnerMappingId, partnerCodeNorm, unit, taxIncluded));
    }

    @GetMapping("/unit-price-sources")
    public Map<String, Object> unitPriceSources(@RequestParam String customerCode, @RequestParam String productCodes,
            @RequestParam(defaultValue="CNY") com.jdy.erp.shared.application.DocumentFxCalculator.Currency currencyCode,
            @RequestParam(required=false) java.util.UUID partnerMappingId,
            @RequestParam(defaultValue="") String partnerCodeNorm, @RequestParam(required=false) String unit,
            @RequestParam(defaultValue="false") boolean taxIncluded) {
        return priceMemoryService.unitPriceSources(customerCode, productCodes,
            new SalesPriceMemoryService.Bucket(currencyCode, partnerMappingId, partnerCodeNorm, unit, taxIncluded));
    }
}
