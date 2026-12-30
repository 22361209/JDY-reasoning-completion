package com.bld.erp.production.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.production.application.RoutingService;
import com.bld.erp.production.application.RoutingService.*;
import com.bld.erp.system.security.*;
import java.util.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/production/routings")
public class RoutingController {
    private final RoutingService routes;
    private final CurrentSessionService session;

    public RoutingController(RoutingService routes, CurrentSessionService session) {
        this.routes = routes;
        this.session = session;
    }

    private UUID actor() { return UUID.fromString(session.currentUserId()); }

    @GetMapping
    @RequirePermission("production.routing.read")
    public Object list(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params, @RequestParam(defaultValue="") String status,
                       @RequestParam(defaultValue="1") int page) {
        return routes.list(SearchTerms.whole(params.get("terms"), q), status, page);
    }

    @GetMapping("/{id}")
    @RequirePermission("production.routing.read")
    public Object detail(@PathVariable UUID id) { return routes.detail(id); }

    @GetMapping("/products")
    @RequirePermission("production.routing.read")
    public Object products(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params, @RequestParam(required=false) UUID category,
                           @RequestParam(required=false) UUID bound, @RequestParam(defaultValue="1") int page,
                           @RequestParam(defaultValue="false") boolean exact) {
        return routes.products(q, category, bound, page, exact, SearchTerms.parse(params.get("terms")));
    }

    @GetMapping("/workshops")
    @RequirePermission("production.routing.write")
    public Object workshops(@RequestParam(defaultValue="") String q) { return routes.workshops(q); }

    @GetMapping("/options")
    @RequirePermission("production.routing.write")
    public Object options(@RequestParam(defaultValue="") String code) { return routes.options(code); }

    @GetMapping("/guidance")
    @RequirePermission("production.routing.read")
    public Object guidance(@RequestParam(required=false) List<UUID> productIds,
                           @RequestParam(required=false) String productCode,
                           @RequestParam(defaultValue="false") boolean includeDisabled) {
        return routes.guidance(productIds,productCode,includeDisabled);
    }

    // Copy submits a new code and the editable step snapshot through the same creation contract.
    @PostMapping
    @RequirePermission("production.routing.write")
    public Receipt create(@RequestBody Draft draft) { return routes.save(null, draft, actor()); }

    @PutMapping("/{id}")
    @RequirePermission("production.routing.write")
    public Receipt update(@PathVariable UUID id, @RequestBody Draft draft) { return routes.save(id, draft, actor()); }

    @PutMapping("/{id}/status")
    @RequirePermission("production.routing.write")
    public void status(@PathVariable UUID id, @RequestBody State state) { routes.status(id, state, actor()); }

    @DeleteMapping("/{id}")
    @RequirePermission("production.routing.write")
    public void delete(@PathVariable UUID id, @RequestParam long version) { routes.delete(id, version); }

    @PutMapping("/{id}/bindings")
    @RequirePermission("production.routing.write")
    public void bind(@PathVariable UUID id, @RequestBody Bindings body) { routes.bind(id, body, actor()); }
}
