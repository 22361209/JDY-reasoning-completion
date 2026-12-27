package com.bld.erp.masterdata.api;

import com.bld.erp.masterdata.application.VehicleModelService;
import com.bld.erp.masterdata.application.VehicleModelService.*;
import java.util.*;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/master-data/fitment/models")
public class VehicleModelController {
    private final VehicleModelService service;

    public VehicleModelController(VehicleModelService service) {
        this.service=service;
    }

    @RequirePermission(value = {"master.fitment.read", "master.fitment.manage"}, anyOf = true)
    @GetMapping
    public List<Model> suggest(@RequestParam(defaultValue="") String q) { return service.suggest(q); }

    @RequirePermission("master.fitment.manage")
    @PostMapping
    public Model create(@RequestBody Edit edit) { return service.create(edit); }

    @RequirePermission("master.fitment.manage")
    @PatchMapping("/{id}")
    public Model edit(@PathVariable UUID id,@RequestBody Edit edit) { return service.edit(id,edit); }

    @RequirePermission("master.fitment.manage")
    @PostMapping("/merge-preview")
    public Plan preview(@RequestBody Merge merge) { return service.merge(merge,false); }

    @RequirePermission("master.fitment.manage")
    @PostMapping("/merge")
    public Plan merge(@RequestBody Merge merge) { return service.merge(merge,true); }
}
