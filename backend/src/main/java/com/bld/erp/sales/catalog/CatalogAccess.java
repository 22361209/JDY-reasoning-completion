package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.web.bind.annotation.*;

@Service
record CatalogAccess(CurrentPermissionService permissions, CurrentSessionService sessions,
                     OperationActorProvider actors) {
    static final String READ="sales.catalog.read", MANAGE="sales.catalog.manage",
        PRICE="sales.catalogPrice.read", EDIT_PRICE="sales.catalogPrice.manage",
        USE="sales.inquiry.use", PROSPECT="sales.prospect.manage";

    UUID actor() { return actors.captureCurrentUser().operatedBy(); }

    Map<UUID,String> owners() {
        Map<UUID,String> result=new LinkedHashMap<>();
        sessions.accountRecipients(TenantContext.requireTenant().accountSetId()).forEach(r ->
            result.put((UUID)r.get("id"),(String)r.get("display_name")));
        return result;
    }

    static void check(boolean ok,String message) {
        if (!ok) throw new ResponseStatusException(BAD_REQUEST,message);
    }
    static void current(boolean ok) {
        if (!ok) throw new ResponseStatusException(CONFLICT,"数据已变化，请刷新后重新确认");
    }
    static String required(String value) {
        check(value!=null && !value.isBlank(),"请输入必填项");
        return value.strip();
    }
    static void audit(OperationLogService logs,String action,String table,UUID id) {
        logs.logCurrent(OperationLogCommand.success("SALES",action,table,id,null,Map.of(),Map.of()));
    }
}

@org.springframework.core.annotation.Order(org.springframework.core.Ordered.HIGHEST_PRECEDENCE)
@RestControllerAdvice(basePackageClasses=CatalogAccess.class)
class CatalogErrors {
    @ExceptionHandler(DataIntegrityViolationException.class)
    @ResponseStatus(CONFLICT)
    Map<String,String> conflict() { return Map.of("message","编号、名称重复或字段约束不满足"); }
}
