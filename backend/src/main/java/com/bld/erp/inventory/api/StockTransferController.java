package com.bld.erp.inventory.api;

import com.bld.erp.system.tenant.TenantContextInterceptor;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;

import com.bld.erp.inventory.application.StockTransferAppService;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.RequireDocumentPermission;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/stock-transfers")
public class StockTransferController {
    private final StockTransferAppService appService;

    public StockTransferController(StockTransferAppService appService) {
        this.appService = appService;
    }

    @GetMapping("/{billNo}")
    @RequireDocumentPermission(type = "stockTransfer", action = DocumentAction.READ)
    public Map<String, Object> detail(@PathVariable String billNo,
            HttpServletRequest request, HttpServletResponse response) {
        TenantContextInterceptor.requireCurrentAccount(request, response);
        return appService.detail(billNo);
    }
}
