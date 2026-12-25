package com.bld.erp.inventory.api;

import java.util.List;
import java.util.Map;

import com.bld.erp.inventory.application.OpeningStockService;
import com.bld.erp.inventory.application.OpeningStockService.OpeningStockLineRequest;
import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.application.AccountSetInventoryActivationService;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/inventory/opening-stock")
@RequirePermission("inventory.opening_stock.manage")
public class OpeningStockController {
    private final OpeningStockService openingStockService;

    private final AccountSetInventoryActivationService activationService;

    public OpeningStockController(OpeningStockService openingStockService, AccountSetInventoryActivationService activationService) {
        this.openingStockService = openingStockService;
        this.activationService = activationService;
    }

    @GetMapping
    public Map<String, Object> rows() {
        return Map.of("rows", openingStockService.rows(), "activation", activationService.currentActivation());
    }

    @PutMapping
    public Map<String, Object> save(@RequestBody OpeningStockRequest request) {
        return openingStockService.saveRows(request.lines(), request.expectedAccountSetId());
    }

    public record OpeningStockRequest(List<OpeningStockLineRequest> lines, String expectedAccountSetId) {
    }
}
