package com.bld.erp.masterdata.application;

import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

final class StaffReferences {
    private StaffReferences() {}
    private static final String ACTIVE="enabled AND audit_status='AUDITED'";

    static java.util.List<java.util.Map<String,Object>> activeEmployees(TenantJdbc db,String q) {
        if (q.length()>200) throw invalid("搜索内容不能超过 200 个字");
        return db.queryForList("""
            SELECT code,name FROM md_employee WHERE %s
              AND strpos(lower(code||' '||name),lower(?))>0 ORDER BY (code=?) DESC,code LIMIT 50
            """.formatted(ACTIVE),q.strip(),q.strip());
    }

    static String field(String type) {
        return switch(type) {
            case "warehouse", "productionDepartment" -> "manager";
            case "employee" -> "department";
            default -> null;
        };
    }

    static String resolve(TenantJdbc db,String field,String input,boolean lock) {
        return resolve(db,field,input,lock,false);
    }

    static String resolve(TenantJdbc db,String field,String input,boolean lock,boolean codeOnly) {
        var key=input==null ? "" : input.strip();
        if (codeOnly && key.isEmpty()) throw invalid("员工或部门编码不能为空");
        if (key.isEmpty()) return "";
        if (field.equals("department")) {
            var matches=CurrentSessionService.companyDepartments().stream()
                .filter(d->d.code().equals(key) || !codeOnly &&
                    (d.name().equals(key) || d.path().equals(key) || d.snapshot().equals(key)))
                .limit(2).toList();
            if (matches.isEmpty()) throw invalid("所属部门不存在或已停用，请选择启用的公司部门");
            if (matches.size()>1) throw invalid("所属部门重名，请按完整部门路径选择");
            return matches.getFirst().snapshot();
        }
        // Transit and reminders join by name. Even a code must identify a unique usable name.
        var rows=db.queryForList("""
            SELECT code,name,%s AS usable FROM md_employee
            WHERE code=? OR name=? OR name=(SELECT name FROM md_employee WHERE code=?)
            ORDER BY id
            """.formatted(ACTIVE) + (lock ? " FOR SHARE" : ""), key,key,key);
        var code=rows.stream().filter(r->key.equals(r.get("code"))).findFirst();
        String name=code.map(r->r.get("name").toString()).orElse(key);
        long count=rows.stream().filter(r->name.equals(r.get("name")) && Boolean.TRUE.equals(r.get("usable"))).count();
        if (count==0 || codeOnly && code.isEmpty() || code.isPresent() && !Boolean.TRUE.equals(code.get().get("usable")))
            throw invalid("员工不存在、未审核或已停用，请选择已审核启用的员工");
        if (count>1) throw invalid("在用员工姓名重复，无法确认负责人，请先核对员工档案");
        if (name.length()>120 || !name.equals(name.strip()) || name.isBlank())
            throw invalid("请先修正员工姓名，姓名不得为空、带首尾空格或超过 120 个字");
        return name;
    }

    private static ResponseStatusException invalid(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,reason);
    }
}
