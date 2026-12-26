package com.bld.erp;

import com.bld.erp.collaboration.EventPump;
import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class CollaborationTest extends HttpSecurityFixture {
    private static final String API="/api/collaboration/";
    private final ObjectMapper json=new ObjectMapper();
    private Map<String,Object> account;
    private JdbcTemplate raw;
    private UUID me,plan,line;
    private void open() throws Exception {
        var code="TASK"+UUID.randomUUID().toString().substring(0,8);
        account=NativeFixture.create(lifecycle,platform,owner,code);
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(code);
        me=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        raw.update("INSERT INTO purchase_order(bill_no,supplier_id,bill_date,remark) SELECT 'PO-220',id,current_date,'secret-price' FROM md_supplier LIMIT 1");
    }
    private JsonNode call(MockHttpServletRequestBuilder req,Object body,int status) throws Exception {
        var result=mvc.perform(req.session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(body))).andReturn().getResponse();
        assertThat(result.getStatus()).as(result.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).isEqualTo(status);
        return json.readTree(result.getContentAsByteArray());
    }
    private void drain() {
        TenantContext.setTenant(account);
        try { context.getBean(EventPump.class).drain(); }
        finally { TenantContext.clear(); }
        assertThat(count("collab_event WHERE error_code='RETRY'")).isZero();
    }
    private int count(String what) { return raw.queryForObject("SELECT count(*) FROM "+what,Integer.class); }
    private String task(String intent) throws Exception {
        var body=Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),"taskType",intent.equals("ACK")?"NOTICE":"TODO",
            "intent",intent,"docType","purchaseOrder","docId",raw.queryForObject("SELECT id FROM purchase_order",UUID.class),"remark","private");
        var result=call(post(API+"tasks"),body,200);
        assertThat(call(post(API+"tasks"),body,200)).isEqualTo(result);
        return result.path("ids").get(0).asText();
    }
    @Test void personalAndAudit() throws Exception {
        open();
        var recipients=call(get(API+"recipients?docType=purchaseOrder&intent=AUDIT"),null,200);
        assertThat(recipients.toString()).contains(me.toString()).doesNotContain("username","role","email");
        String audit=task("AUDIT"),cancelled=task("AUDIT"),notice=task("ACK"),handle=task("HANDLE");
        var version=Map.of("expectedVersion",0);
        call(post(API+"tasks/"+audit+"/complete"),version,409);
        call(post(API+"tasks/"+cancelled+"/cancel"),version,200);
        assertThat(call(post(API+"tasks/"+notice+"/read"),version,200).path("status").asText()).isEqualTo("OPEN");
        call(post(API+"tasks/"+notice+"/complete"),Map.of("expectedVersion",1),200);
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        assertThat(count("collab_task WHERE completion_reason='AUTO_AUDIT'")).isOne();
        assertThat(call(get(API+"tasks/"+handle),null,200).toString()).contains("private","PO-220").doesNotContain("secret-price","amount","supplier");
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='AUDIT' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE status='CANCELLED'")).isOne();
        call(post(API+"tasks/"+handle+"/complete"),version,200);
        assertThat(call(get(API+"tasks/summary"),null,200).path("todo").asInt()).isOne();
        var free=Map.of("requestId",UUID.randomUUID(),"recipients",List.of(me),"taskType","NOTICE","intent","ACK","remark","independent");
        call(post(API+"tasks"),free,200);
        assertThat(call(get(API+"tasks?box=notices"),null,200).toString()).contains("independent");
    }
    @Test void accountBoundaries() throws Exception {
        open();
        String task=task("HANDLE");
        var sender=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash)
            SELECT ?,'协同发起人',password_hash FROM sys_user WHERE username=? RETURNING id
            """,UUID.class,"sender_"+UUID.randomUUID(),owner);
        assertThat(call(get(API+"recipients"),null,200).toString()).doesNotContain(sender.toString());
        platform.update("""
            INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code)
            SELECT ?,?::uuid,id,code FROM sys_role WHERE code='ADMIN'
            """,sender,id);
        raw.update("UPDATE collab_task SET issuer_user_id=?,issuer_display_name='协同发起人' WHERE id=?::uuid",sender,task);
        assertThat(call(get(API+"tasks/"+task),null,200).toString()).contains("PO-220")
            .doesNotContain("private","secret-price","unitPrice","supplier","amount");
        call(post(API+"tasks/"+task+"/cancel"),Map.of("expectedVersion",0),404);
        platform.update("UPDATE sys_user_account_set SET enabled=false WHERE user_id=?",sender);
        assertThat(call(get(API+"recipients"),null,200).toString()).doesNotContain(sender.toString());
        call(get(API+"tasks/"+task),null,404);
        platform.update("UPDATE sys_user_account_set SET enabled=true WHERE user_id=?",sender);
        var permission="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.read'";
        try {
            platform.update(permission,false);
            call(get(API+"tasks/"+task),null,404);
            assertThat(call(get(API+"tasks"),null,200).size()).isZero();
            assertThat(call(get(API+"tasks/summary"),null,200).path("todo").asInt()).isZero();
        } finally { platform.update(permission,true); }
        platform.update("DELETE FROM sys_user_account_set WHERE user_id=?",sender);
        platform.update("DELETE FROM sys_user WHERE id=?",sender);
        var old=id;
        open();
        assertThat(count("purchase_order WHERE bill_no='PO-220'")).isOne();
        assertThat(call(get(API+"tasks"),null,200).size()).isZero();
        call(get(API+"tasks/"+task),null,404);
        id=old;
        call(get(API+"tasks"),null,409);
    }
    private void seed() throws Exception {
        open();
        raw.update("INSERT INTO prod_bom(code,product_id,audit_status,enabled) SELECT 'B220',id,'AUDITED',true FROM md_product WHERE code='CP-001'");
        raw.update("""
            INSERT INTO prod_bom_line(bom_id,line_no,material_id,qty,material_qty,product_qty,issue_warehouse_id)
            SELECT b.id,1,m.id,1,1,1,w.id FROM prod_bom b,md_product m,md_warehouse w
            WHERE b.code='B220' AND m.code='PJ-014' AND w.code='CK-001'
            """);
        plan=raw.queryForObject("""
            INSERT INTO production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            SELECT 'PLAN220',b.id,b.product_id,w.id,10,'AUDITED' FROM prod_bom b,md_warehouse w WHERE b.code='B220' AND w.code='CK-001'
            RETURNING id
            """,UUID.class);
        raw.update("""
            INSERT INTO production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            SELECT id,n,bom_id,product_id,warehouse_id,planned_qty,'P','P','B220',1 FROM production_plan,generate_series(1,2)n
            """);
        line=raw.queryForObject("SELECT id FROM production_plan_line WHERE line_no=1",UUID.class);
        balance(0);
        assertThat(count("collab_event")).isZero();
    }
    private void balance(int qty) {
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_available,qty_on_hand)
            SELECT m.id,w.id,?,? FROM md_product m,md_warehouse w WHERE m.code='PJ-014' AND w.code='CK-001'
            ON CONFLICT(product_id,warehouse_id) DO UPDATE SET qty_available=excluded.qty_available,qty_on_hand=excluded.qty_on_hand
            """,qty,qty);
    }
    private JsonNode watch(UUID key,boolean enabled) throws Exception {
        var version=raw.queryForObject("SELECT version FROM production_plan",Long.class);
        return call(put("/api/production/plans/"+plan+"/lines/"+key+"/watch"),
            Map.of("enabled",enabled,"expectedVersion",version),200);
    }
    @Test void arrivalAndReadiness() throws Exception {
        seed();
        raw.update("INSERT INTO purchase_in(bill_no,supplier_id,bill_date) SELECT 'IN220',id,current_date FROM md_supplier LIMIT 1");
        raw.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount)
            SELECT h.id,1,m.id,w.id,10,1,10 FROM purchase_in h,md_product m,md_warehouse w WHERE m.code='PJ-014' AND w.code='CK-002'
            """);
        assertThat(watch(line,true).path("watchState").asText()).isEqualTo("SHORT");
        var group=raw.queryForObject("""
            SELECT encode(sha256(convert_to(concat_ws(':',current_database(),?,material_id,issue_warehouse_id),'UTF8')),'hex')
            FROM prod_bom_line WHERE bom_id=(SELECT id FROM prod_bom WHERE code='B220')
            """,String.class,plan);
        var mapped=call(get(API+"plan-lines?groupId="+group),null,200);
        assertThat(mapped.size()).isEqualTo(2);
        assertThat(mapped.get(0).path("planLineId").asText()).isEqualTo(line.toString());
        assertThat(mapped.get(0).path("watching").asBoolean()).isTrue();
        raw.update("UPDATE purchase_in_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-001')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        assertThat(count("collab_event WHERE error_code='UNASSIGNED'")).isPositive();
        assertThat(count("collab_task WHERE intent='ARRIVAL'")).isZero();
        raw.update("INSERT INTO md_employee(code,name,audit_status) VALUES ('WH220','仓管甲','AUDITED')");
        raw.update("UPDATE md_warehouse SET manager='仓管甲' WHERE code='CK-001'");
        platform.update("UPDATE sys_user_account_set SET employee_code='WH220' WHERE user_id=? AND account_set_id=?::uuid",me,id);
        call(post(API+"events/replay"),Map.of(),200);
        drain();
        assertThat(call(get(API+"tasks?status=OPEN"),null,200).toString()).contains("ARRIVAL");
        var body=Map.of("type","purchase-in","ids",List.of(raw.queryForObject("SELECT id FROM purchase_in",UUID.class)));
        assertThat(call(post(API+"priority"),body,200).get(0).path("urgentPriority").asBoolean()).isTrue();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isPositive();
        raw.update("UPDATE purchase_in SET status='AUDITED',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("UPDATE purchase_in SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isOne();
        raw.update("UPDATE purchase_in SET status='VOID',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("DELETE FROM purchase_in_line");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("INSERT INTO outsourcing_work_order(bill_no,supplier_id) SELECT 'WO220',id FROM md_supplier LIMIT 1");
        raw.update("INSERT INTO outsourcing_receipt(bill_no,source_work_order_id,supplier_id) SELECT 'OR220',id,supplier_id FROM outsourcing_work_order");
        raw.update("""
            INSERT INTO outsourcing_receipt_line(receipt_id,line_no,product_id,warehouse_id,qty)
            SELECT h.id,1,m.id,w.id,10 FROM outsourcing_receipt h,md_product m,md_warehouse w WHERE m.code='PJ-014' AND w.code='CK-001'
            """);
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        raw.update("UPDATE outsourcing_receipt_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-002')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='SHORT'")).isOne();
        raw.update("UPDATE outsourcing_receipt_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-001')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        raw.update("UPDATE outsourcing_receipt SET status='AUDITED',version=version+1");
        balance(10);
        drain();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        var other=raw.queryForObject("SELECT id FROM production_plan_line WHERE line_no=2",UUID.class);
        assertThat(watch(other,true).path("sharedMaterialWarning").asBoolean()).isTrue();
        assertThat(count("collab_task WHERE intent='READY'")).isOne();
        raw.update("UPDATE outsourcing_receipt SET status='DRAFT',version=version+1");
        balance(0);drain();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isZero();
        raw.update("UPDATE outsourcing_receipt SET status='VOID',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        raw.update("DELETE FROM outsourcing_receipt_line");
        balance(20);drain();drain();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isEqualTo(2);
        assertThat(count("urgent_watch WHERE epoch=2")).isOne();
        watch(line,false);
        assertThat(count("urgent_watch WHERE active")).isOne();
        raw.update("UPDATE production_plan SET close_status='CLOSED',version=version+1");
        raw.update("UPDATE production_plan SET close_status='OPEN',version=version+1");
        drain();
        assertThat(count("urgent_watch WHERE active")).isZero();
    }
    @Test void lifecycleAndRollback() throws Exception {
        seed();
        raw.update("UPDATE prod_bom SET enabled=false WHERE code='B220'");
        assertThat(watch(line,true).path("watchState").asText()).isEqualTo("UNAVAILABLE");
        drain();
        int before=count("collab_event");
        raw.execute("BEGIN; UPDATE inv_stock_balance SET version=version+1; ROLLBACK");
        assertThat(count("collab_event")).isEqualTo(before);
        raw.update("UPDATE prod_bom SET enabled=true WHERE code='B220'");
        raw.update("""
            INSERT INTO production_task(bill_no,plan_id,plan_line_id,bom_id,product_id,warehouse_id,qty,source_kind)
            SELECT 'T220',plan_id,id,bom_id,product_id,warehouse_id,3,'PLAN_ROOT' FROM production_plan_line WHERE line_no=1
            """);
        drain();
        assertThat(call(get(API+"plan-lines?planId="+plan),null,200).get(0).path("remainingQty").asInt()).isEqualTo(7);
        int start=count("collab_event");
        TenantContext.setTenant(account);
        try {
            var tx=new org.springframework.transaction.support.TransactionTemplate(context.getBean(
                "tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class));
            tx.executeWithoutResult(state->{
                tenant.update("UPDATE production_plan SET frozen_status='FROZEN'");
                tenant.update("UPDATE production_plan_line SET priority=priority+1");
                assertThat(count("collab_event")).isEqualTo(start);
            });
        } finally { TenantContext.clear(); }
        for(int i=0;i<100 && count("urgent_watch WHERE suspended")==0;i++) Thread.sleep(50);
        assertThat(count("collab_event")).isEqualTo(start+1);
        assertThat(count("urgent_watch WHERE suspended")).isOne();
        raw.update("UPDATE production_plan SET frozen_status='NORMAL'");
        drain();
        assertThat(count("urgent_watch WHERE suspended")).isZero();
        raw.update("UPDATE md_warehouse SET enabled=false WHERE code='CK-001'");
        raw.update("UPDATE production_task SET qty=4");
        context.getBean(EventPump.class).recover();
        for(int i=0;i<100 && count("urgent_watch WHERE watch_state='UNAVAILABLE'")==0;i++) Thread.sleep(50);
        assertThat(count("urgent_watch WHERE watch_state='UNAVAILABLE'")).isOne();
        raw.update("UPDATE production_task SET qty=10");
        drain();
        assertThat(count("urgent_watch WHERE active")).isZero();
    }
}
