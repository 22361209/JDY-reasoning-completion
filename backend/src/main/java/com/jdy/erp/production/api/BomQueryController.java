package com.jdy.erp.production.api;

import java.math.BigDecimal;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import com.jdy.erp.system.security.CurrentPermissionService;
import com.jdy.erp.system.security.WriteAccess;
import com.jdy.erp.production.application.*;
import com.jdy.erp.production.application.ProductionTaskAppService.BomRequest;

@RestController
@RequestMapping("/api/production/boms")
public class BomQueryController {
    private final CurrentPermissionService permissions;
    private final BomQueryService queries;
    private final BomDiffService diffs;

    public BomQueryController(CurrentPermissionService permissions, BomQueryService queries, BomDiffService diffs) {
        this.permissions = permissions;
        this.queries = queries;
        this.diffs = diffs;
    }

    private void check(boolean query) {
        if (permissions.hasPermission("master.data.manage")) return;
        if (query && (permissions.hasPermission("production.task.create") || permissions.hasPermission("inventory.stock.view"))) return;
        permissions.requirePermission("production.task.read");
    }

    @GetMapping("/{id}/diff")
    public Map<String,Object> diff(@PathVariable String id, @RequestParam String baseId) {
        check(false);
        return diffs.compare(baseId,id,null);
    }

    @PostMapping("/diff-preview")
    @WriteAccess(WriteAccess.Policy.PREVIEW_BOM_DIFF)
    public Map<String,Object> preview(@RequestParam String baseId, @RequestBody BomRequest draft) {
        check(false);
        return diffs.compare(baseId,null,draft);
    }

    @GetMapping({"/explosion","/explosion.csv","/where-used","/where-used.csv"})
    public Object query(jakarta.servlet.http.HttpServletRequest request,
        @RequestParam(required=false) String bomId, @RequestParam(required=false) String productId,
        @RequestParam(required=false) String productCode, @RequestParam(defaultValue="1") BigDecimal demandQty,
        @RequestParam(defaultValue="current") String scope) {
        check(true);
        if ("all".equals(scope)) permissions.requirePermission("master.data.manage");
        String mode = (String) request.getAttribute(org.springframework.web.servlet.HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        mode = mode.substring(mode.lastIndexOf('/')+1);
        boolean reverse = mode.startsWith("where-used");
        var result = queries.query(reverse,bomId,productId,productCode,scope,demandQty);
        if (!mode.endsWith(".csv")) return result;
        return ResponseEntity.ok().header("Content-Type","text/csv;charset=UTF-8")
            .header("Content-Disposition","attachment; filename="+mode)
            .body(BomCsv.export(result,reverse));
    }
}
