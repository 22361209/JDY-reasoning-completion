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
    public BackupLocationController(BackupLocationService service) { this.service = service; }

    @GetMapping
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> settings() { return service.settings(); }

    @PutMapping
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> update(@RequestBody LocationRequest request) { return service.update(request.directory()); }

    public record LocationRequest(String directory) {}
}
