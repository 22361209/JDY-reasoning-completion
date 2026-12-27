package com.bld.erp.masterdata.api;

import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.masterdata.application.ProductAttachmentService;
import com.bld.erp.system.security.CurrentPermissionService;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/master-data/product")
public class ProductAttachmentController {
    private final ProductAttachmentService service;
    private final CurrentPermissionService permissions;

    public ProductAttachmentController(ProductAttachmentService service, CurrentPermissionService permissions) {
        this.service = service;
        this.permissions = permissions;
    }

    @RequirePermission(value = {"master.product.read", "inventory.stock.view"}, anyOf = true)
    @GetMapping("/{code}/attachments")
    public ResponseEntity<ProductAttachmentService.AttachmentResult> read(@PathVariable String code, @RequestParam long version) {
        if (!permissions.hasPermission("master.product.read") && !permissions.hasPermission("inventory.stock.view")) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "当前角色无权查看物料附件");
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.read(code, version));
    }
}
