package com.bld.erp.sales.catalog;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import org.springframework.web.bind.annotation.*;
import jakarta.servlet.http.HttpServletResponse;
import java.io.*;

@RestController
@RequestMapping("/api/sales/prospects")
public class ProspectController {
    private final CatalogAccess access;
    private final ProspectService service;
    ProspectController(CatalogAccess access,ProspectService service) {
        this.access=access;
        this.service=service;
    }

    @GetMapping @RequirePermission(value={PROSPECT,USE},anyOf=true)
    public Object list(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params, @RequestParam(defaultValue="1") int page) {
        return service.list(SearchTerms.whole(params.get("terms"), q),access.permissions().hasPermission(PROSPECT),page);
    }

    private UUID owner(ProspectService.Edit edit) {
        UUID actor=access.actor();
        if (edit.ownerUserId()==null) return actor;
        check(access.owners().containsKey(edit.ownerUserId()),"负责人不在当前账套");
        return edit.ownerUserId();
    }

    @PostMapping @RequirePermission(PROSPECT)
    public Object create(@RequestBody ProspectService.Edit edit) {
        return service.save(null,edit,owner(edit));
    }

    @PutMapping("/{id}") @RequirePermission(PROSPECT)
    public Object edit(@PathVariable UUID id,@RequestBody ProspectService.Edit edit) {
        return service.save(id,edit,owner(edit));
    }

    @PostMapping("/{id}/status") @RequirePermission(PROSPECT)
    public Object status(@PathVariable UUID id,@RequestBody ProspectService.Change change) {
        access.actor();
        return service.status(id,change);
    }

    @PostMapping("/{id}/promote") @RequirePermission(PROSPECT)
    public Object promote(@PathVariable UUID id,@RequestBody ProspectService.Change change) {
        access.actor();
        return service.promote(id,change,access.owners());
    }
}
