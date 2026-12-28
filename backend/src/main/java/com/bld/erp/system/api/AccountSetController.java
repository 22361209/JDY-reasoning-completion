package com.bld.erp.system.api;

import java.util.Map;
import com.bld.erp.system.tenant.AccountSetView;

import com.bld.erp.system.tenant.AccountLifecycle;
import com.bld.erp.system.application.AccountSetManagementService;
import com.bld.erp.system.application.AccountSetInitializationService;
import com.bld.erp.system.application.AccountSetInventoryActivationService;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.RequirePermission;
import com.bld.erp.system.security.WriteAccess;
import com.bld.erp.system.security.WriteAccess.Policy;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/system/account-sets")
public class AccountSetController {
    private final CurrentSessionService currentSessionService;
    private final AccountSetInitializationService initializationService;
    private final AccountSetManagementService accountSetManagementService;
    private final AccountLifecycle accountSetMaintenanceService;
    private final AccountSetInventoryActivationService activationService;

    public AccountSetController(
        CurrentSessionService currentSessionService,
        AccountSetInitializationService initializationService,
        AccountSetManagementService accountSetManagementService,
        AccountLifecycle accountSetMaintenanceService,
        AccountSetInventoryActivationService activationService
    ) {
        this.currentSessionService = currentSessionService;
        this.initializationService = initializationService;
        this.accountSetManagementService = accountSetManagementService;
        this.accountSetMaintenanceService = accountSetMaintenanceService;
        this.activationService = activationService;
    }

    @RequirePermission(read = RequirePermission.Read.SESSION)
    @GetMapping("/current")
    public Map<String, Object> current() {
        return Map.of("current", AccountSetView.external(currentSessionService.currentAccountSet()));
    }

    @PostMapping("/current")
    @WriteAccess(Policy.SWITCH_AUTHORIZED_ACCOUNT_SET)
    public Map<String, Object> switchCurrent(@RequestBody SwitchAccountSetRequest request) {
        currentSessionService.switchAccountSet(request.accountSetCode());
        return Map.of("current", AccountSetView.external(currentSessionService.currentAccountSet()));
    }

    @PostMapping
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> create(@RequestBody AccountSetManagementService.AccountSetCreateRequest request) {
        return accountSetManagementService.createAccountSet(request);
    }

    @GetMapping("/manage")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> managedAccountSets() {
        return Map.of(
            "accountSets", accountSetManagementService.managedAccountSets(),
            "current", AccountSetView.external(currentSessionService.currentAccountSet())
        );
    }

    @PatchMapping("/{accountSetCode}/name")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> rename(@PathVariable String accountSetCode,
            @RequestBody AccountSetManagementService.RenameRequest request) {
        return accountSetManagementService.rename(accountSetCode, request);
    }

    @PatchMapping("/{accountSetCode}/enabled")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> setEnabled(@PathVariable String accountSetCode, @RequestBody AccountSetEnabledRequest request) {
        return accountSetManagementService.setEnabled(accountSetCode, Boolean.TRUE.equals(request.enabled()), request.reason());
    }

    @PostMapping("/current/repair-locked-initialization")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> repairLockedInitialization(@RequestBody(required = false) AccountTarget request) {
        return activationService.repairLockedInitialization(request == null ? null : request.expectedAccountSetId());
    }

    @PostMapping("/current/initialize")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> initializeCurrent(@RequestBody(required = false) InitializeAccountSetRequest request) {
        activationService.requirePlatformAdmin();
        return initializationService.initializeCurrentAccountSet(request != null && Boolean.TRUE.equals(request.clearBusinessData()),
            request == null ? null : request.expectedAccountSetId());
    }

    @GetMapping("/current/inventory-activation")
    @RequirePermission("system.account_set.manage")
    public AccountSetInventoryActivationService.Activation inventoryActivation() {
        return activationService.currentActivation();
    }

    @PostMapping("/current/inventory-activation")
    @RequirePermission("system.account_set.manage")
    public AccountSetInventoryActivationService.Activation activateInventory(@RequestBody(required = false) AccountTarget request) {
        activationService.requirePlatformAdmin();
        return activationService.activateCurrent(request == null ? null : request.expectedAccountSetId());
    }

    @GetMapping("/current/backups")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> currentBackups() {
        accountSetMaintenanceService.authorize(actor(),account());
        return Map.of("backups", accountSetMaintenanceService.backups(account()));
    }

    @PostMapping("/current/backups")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> backupCurrent(@RequestBody MaintenanceRequest request) {
        if (request.expectedAccountSetId()==null)
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST);
        var target=request.expectedAccountSetId();
        if (!account().equals(target)) {
            accountSetMaintenanceService.authorize(actor(),request.expectedAccountSetId());
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT);
        }
        return accountSetMaintenanceService.maintain(actor(),request.requestId(),target,"BACKUP",null);
    }

    @PostMapping("/current/backups/{backupName}/restore")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> restoreCurrent(@PathVariable String backupName, @RequestBody MaintenanceRequest request) {
        accountSetMaintenanceService.authorize(actor(),request.expectedAccountSetId());
        if (!account().equals(request.expectedAccountSetId())) throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT);
        return accountSetMaintenanceService.maintain(actor(),request.requestId(),request.expectedAccountSetId(),"RESTORE",backupName);
    }

    private java.util.UUID actor() { return java.util.UUID.fromString(currentSessionService.currentUserId()); }
    private java.util.UUID account() { return java.util.UUID.fromString(currentSessionService.currentAccountSetId()); }

    public record MaintenanceRequest(String requestId,java.util.UUID expectedAccountSetId,String action,String confirmCode) {}

    @GetMapping("/jobs/{id}")
    @RequirePermission("system.account_set.manage")
    public Map<String,Object> job(@PathVariable java.util.UUID id) {
        var job = accountSetMaintenanceService.job(id,actor());
        if (!"ADMIN".equals(currentSessionService.platformRoleCode()))
            accountSetMaintenanceService.authorize(actor(),(java.util.UUID)job.get("accountSetId"));
        return job;
    }

    @PostMapping("/jobs/takeover")
    @RequirePermission("system.account_set.manage")
    public Map<String,Object> takeover() {
        return Map.of("recovered", accountSetMaintenanceService.takeover(actor()));
    }

    @PostMapping("/maintenance")
    @RequirePermission("system.account_set.manage")
    public Map<String,Object> maintenance(@RequestBody MaintenanceRequest request) {
        if (!java.util.Set.of("ARCHIVE","DELETE").contains(request.action()) || account().equals(request.expectedAccountSetId()))
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.CONFLICT);
        return accountSetMaintenanceService.maintain(actor(),request.requestId(),request.expectedAccountSetId(),
            request.action(),request.confirmCode());
    }

    public record SwitchAccountSetRequest(String accountSetCode) {
    }

    public record AccountSetEnabledRequest(Boolean enabled, String reason) {
    }

    public record AccountTarget(String expectedAccountSetId) {
    }

    public record InitializeAccountSetRequest(Boolean clearBusinessData, String expectedAccountSetId) {
    }
}
