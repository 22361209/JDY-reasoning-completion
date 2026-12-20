package com.jdy.erp.system.api;

import java.util.Map;

import com.jdy.erp.system.application.AccountSetMaintenanceService;
import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.application.AccountSetInitializationService;
import com.jdy.erp.system.application.AccountSetInventoryActivationService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.security.RequirePermission;
import com.jdy.erp.system.security.WriteAccess;
import com.jdy.erp.system.security.WriteAccess.Policy;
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
    private final AccountSetMaintenanceService accountSetMaintenanceService;
    private final AccountSetInventoryActivationService activationService;

    public AccountSetController(
        CurrentSessionService currentSessionService,
        AccountSetInitializationService initializationService,
        AccountSetManagementService accountSetManagementService,
        AccountSetMaintenanceService accountSetMaintenanceService,
        AccountSetInventoryActivationService activationService
    ) {
        this.currentSessionService = currentSessionService;
        this.initializationService = initializationService;
        this.accountSetManagementService = accountSetManagementService;
        this.accountSetMaintenanceService = accountSetMaintenanceService;
        this.activationService = activationService;
    }

    @GetMapping("/current")
    public Map<String, Object> current() {
        return Map.of("current", currentSessionService.currentAccountSet());
    }

    @PostMapping("/current")
    @WriteAccess(Policy.SWITCH_AUTHORIZED_ACCOUNT_SET)
    public Map<String, Object> switchCurrent(@RequestBody SwitchAccountSetRequest request) {
        currentSessionService.switchAccountSet(request.accountSetCode());
        return Map.of("current", currentSessionService.currentAccountSet());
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
            "current", currentSessionService.currentAccountSet()
        );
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
        return activationService.activateCurrent(request == null ? null : request.expectedAccountSetId());
    }

    @GetMapping("/current/backups")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> currentBackups() {
        return Map.of("backups", accountSetMaintenanceService.currentBackups());
    }

    @PostMapping("/current/backups")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> backupCurrent() {
        return accountSetMaintenanceService.backupCurrentAccountSet();
    }

    @PostMapping("/current/backups/{backupName}/restore")
    @RequirePermission("system.account_set.manage")
    public Map<String, Object> restoreCurrent(@PathVariable String backupName, @RequestBody(required = false) AccountTarget request) {
        return accountSetMaintenanceService.restoreCurrentAccountSet(backupName, request == null ? null : request.expectedAccountSetId());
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
