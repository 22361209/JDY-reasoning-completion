package com.jdy.erp.purchase.api;

import java.util.*;
import com.jdy.erp.purchase.application.LegacyPurchaseCleanupService;
import com.jdy.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/purchase-legacy")
public class LegacyPurchaseCleanupController {
    private final LegacyPurchaseCleanupService service;

    public LegacyPurchaseCleanupController(LegacyPurchaseCleanupService service) {
        this.service=service;
    }

    @GetMapping
    @RequirePermission("system.account_set.manage")
    public List<Map<String,Object>> preview(@RequestParam(defaultValue="1") int page) {
        return service.preview(page);
    }

    @PostMapping("/cleanup")
    @RequirePermission("system.account_set.manage")
    public Map<String,Object> cleanup(@RequestBody LegacyPurchaseCleanupService.Cleanup request) {
        return service.cleanup(request);
    }
}
