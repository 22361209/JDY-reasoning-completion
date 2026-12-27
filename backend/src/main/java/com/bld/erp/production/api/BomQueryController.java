package com.bld.erp.production.api;

import com.bld.erp.system.security.RequirePermission;
import java.math.BigDecimal;
import java.io.IOException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.security.WriteAccess;
import com.bld.erp.production.application.*;
import com.bld.erp.production.application.ProductionTaskAppService.BomRequest;

@RestController
@RequestMapping("/api/production/boms")
public class BomQueryController {
    private final CurrentPermissionService permissions;
    private final BomQueryService queries;
    private final BomDiffService diffs;
    private final ObjectMapper mapper;
    private static final int MAX_PREVIEW_BYTES = 256 * 1024;

    public BomQueryController(CurrentPermissionService permissions, BomQueryService queries, BomDiffService diffs, ObjectMapper mapper) {
        this.mapper = mapper;
        this.permissions = permissions;
        this.queries = queries;
        this.diffs = diffs;
    }

    private void check(boolean query) {
        if (permissions.hasPermission("master.data.manage")) return;
        if (query && (permissions.hasPermission("production.task.create") || permissions.hasPermission("inventory.stock.view"))) return;
        permissions.requirePermission("production.task.read");
    }

    @RequirePermission(value = {"master.data.manage", "production.task.read"}, anyOf = true)
    @GetMapping("/{id}/diff")
    public Map<String,Object> diff(@PathVariable String id, @RequestParam String baseId) {
        check(false);
        return diffs.compare(baseId,id,null);
    }

    @PostMapping(value="/diff-preview", consumes="application/json")
    @WriteAccess(WriteAccess.Policy.PREVIEW_BOM_DIFF)
    public Map<String,Object> preview(@RequestParam String baseId, jakarta.servlet.http.HttpServletRequest request) {
        check(false);
        BomRequest draft;
        try {
            // Bound the actual stream, including requests without a Content-Length header.
            byte[] body = request.getInputStream().readNBytes(MAX_PREVIEW_BYTES + 1);
            if (body.length > MAX_PREVIEW_BYTES)
                throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,"BOM 预览最多 256 KB");
            draft = mapper.readValue(body, BomRequest.class);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"BOM 预览内容无效");
        }
        if (draft == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请提供草稿");
        return diffs.compare(baseId,null,draft);
    }

    @RequirePermission(value = {"master.data.manage", "production.task.read", "inventory.stock.view", "production.task.create"}, anyOf = true)
    @GetMapping({"/explosion","/explosion/export.csv","/where-used","/where-used/export.csv"})
    public Object query(jakarta.servlet.http.HttpServletRequest request,
        @RequestParam(required=false) String bomId, @RequestParam(required=false) String productId,
        @RequestParam(required=false) String productCode, @RequestParam(defaultValue="1") BigDecimal demandQty,
        @RequestParam(defaultValue="current") String scope) {
        check(true);
        if ("all".equals(scope)) permissions.requirePermission("master.data.manage");
        String mode = (String) request.getAttribute(org.springframework.web.servlet.HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        boolean reverse = mode.contains("/where-used");
        var result = queries.query(reverse,bomId,productId,productCode,scope,demandQty);
        if (!mode.endsWith(".csv")) return result;
        return ResponseEntity.ok().header("Content-Type","text/csv;charset=UTF-8")
            .header("Content-Disposition","attachment; filename="+(reverse ? "where-used.csv" : "explosion.csv"))
            .body(BomCsv.export(result,reverse));
    }
}
