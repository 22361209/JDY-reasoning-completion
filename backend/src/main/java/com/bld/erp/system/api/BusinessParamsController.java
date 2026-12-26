package com.bld.erp.system.api;

import com.bld.erp.system.application.BusinessParamsService;
import com.bld.erp.system.application.BusinessParamsService.Params;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/system/business-params")
public class BusinessParamsController {
    private final BusinessParamsService service;

    public BusinessParamsController(BusinessParamsService service) {
        this.service = service;
    }

    @GetMapping
    @RequirePermission("system.businessParams.read")
    public Params read() {
        return service.read();
    }

    @PutMapping(consumes="application/json")
    @RequirePermission("system.businessParams.manage")
    public Params update(@RequestBody String body) {
        return service.update(body);
    }
}
