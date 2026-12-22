package com.jdy.erp.system.api;

import java.util.Map;
import com.jdy.erp.system.application.BackupLocationService;
import com.jdy.erp.system.security.RequirePermission;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/system/backup-location")
public class BackupLocationController {
    private final BackupLocationService service;
    private final com.jdy.erp.system.security.CurrentPermissionService permissions;
    public BackupLocationController(BackupLocationService service, com.jdy.erp.system.security.CurrentPermissionService permissions) {
        this.service = service;
        this.permissions = permissions;
    }

    private void requireAdmin() {
        if (!permissions.platformAdmin()) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.FORBIDDEN);
    }

    @GetMapping
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> settings() { requireAdmin(); return service.settings(); }

    @PutMapping
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> update(@RequestBody LocationRequest request) { requireAdmin(); return service.update(request.directory()); }

    public record LocationRequest(String directory) {}
}
