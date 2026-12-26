package com.bld.erp.collaboration;

import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.*;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
class CollaborationAccess {
    enum Document {
        purchaseOrder("purchase_order","purchase.order"), purchaseIn("purchase_in","purchase.in"),
        outsourcingWorkOrder("outsourcing_work_order","production.document"),
        outsourcingIn("outsourcing_receipt","production.document"),
        productionPlan("production_plan","production.task"), productionTask("production_task","production.task"),
        productIn("production_completion","production.document"), otherStockIn("other_stock_in","inventory.other_stock_in");
        final String table, permission;
        Document(String table,String permission) { this.table=table; this.permission=permission; }
    }

    record Person(UUID id,String name,String employee,UUID department,String departmentName,UUID role,String roleCode,String roleName,Set<String> rights) {
        boolean allowed(Document doc,boolean audit) {
            return doc==null || rights.contains(doc.permission+".read") && (!audit || rights.contains(doc.permission+".audit"));
        }
    }

    record Scope(Person me,Map<UUID,Person> users) {
        Person require(UUID id,Document doc,boolean audit) {
            var person=users.get(id);
            if (person==null || !person.allowed(doc,audit)) throw missing();
            return person;
        }
    }

    static ResponseStatusException missing() { return new ResponseStatusException(HttpStatus.NOT_FOUND,"记录不可用"); }
    static void valid(boolean ok) { if(!ok) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请检查协同参数"); }
    static void current(boolean ok) { if(!ok) throw new ResponseStatusException(HttpStatus.CONFLICT,"内容已变更，请刷新"); }

    private final CurrentSessionService sessions;
    CollaborationAccess(CurrentSessionService sessions) { this.sessions=sessions; }

    Map<UUID,Person> directory() {
        var users=new LinkedHashMap<UUID,Person>();
        for(var row:sessions.accountRecipients(TenantContext.requireTenant().accountSetId())) {
            var id=(UUID)row.get("id");
            users.put(id,new Person(id,(String)row.get("display_name"),(String)row.get("employee_code"),
                (UUID)row.get("department_id"),(String)row.get("department_name"),(UUID)row.get("role_id"),
                (String)row.get("role_code"),(String)row.get("role_name"),
                new HashSet<>(Arrays.asList(row.get("rights").toString().split(",")))));
        }
        return users;
    }

    Scope scope() {
        var users=directory();
        var me=users.get(UUID.fromString(sessions.currentUserId()));
        if(me==null || !TenantContext.requireTenant().accountSetId().equals(sessions.currentAccountSetId())) throw missing();
        return new Scope(me,users);
    }
}
