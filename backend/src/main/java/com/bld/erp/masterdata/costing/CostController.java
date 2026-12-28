package com.bld.erp.masterdata.costing;

import com.bld.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.*;
import java.util.*;
import static com.bld.erp.masterdata.costing.CostService.*;
import static com.bld.erp.masterdata.costing.CostJson.*;

@RestController
@RequestMapping("/api/master-data/tube-sheet-costing")
public class CostController {
    private final CostService service;
    public CostController(CostService service) { this.service=service; }

    @ExceptionHandler({IllegalArgumentException.class,
        org.springframework.http.converter.HttpMessageNotReadableException.class,
        org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
    @ResponseStatus(org.springframework.http.HttpStatus.BAD_REQUEST)
    public Map<String,String> invalid() { return Map.of("message","请检查核价字段、尺寸与公差"); }

    @ExceptionHandler(org.springframework.dao.DataIntegrityViolationException.class)
    public org.springframework.http.ResponseEntity<Map<String,Object>> integrity(
            org.springframework.dao.DataIntegrityViolationException failure) {
        if (com.bld.erp.shared.application.DuplicateKeyMessages.isUniqueViolation(failure)) {
            String message = com.bld.erp.shared.application.DuplicateKeyMessages.resolve(failure, "核价编码或唯一记录已存在，请刷新后重试");
            return org.springframework.http.ResponseEntity.status(409).body(Map.of("status", 409, "message", message));
        }
        return org.springframework.http.ResponseEntity.badRequest().body(Map.of("status", 400, "message", "请检查核价字段、尺寸与公差"));
    }

    @PostMapping("/lookup")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object lookup(@RequestBody String body) {
        return view(service.lookup(read(body,Selection.class)));
    }

    @PostMapping("/benchmarks")
    @RequirePermission(value={R,M},anyOf=true)
    public Object benchmarks(@RequestBody String body) {
        return view(service.benchmarks(read(body,Selection.class)));
    }

    @GetMapping("/products")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object products(@RequestParam(defaultValue="") String q, @RequestParam(defaultValue="1") int page) {
        return view(service.products(q, page));
    }

    @GetMapping("/cards")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object list(@RequestParam(defaultValue="") String q, @RequestParam(defaultValue="1") int page) {
        return view(service.list(q, page));
    }

    @GetMapping("/cards/{productId}")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object card(@PathVariable UUID productId) {
        return view(service.card(productId));
    }

    @GetMapping("/cards/{productId}/bom-reference")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object bom(@PathVariable UUID productId) {
        return view(service.bom(productId));
    }

    @GetMapping("/grades/basic")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object grades() {
        return view(service.grades());
    }

    @PostMapping("/weights/preview")
    @RequirePermission(value={D,R,M},anyOf=true)
    public Object preview(@RequestBody String body) {
        return view(service.preview(read(body,WeightInput.class)));
    }

    @PutMapping("/grades/{gradeId}")
    @RequirePermission(D)
    public Object saveGrade(@PathVariable UUID gradeId, @RequestBody String body) {
        return view(service.saveGrade(gradeId, read(body,GradeInput.class)));
    }

    @PutMapping("/cards/{productId}/geometry")
    @RequirePermission(D)
    public Object geometry(@PathVariable UUID productId, @RequestBody String body) {
        return view(service.geometry(productId, read(body,GeometryInput.class)));
    }

    @PutMapping("/cards/{productId}/pricing")
    @RequirePermission(M)
    public Object pricing(@PathVariable UUID productId, @RequestBody String body) {
        return view(service.pricing(productId, read(body,PriceInput.class)));
    }

    @PutMapping("/cards/{productId}")
    @RequirePermission({D,M})
    public Object full(@PathVariable UUID productId, @RequestBody String body) {
        return view(service.full(productId, read(body,CardInput.class)));
    }

    @PostMapping("/quotes/preview")
    @RequirePermission(value={R,M},anyOf=true)
    public Object simulate(@RequestBody String body) {
        return view(service.simulate(read(body,CardInput.class)));
    }

    @GetMapping("/cards/{productId}/quote")
    @RequirePermission(value={R,M},anyOf=true)
    public Object current(@PathVariable UUID productId) {
        return view(service.current(productId));
    }

    @GetMapping("/cards/{productId}/comparison")
    @RequirePermission(value={R,M},anyOf=true)
    public Object comparison(@PathVariable UUID productId, @RequestParam(defaultValue="1") int page) {
        return view(service.comparison(productId, page));
    }

    @GetMapping("/market")
    @RequirePermission(value={R,M},anyOf=true)
    public Object market(@RequestParam UUID gradeId) {
        return view(service.market(gradeId));
    }

    @PostMapping("/market/preview")
    @RequirePermission(M)
    public Object previewMarket(@RequestBody String body) {
        return view(service.previewMarket(read(body,CostMarket.Change.class)));
    }

    @PostMapping("/market/confirm")
    @RequirePermission(M)
    public Object confirm(@RequestBody String body) {
        return view(service.confirm(read(body,CostMarket.Change.class)));
    }

    @GetMapping("/audit")
    @RequirePermission(M)
    public Object audit(@RequestParam(defaultValue="1") int page) {
        return view(service.audit(page));
    }
}
