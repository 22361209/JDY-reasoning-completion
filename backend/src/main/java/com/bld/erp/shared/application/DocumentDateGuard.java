package com.bld.erp.shared.application;

import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.TenantJdbc;
import java.time.LocalDate;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/** Validate user-selected dates only. Automatic postings and lifecycle actions have no new date input. */
@Component
public final class DocumentDateGuard {
    private final CurrentPermissionService access;
    private final TenantJdbc db;
    public DocumentDateGuard(CurrentPermissionService access, TenantJdbc db) {
        this.access=access;
        this.db=db;
    }

    public void check(String table, String billNo, Object input) {
        if (input == null || input.toString().isBlank()) return;
        LocalDate date;
        try { date=LocalDate.parse(input.toString().strip()); }
        catch (java.time.format.DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"单据日期无效");
        }
        if (!date.isBefore(AccountTimeZone.today()) || access.hasPermission(CurrentPermissionService.BACKDATE)) return;
        if (billNo!=null && !billNo.isBlank() && db.queryForList(
                "SELECT bill_date FROM "+DocumentHeader.checked(table)+" WHERE bill_no=? AND status='DRAFT' FOR UPDATE",
                LocalDate.class,billNo.strip()).contains(date)) return;
        throw new ResponseStatusException(HttpStatus.FORBIDDEN,"无权选择本日之前的单据日期，请联系管理员授权");
    }
}
