package com.bld.erp.open;

import com.bld.erp.system.security.*;
import java.util.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/open/v1")
public class OpenController {
    private final OpenQueries queries;
    private final OpenDrafts drafts;
    public OpenController(OpenQueries queries,OpenDrafts drafts) { this.queries=queries; this.drafts=drafts; }

    @GetMapping("/openapi.json")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public Object document() { return OpenSpec.document(); }

    @GetMapping("/whoami")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public Object whoami() {
        var t=OpenAccess.require();
        var result=new LinkedHashMap<String,Object>();
        result.put("name",t.name());
        result.put("accountName",t.account().get("name"));
        result.put("accountCode",t.account().get("code"));
        result.put("scopes",t.scopes());
        result.put("allowWriteDraft",t.allowWriteDraft());
        result.put("expiresAt",t.expiresAt());
        return result;
    }

    @GetMapping("/shortage")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page shortage(@RequestParam Map<String,String> params) {
        return queries.query("shortage",params);
    }

    @GetMapping("/analytics/sales")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public Object salesAnalytics(@RequestParam Map<String,String> params) {
        return queries.analytics(params);
    }

    @GetMapping("/stock")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page stock(@RequestParam Map<String,String> params) {
        return queries.query("stock",params);
    }

    @GetMapping("/materials")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page materials(@RequestParam Map<String,String> params) {
        return queries.query("materials",params);
    }

    @GetMapping("/sales-orders")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page salesOrders(@RequestParam Map<String,String> params) {
        return queries.query("sales-orders",params);
    }

    @GetMapping("/purchase-orders")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page purchaseOrders(@RequestParam Map<String,String> params) {
        return queries.query("purchase-orders",params);
    }

    @GetMapping("/production-tasks")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page productionTasks(@RequestParam Map<String,String> params) {
        return queries.query("production-tasks",params);
    }

    @GetMapping("/prices/history")
    @RequirePermission(read=RequirePermission.Read.OPEN)
    public OpenQueries.Page pricesHistory(@RequestParam Map<String,String> params) {
        return queries.query("prices/history",params);
    }

    @PostMapping("/drafts/sales-orders")
    @WriteAccess(WriteAccess.Policy.OPEN_SALES)
    public OpenDrafts.Result sales(@RequestHeader("X-Idempotency-Key") String key,@RequestBody OpenDrafts.Draft draft) {
        return drafts.create(true,key,draft,drafts.reviewer(true));
    }

    @PostMapping("/drafts/purchase-orders")
    @WriteAccess(WriteAccess.Policy.OPEN_PURCHASE)
    public OpenDrafts.Result purchase(@RequestHeader("X-Idempotency-Key") String key,@RequestBody OpenDrafts.Draft draft) {
        return drafts.create(false,key,draft,drafts.reviewer(false));
    }
}
