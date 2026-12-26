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
        consume();
        assertThat(count("collab_event WHERE error_code='RETRY'")).isZero();
    }
    private void consume() {
        TenantContext.setTenant(account);
        try { context.getBean(EventPump.class).drain(); }
        finally { TenantContext.clear(); }
    }
    private void deferHead() {
        assertThat(raw.update("""
            UPDATE collab_event SET attempts=1,error_code='RETRY',next_retry_at=now()+interval '1 hour'
            WHERE processed_at IS NULL
            """)).isOne();
    }
    private void assertBlockedAndResume() {
        consume();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isEqualTo(2);
        assertThat(count("collab_event WHERE processed_at IS NULL AND attempts=0")).isOne();
        assertThat(raw.update("UPDATE collab_event SET next_retry_at=now() WHERE error_code='RETRY'")).isOne();
        drain();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isZero();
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
        checkStreamAndAccess();
        var recipients=call(get(API+"recipients?docType=purchaseOrder&intent=AUDIT"),null,200);
        assertThat(recipients.toString()).contains(me.toString()).doesNotContain("username","role","email");
        String audit=task("AUDIT"),cancelled=task("AUDIT"),notice=task("ACK"),handle=task("HANDLE");
        var version=Map.of("expectedVersion",0);
        call(post(API+"tasks/"+audit+"/complete"),version,409);
        call(post(API+"tasks/"+cancelled+"/cancel"),version,200);
        assertThat(call(post(API+"tasks/"+notice+"/read"),version,200).path("status").asText()).isEqualTo("OPEN");
        assertThat(call(post(API+"tasks/"+notice+"/read"),version,200).path("version").asInt()).isOne();
        call(post(API+"tasks/"+notice+"/complete"),Map.of(),400);
        call(post(API+"tasks/"+notice+"/complete"),Map.of("expectedVersion",1),200);
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        assertThat(count("collab_task WHERE completion_reason='AUTO_AUDIT'")).isOne();
        assertThat(call(get(API+"tasks/"+handle),null,200).toString()).contains("private","PO-220").doesNotContain("secret-price","amount","supplier");
        raw.update("UPDATE purchase_order SET frozen_status='FROZEN',version=version+1");
        raw.update("UPDATE purchase_order SET frozen_status='NORMAL',version=version+1");
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='AUDIT' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE status='CANCELLED'")).isOne();
        call(post(API+"tasks/"+handle+"/complete"),version,200);
        assertThat(call(get(API+"tasks/summary"),null,200).path("todo").asInt()).isOne();
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        var auditRight="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.audit'";
        try {
            platform.update(auditRight,false);
            raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
            drain();
        } finally { platform.update(auditRight,true); }
        var second=task("AUDIT");
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(call(get(API+"tasks/"+audit),null,200).path("status").asText()).isEqualTo("DONE");
        assertThat(call(get(API+"tasks/"+second),null,200).path("status").asText()).isEqualTo("OPEN");
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        assertThat(raw.update("""
            UPDATE collab_event SET next_retry_at=now()+interval '1 hour',attempts=1
            WHERE processed_at IS NULL AND source_type='purchase_order'
            """)).isOne();
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_event WHERE processed_at IS NULL")).isEqualTo(2);
        assertThat(raw.update("UPDATE collab_event SET next_retry_at=now() WHERE processed_at IS NULL AND attempts=1")).isOne();
        drain();
        assertThat(call(get(API+"tasks/"+second),null,200).path("status").asText()).isEqualTo("OPEN");
        assertThat(count("collab_event WHERE processed_at IS NULL")).isZero();
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        drain();
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        deferHead();
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        assertBlockedAndResume();
        assertThat(count("collab_task WHERE id='"+second+"' AND status='DONE' AND source_version=(SELECT version FROM purchase_order)")).isOne();
        raw.update("UPDATE purchase_order SET status='DRAFT',version=version+1");
        drain();
        assertThat(call(get(API+"tasks/"+second),null,200).path("status").asText()).isEqualTo("OPEN");
        raw.update("UPDATE purchase_order SET status='VOID',version=version+1");
        drain();
        assertThat(count("collab_task WHERE doc_type='purchaseOrder' AND status='OPEN'")).isZero();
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
        var readRight="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code IN ('production.task.read','purchase.in.read')";
        try {
            platform.update(readRight,false);
            call(get(API+"plan-lines?planId="+plan),null,403);
            call(put("/api/production/plans/"+plan+"/lines/"+line+"/watch"),Map.of("enabled",true,"expectedVersion",0),404);
            call(post(API+"priority"),Map.of("type","purchase-in","ids",List.of(UUID.randomUUID())),404);
        } finally { platform.update(readRight,true); }
        var snapshot=watch(line,true);
        assertThat(snapshot.path("watchState").asText()).isEqualTo("SHORT");
        assertThat(snapshot.toString()).doesNotContain("amount","supplier","unitPrice","watcher","assignee");
        var group=raw.queryForObject("""
            SELECT encode(sha256(convert_to(concat_ws(':',current_database(),?,material_id,issue_warehouse_id),'UTF8')),'hex')
            FROM prod_bom_line WHERE bom_id=(SELECT id FROM prod_bom WHERE code='B220')
            """,String.class,plan);
        var mapped=call(get(API+"plan-lines?groupId="+group),null,200);
        assertThat(mapped.toString()).doesNotContain("amount","price","assignee","watcher","supplier");
        assertThat(mapped.size()).isEqualTo(2);
        assertThat(mapped.get(0).path("planLineId").asText()).isEqualTo(line.toString());
        assertThat(mapped.get(0).path("watching").asBoolean()).isTrue();
        raw.update("UPDATE purchase_in_line SET warehouse_id=(SELECT id FROM md_warehouse WHERE code='CK-001')");
        drain();
        assertThat(count("urgent_watch WHERE watch_state='ARRIVED'")).isOne();
        task("AUDIT");
        raw.update("UPDATE purchase_order SET status='AUDITED',version=version+1");
        balance(1);
        drain();
        assertThat(count("collab_event WHERE error_code='UNASSIGNED'")).isOne();
        assertThat(count("collab_event WHERE kind<>'UNASSIGNED' AND processed_at IS NULL")).isZero();
        assertThat(count("collab_task WHERE completion_reason='AUTO_AUDIT'")).isOne();
        assertThat(count("collab_task WHERE intent='ARRIVAL'")).isZero();
        raw.update("INSERT INTO md_employee(code,name,audit_status) VALUES ('WH220','仓管甲','AUDITED')");
        raw.update("UPDATE md_warehouse SET manager='仓管甲' WHERE code='CK-001'");
        platform.update("UPDATE sys_user_account_set SET employee_code='WH220' WHERE user_id=? AND account_set_id=?::uuid",me,id);
        call(post(API+"events/replay"),Map.of(),200);
        assertThat(count("sys_operation_log WHERE module_code='COLLAB' AND action_code='REPLAY'")).isOne();
        drain();
        assertThat(call(get(API+"tasks?status=OPEN"),null,200).toString()).contains("ARRIVAL");
        var body=Map.of("type","purchase-in","ids",List.of(raw.queryForObject("SELECT id FROM purchase_in",UUID.class)));
        var priority=call(post(API+"priority"),body,200);
        assertThat(priority.get(0).path("urgentPriority").asBoolean()).isTrue();
        assertThat(priority.get(0).has("verifyWarehouse")).isTrue();
        assertThat(priority.toString()).doesNotContain("PLAN220","planId","productName","customer","amount","price");
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isPositive();
        var arrival=raw.queryForObject("SELECT id FROM collab_task WHERE intent='ARRIVAL' AND status='OPEN'",UUID.class);
        call(post(API+"tasks/"+arrival+"/complete"),Map.of("expectedVersion",0),200);
        raw.update("UPDATE purchase_in SET status='AUDITED',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isZero();
        assertThat(call(get(API+"tasks/"+arrival),null,200).path("completionReason").asText()).isEqualTo("COMPLETE");
        assertThat(call(get(API+"tasks?status=DONE"),null,200).toString()).contains(arrival.toString());
        raw.update("UPDATE purchase_in SET status='DRAFT',version=version+1");
        drain();
        assertThat(count("collab_task WHERE intent='ARRIVAL' AND status='OPEN'")).isOne();
        raw.update("DELETE FROM purchase_in_line");
        raw.update("DELETE FROM purchase_in");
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
        concurrentSubscribe();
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
        balance(10);
        drain();
        assertThat(count("collab_task WHERE intent='READY'")).isZero();
        raw.update("UPDATE production_plan SET frozen_status='NORMAL'");
        drain();
        assertThat(count("urgent_watch WHERE suspended")).isZero();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        raw.update("UPDATE production_plan SET frozen_status='FROZEN'");
        drain();
        assertThat(count("urgent_watch WHERE suspended AND watch_state='UNAVAILABLE'")).isOne();
        raw.update("UPDATE production_plan SET frozen_status='NORMAL'");
        drain();
        assertThat(count("urgent_watch WHERE epoch=2 AND watch_state='READY'")).isOne();
        balance(0);
        balance(10);
        drain();
        assertThat(count("urgent_watch WHERE epoch=3 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='CANCELLED'")).isEqualTo(2);
        raw.update("UPDATE production_plan SET frozen_status='FROZEN',version=version+1");
        raw.update("UPDATE production_plan SET frozen_status='NORMAL',version=version+1");
        drain();
        assertThat(count("urgent_watch WHERE epoch=4 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='CANCELLED'")).isEqualTo(3);
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        balance(5);
        drain();
        assertThat(count("urgent_watch WHERE active AND watch_state='SHORT'")).isOne();
        raw.update("UPDATE production_plan_line SET priority=priority+1 WHERE line_no=1");
        balance(0);
        balance(10);
        drain();
        assertThat(count("urgent_watch WHERE epoch=5 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY'")).isEqualTo(5);
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        balance(0);
        deferHead();
        balance(10);
        assertBlockedAndResume();
        assertThat(count("urgent_watch WHERE active AND epoch=6 AND watch_state='READY'")).isOne();
        assertThat(count("collab_task WHERE intent='READY' AND status='OPEN'")).isOne();
        assertThat(count("collab_task WHERE intent='READY'")).isEqualTo(6);
        raw.update("UPDATE md_warehouse SET enabled=false WHERE code='CK-001'");

        context.getBean(EventPump.class).recover();
        for(int i=0;i<100 && count("urgent_watch WHERE watch_state='UNAVAILABLE'")==0;i++) Thread.sleep(50);
        assertThat(count("urgent_watch WHERE watch_state='UNAVAILABLE'")).isOne();
        raw.update("UPDATE production_task SET qty=10");
        drain();
        assertThat(count("urgent_watch WHERE active")).isZero();
        call(put("/api/production/plans/"+plan+"/lines/"+line+"/watch"),Map.of("enabled",false,"expectedVersion",-1),404);
        task("HANDLE");
        raw.update("UPDATE tenant_runtime_state SET initialized=false");
        platform.update("UPDATE sys_account_set SET initialized=false WHERE id=?::uuid",id);
        call(post("/api/system/account-sets/current/initialize"),Map.of("clearBusinessData",true,"expectedAccountSetId",id),200);
        for(var table:List.of("collab_task","urgent_watch","collab_event")) assertThat(count(table)).isZero();
    }

    private void concurrentSubscribe() throws Exception {
        var manager=new org.springframework.jdbc.datasource.DataSourceTransactionManager(raw.getDataSource());
        try(var worker=java.util.concurrent.Executors.newSingleThreadExecutor()) {
            var subscription=new org.springframework.transaction.support.TransactionTemplate(manager).execute(tx->{
                balance(3);
                var future=worker.submit(()->watch(line,true));
                for(int i=0;i<100;i++) {
                    if(count("pg_locks WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND locktype='advisory' AND NOT granted")>0)
                        return future;
                    try { Thread.sleep(50); } catch(InterruptedException ex) { throw new AssertionError(ex); }
                }
                throw new AssertionError("subscription did not wait for concurrent stock writer");
            });
            assertThat(subscription.get().path("watchState").asText()).isEqualTo("SHORT");
        }
        watch(line,false);
        drain();
        balance(0);
    }

    private void checkStreamAndAccess() throws Exception {
        assertThat(mvc.perform(get(API+"tasks")).andReturn().getResponse().getStatus()).isEqualTo(401);
        for(var request:List.of(get(API+"tasks"),get(API+"tasks").header(HEADER,UUID.randomUUID()))) {
            var response=mvc.perform(request.session(session)).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(409);
            assertThat(response.getHeader("X-Account-Conflict")).isEqualTo("true");
        }
        call(get(API+"tasks?page=201"),null,400);
        call(get(API+"recipients?intent=INVALID"),null,400);
        call(get(API+"plan-lines?planId="+UUID.randomUUID()+"&groupId=invalid"),null,400);
        call(post(API+"priority"),Map.of("type","invalid","ids",List.of(UUID.randomUUID())),400);
        var permission="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='system.account_set.manage'";
        try {
            platform.update(permission,false);
            call(post(API+"events/replay"),Map.of(),403);
        } finally { platform.update(permission,true); }
        var first=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        assertThat(first.getRequest().isAsyncStarted()).isTrue();
        assertThat(first.getResponse().getContentAsString()).isEqualTo("event:refresh\ndata:refresh\n\n");
        var refresh=first.getResponse().getContentAsString();
        var tx=new org.springframework.transaction.support.TransactionTemplate(context.getBean(
            "tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class));
        var other=context.getBean(com.bld.erp.system.tenant.TenantDataSourceRegistry.class).readyAccounts().stream()
            .filter(a->"FIRST".equals(a.get("code"))).findFirst().orElseThrow();
        for(var route:List.of(other,account)) {
            TenantContext.setTenant(route);
            try {
                tx.executeWithoutResult(state->{
                    for(int i=0;i<2;i++) org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                        context.getBean("refreshSignals"),"notifyAfterCommit",Set.of(me));
                });
            } finally { TenantContext.clear(); }
        }
        for(int i=0;i<100 && first.getResponse().getContentAsString().equals(refresh);i++) Thread.sleep(10);
        assertThat(first.getResponse().getContentAsString()).isEqualTo(refresh.repeat(2));
        var last=first;
        for(int i=0;i<4;i++) last=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        assertThat(first.getAsyncResult(2000)).isNull();
        call(post("/api/system/account-sets/current"),Map.of("accountSetCode","FIRST"),200);
        assertThat(last.getAsyncResult(2000)).isNull();
        mvc.perform(asyncDispatch(last)).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk());
        session=loginAccount(account.get("code").toString());
        var stream=mvc.perform(get(API+"stream").session(session).header(HEADER,id)).andReturn();
        call(post("/api/system/logout"),Map.of(),200);
        assertThat(stream.getAsyncResult(2000)).isNull();
        session=loginAccount(account.get("code").toString());
        var signals=context.getBean("refreshSignals");
        TenantContext.setTenant(account);
        try {
            Runnable check=()->{};
            for(int i=0;i<64;i++)
                org.springframework.test.util.ReflectionTestUtils.invokeMethod(signals,"open",UUID.randomUUID(),"test",check);
            assertThatThrownBy(()->org.springframework.test.util.ReflectionTestUtils.invokeMethod(signals,"open",UUID.randomUUID(),"test",check))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class).hasMessageContaining("429");
        } finally {
            context.publishEvent(new TenantContext.Revoked(id,null,null));
            TenantContext.clear();
        }
    }
}
