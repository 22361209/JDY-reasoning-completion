package com.bld.erp.masterdata.api;

import com.bld.erp.shared.application.SearchTerms;
import org.springframework.util.MultiValueMap;
import com.bld.erp.masterdata.application.*;
import com.bld.erp.masterdata.application.ProductFitmentQueryService.*;
import java.util.*;
import com.bld.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.ResponseEntity;

@RestController
@RequestMapping("/api/master-data/fitment")
public class ProductFitmentController {
    private final ProductFitmentQueryService query;
    private final ProductFitmentService service;

    public ProductFitmentController(ProductFitmentQueryService query,ProductFitmentService service) {
        this.query=query;
        this.service=service;
    }

    @RequirePermission(value = {"master.fitment.read", "master.fitment.manage"}, anyOf = true)
    @GetMapping("/products")
    public List<Map<String,Object>> products(@RequestParam(defaultValue="") String q, @RequestParam MultiValueMap<String,String> params,
        @RequestParam(defaultValue="") List<String> missing, @RequestParam(required=false) Boolean enabled,
        @RequestParam(defaultValue="1") int page, @RequestParam(defaultValue="false") boolean grouped) {
        return query.products(SearchTerms.whole(params.get("terms"), q),missing,enabled,page,grouped);
    }

    @RequirePermission(value = {"master.fitment.read", "master.fitment.manage"}, anyOf = true)
    @GetMapping("/details")
    public Map<String,Map<String,Object>> details(@RequestParam List<UUID> ids) {
        return query.details(ids);
    }

    @RequirePermission(value = {"master.fitment.read", "master.fitment.manage"}, anyOf = true)
    @GetMapping("/dictionary")
    public List<Map<String,Object>> dictionary() { return query.dictionary(); }

    @RequirePermission(value = {"master.fitment.read", "master.fitment.manage"}, anyOf = true)
    @GetMapping("/products/{id}")
    public Detail detail(@PathVariable UUID id) { return query.detail(id); }

    @RequirePermission("master.fitment.manage")
    @PutMapping("/products/{id}")
    public Detail save(@PathVariable UUID id,@RequestBody Change change) { return service.save(id,change); }

    @RequirePermission("master.fitment.manage")
    @PostMapping("/products/{id}/preview")
    public ProductFitmentService.Preview preview(@PathVariable UUID id,@RequestBody Change change) {
        return service.preview(id,change);
    }

    @RequirePermission("master.fitment.manage")
    @GetMapping("/oe-conflicts")
    public List<Map<String,Object>> conflicts(@RequestParam String oe,@RequestParam(required=false) UUID excludeProductId) {
        return query.conflicts(oe,excludeProductId);
    }

    @RequirePermission("master.fitment.manage")
    @GetMapping("/inspection")
    public List<Map<String,Object>> inspect() { return query.inspect(); }
}

@RestControllerAdvice(assignableTypes={ProductFitmentController.class,VehicleModelController.class,MasterDataController.class})
class FitmentErrors {
    @ExceptionHandler(ProductFitmentService.Collision.class)
    ResponseEntity<?> collision(ProductFitmentService.Collision e) {
        return ResponseEntity.status(409).body(Map.of("sources",e.sources,"confirmation",e.confirmation,"message","其他物料已使用该 OE，请确认"));
    }

    @ExceptionHandler(org.springframework.dao.DuplicateKeyException.class)
    ResponseEntity<?> duplicate() {
        return ResponseEntity.status(409).body(Map.of("message","车型或 OE 已存在，请刷新核对"));
    }
}
