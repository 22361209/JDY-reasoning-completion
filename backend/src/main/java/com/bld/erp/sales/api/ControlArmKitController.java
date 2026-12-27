package com.bld.erp.sales.api;

import com.bld.erp.sales.application.ControlArmKits;
import com.bld.erp.sales.application.ControlArmKits.Action;
import com.bld.erp.system.security.*;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.UUID;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/sales/kits")
public class ControlArmKitController {
    private final ControlArmKits kits;
    private final CurrentSessionService session;
    private final CurrentPermissionService permissions;

    public ControlArmKitController(ControlArmKits kits,CurrentSessionService session,CurrentPermissionService permissions) {
        this.kits=kits;
        this.session=session;
        this.permissions=permissions;
    }

    @GetMapping
    @RequirePermission("sales.kit.view")
    public Object list(@RequestParam(defaultValue="") String q) { return kits.list(q); }

    @GetMapping("/references")
    @RequirePermission("sales.kit.view")
    public Object references() { return kits.references(permissions.hasPermission("sales.kit.manage")); }

    @GetMapping("/{id}")
    @RequirePermission("sales.kit.view")
    public Object detail(@PathVariable UUID id,@RequestParam UUID warehouse) {
        return kits.detail(id,warehouse,permissions.hasPermission("sales.kit.manage"));
    }

    @GetMapping("/{id}/last-split")
    @RequirePermission({"sales.kit.view","sales.kit.manage"})
    public Object lastSplit(@PathVariable UUID id,@RequestParam UUID warehouse) {
        return kits.lastSplit(id,warehouse);
    }

    @PostMapping("/save")
    @RequirePermission({"sales.kit.view","sales.kit.manage"})
    public Object save(@RequestBody JsonNode body) { return submit(Action.SAVE,body); }

    @PostMapping("/split")
    @RequirePermission({"sales.kit.view","sales.kit.manage"})
    public Object split(@RequestBody JsonNode body) { return submit(Action.SPLIT,body); }

    @PostMapping("/pack")
    @RequirePermission({"sales.kit.view","sales.kit.pack"})
    public Object pack(@RequestBody JsonNode body) { return submit(Action.PACK,body); }

    @PostMapping("/create")
    @RequirePermission({"sales.kit.view","sales.kit.manage","master.data.manage"})
    public Object create(@RequestBody JsonNode body) { return submit(Action.CREATE,body); }

    private JsonNode submit(Action action,JsonNode body) {
        return kits.execute(UUID.fromString(session.currentUserId()),action,body);
    }
}
