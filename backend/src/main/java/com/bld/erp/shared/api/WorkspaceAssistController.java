package com.bld.erp.shared.api;

import com.bld.erp.system.security.RequirePermission;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.bld.erp.shared.application.WorkspaceAssistQueryService;
import com.bld.erp.system.security.WriteAccess;
import org.springframework.dao.DataAccessException;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/workspace")
public class WorkspaceAssistController {
    private final WorkspaceAssistQueryService queries;

    public WorkspaceAssistController(WorkspaceAssistQueryService queries) {
        this.queries = queries;
    }

    @PostMapping("/paste-resolve")
    @WriteAccess(WriteAccess.Policy.RESOLVE_PASTE)
    public Object resolve(@RequestBody WorkspaceAssistQueryService.Paste request) {
        return queries.resolve(request);
    }

    @RequirePermission(read = RequirePermission.Read.WORKSPACE)
    @GetMapping("/line-context")
    public Object context(@RequestParam String documentType, @RequestParam(required=false) String productCode,
            @RequestParam(required=false) UUID productId, @RequestParam(required=false) String warehouseCode,
            @RequestParam(required=false) UUID partnerId, @RequestParam(required=false) String partnerCode,
            @RequestParam(required=false) String billNo) {
        return queries.context(documentType, productCode, productId, warehouseCode, partnerId, partnerCode, billNo);
    }

    @RequirePermission(read = RequirePermission.Read.WORKSPACE)
    @GetMapping("/quick-search")
    public Object search(@RequestParam String q) {
        try {
            return queries.search(q.strip());
        } catch (DataAccessException e) {
            // PostgreSQL aborts the transaction on timeout. Degrade only after rollback.
            if (e.getMostSpecificCause() instanceof java.sql.SQLException sql && "57014".equals(sql.getSQLState())) {
                return Map.of("items", List.of(), "message", "检索超时，请缩小范围");
            }
            throw e;
        }
    }
}
