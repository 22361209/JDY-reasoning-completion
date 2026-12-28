package com.bld.erp;

import com.bld.erp.collaboration.EventPump;
import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class MultiPlantTransferAndRelayTest extends HttpSecurityFixture {
    private static final String API="/api/inventory/in-transit/", BOARD="/api/production/relay-kanban";
    private final ObjectMapper json=new ObjectMapper();
    private Map<String,Object> account;
    private JdbcTemplate raw;
    private UUID product,source,target,me;

    @BeforeEach void plant() throws Exception {
        var code="PT"+UUID.randomUUID().toString().substring(0,8);
        account=NativeFixture.create(lifecycle,platform,owner,code);
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        me=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        platform.update("UPDATE sys_user_account_set SET employee_code='WH230' WHERE user_id=? AND account_set_id=?::uuid",me,id);
        raw.update("INSERT INTO md_employee(code,name,audit_status) VALUES('WH230','仓管甲','AUDITED')");
        raw.update("UPDATE md_warehouse SET manager='仓管甲' WHERE code='CK-001'");
        target=raw.queryForObject("INSERT INTO md_warehouse(code,name,manager,audit_status) VALUES('DST','目标','仓管甲','AUDITED') RETURNING id",UUID.class);
        source=uuid("select id from md_warehouse where code='CK-001'");
        product=uuid("select id from md_product where code='CP-001'");
        raw.update("UPDATE md_product SET is_inventory=true,is_produce=true WHERE id=?",product);
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved,unit_cost)
            VALUES(?,?,600,500,100,7) ON CONFLICT(product_id,warehouse_id) DO UPDATE SET
              qty_on_hand=600,qty_available=500,qty_reserved=100,unit_cost=7
            """,product,source);
        session=loginAccount(code);
    }

    private UUID uuid(String sql) { return raw.queryForObject(sql,UUID.class); }
    private int n(String sql,Object... args) { return raw.queryForObject(sql,Integer.class,args); }
    private int stock(UUID warehouse) {
        return n("SELECT coalesce(sum(qty_on_hand),0) FROM inv_stock_balance WHERE warehouse_id=? AND product_id=?",warehouse,product);
    }
    private JsonNode call(String path,Object body,int status) throws Exception {
        return purchasePost(path,json.writeValueAsString(body),status);
    }
    private Map<String,Object> leg(int qty) {
        return new HashMap<>(Map.of("productId",product,"sourceId",source,"targetId",target,"qty",qty));
    }
    // A ZT can only be fulfilled if it predates the two-step workflow.
    private String draft(int... amounts) {
        var dispatch=raw.queryForObject("INSERT INTO inv_transfer_dispatch(actor) VALUES(?) RETURNING id",UUID.class,me);
        for(int amount:amounts) raw.update("""
            INSERT INTO inv_transfer_dispatch_line(dispatch_id,product_id,source_id,target_id,qty)
            VALUES(?,?,?,?,?)
            """,dispatch,product,source,target,amount);
        return API+dispatch+"/dispatch";
    }
    private Map<String,Object> outbound(Object qty) {
        return Map.of("requestId",UUID.randomUUID(),"sourceId",source,"targetId",target,
            "billDate",java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")).toString(),
            "lines",List.of(Map.of("productId",product,"qty",qty)));
    }
    private Map<String,Object> command(String bill,int version) {
        return new HashMap<>(Map.of("requestId",UUID.randomUUID(),"id",bill,"expectedVersion",version,"targetId",target));
    }
    private JsonNode ship(int qty) throws Exception {
        return call(draft(qty),Map.of("requestId",UUID.randomUUID(),"expectedVersion",0),200).path("lines").get(0);
    }
    private String path(JsonNode ticket) { return API+ticket.get("lineId").asText(); }
    private Map<String,Object> receipt(JsonNode ticket,int qty) {
        return new HashMap<>(Map.of("requestId",UUID.randomUUID(),"version",1,"ticket",ticket.get("ticket").asText(),"receivedQty",qty));
    }
    private void drain() {
        TenantContext.setTenant(account);
        try { context.getBean(EventPump.class).drain(); }
        finally { TenantContext.clear(); }
    }

    @Test void nonStockDraftRejectedBeforeDispatch() throws Exception {
        raw.update("UPDATE md_product SET is_inventory=false WHERE id=?",product);
        call(API+"bills/OUT/SAVE",outbound(1),409);
        assertThat(n("SELECT count(*) FROM inv_transfer_dispatch")).isZero();
        assertThat(n("SELECT count(*) FROM inv_transfer_dispatch_line")).isZero();
        assertThat(stock(source)).isEqualTo(600);
    }

    @Test void inventoryRevokedAfterTransferDraft() throws Exception {
        var dispatch=draft(20);
        var before=raw.queryForList("SELECT * FROM inv_stock_txn ORDER BY id");
        raw.update("UPDATE md_product SET is_inventory=false WHERE id=?",product);
        call(dispatch,Map.of("requestId",UUID.randomUUID(),"expectedVersion",0),400);
        assertThat(raw.queryForList("SELECT * FROM inv_stock_txn ORDER BY id")).isEqualTo(before);
        assertThat(n("SELECT count(*) FROM inv_transfer_scan_ticket")).isZero();
        assertThat(n("SELECT count(*) FROM inv_transfer_dispatch_line WHERE state='DRAFT' AND version=0")).isOne();
        assertThat(stock(source)).isEqualTo(600);
        assertThat(stock(target)).isZero();
    }

    @Test void varianceConservationAndReplay() throws Exception {
        var ticket=ship(500);
        assertThat(stock(source)).isEqualTo(100);
        assertThat(stock(target)).isZero();
        assertThat(n("SELECT in_transit FROM inv_transfer_dispatch_line")).isEqualTo(500);
        assertThat(n("SELECT unit_cost FROM inv_transfer_dispatch_line")).isEqualTo(7);
        var input=receipt(ticket,485);
        var url=path(ticket)+"/receive";
        var result=call(url,input,200);
        assertThat(call(url,input,200)).isEqualTo(result);
        var previous=mvc.perform(get(API+"receipts/"+input.get("requestId")).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(json.readTree(previous.getContentAsByteArray())).isEqualTo(result);
        assertThat(platform.queryForObject("SELECT inventory_opening_locked FROM sys_account_set WHERE id=?::uuid",Boolean.class,id)).isTrue();
        input.put("receivedQty",484);
        call(url,input,409);
        call(url,receipt(ticket,485),409);
        var scan=Map.of("ticket",ticket.get("ticket").asText());
        assertThat(call(API+"tickets/verify",scan,409).path("message").asText())
            .contains("前次部分签收失效","最新跟车联","下方待签收单据");
        assertThat(call(API+"tickets/verify",Map.of("ticket","BLD-PT:1:"+"x".repeat(43)),409).toString())
            .doesNotContain("部分签收");
        assertThat(stock(target)).isEqualTo(485);
        assertThat(n("SELECT variance_pending FROM inv_transfer_variance_case")).isEqualTo(15);
        drain();
        assertThat(n("""
            SELECT count(*) FROM collab_task WHERE task_type='TODO' AND intent='HANDLE' AND assignee_user_id=?
            AND (summary_params->>'difference')::numeric=-15 AND (summary_params->>'shortage')::numeric=15
            """,me)).isOne();
        var todo=uuid("SELECT id FROM collab_task WHERE summary_code='TRANSFER_SHORT'");
        var complete=call("/api/collaboration/tasks/"+todo+"/complete",Map.of("expectedVersion",0),200);
        assertThat(complete.at("/summaryParams/difference").asInt()).isEqualTo(-15);
        assertThat(complete.at("/summaryParams/lineId").asText()).isEqualTo(ticket.get("lineId").asText());
        assertThat(n("SELECT variance_pending FROM inv_transfer_variance_case")).isEqualTo(15);
        assertThat(stock(target)).isEqualTo(485);
        var resolution=API+"variances/"+result.get("caseId").asText()+"/resolve";
        call(resolution,Map.of("requestId",UUID.randomUUID(),"version",0,"kind","LOSS","qty",15),400);
        int i=0;
        for(var kind:List.of("RETURN","SUPPLEMENT","LOSS")) {
            var action=Map.of("requestId",UUID.randomUUID(),"version",i++,"kind",kind,"qty",5,"reason","已核实");
            assertThat(call(resolution,action,200).get("closed").asBoolean()).isEqualTo(i==3);
            call(resolution,action,200);
            assertThat(stock(target)+stock(source)+n("SELECT variance_pending+lost FROM inv_transfer_variance_case")).isEqualTo(600);
        }
        assertThat(call(API+"tickets/verify",scan,409).toString()).doesNotContain("部分签收");
        call(resolution,Map.of("requestId",UUID.randomUUID(),"version",3,"kind","RETURN","qty",1),409);
        assertThat(n("SELECT count(*) FROM inv_stock_txn WHERE source_bill_type='IN_TRANSIT_TRANSFER' AND unit_cost=7")).isEqualTo(4);
        assertThat(n("SELECT unit_cost FROM inv_stock_balance WHERE product_id=? AND warehouse_id=?",product,target)).isEqualTo(7);
        assertThat(stock(target)).isEqualTo(490);
        assertThat(stock(source)).isEqualTo(105);
        assertThat(n("SELECT count(*) FROM inv_transfer_variance_action")).isEqualTo(3);

        var missing=ship(5);
        var zero=receipt(missing,0);
        call(path(missing)+"/receive",zero,400);
        zero.put("confirmShortage",true);
        var confirmed=call(path(missing)+"/receive",zero,200);
        assertThat(confirmed.path("billNo").asText()).startsWith("DBRK");
        assertThat(n("SELECT sum(in_transit) FROM inv_transfer_dispatch_line")).isZero();
        assertThat(n("SELECT sum(variance_pending) FROM inv_transfer_variance_case")).isEqualTo(5);
        call(API+"variances/"+confirmed.path("caseId").asText()+"/resolve",
            Map.of("requestId",UUID.randomUUID(),"version",0,"kind","LOSS","qty",5,"reason","全损"),200);
        assertThat(n("SELECT sum(remaining_amount) FROM inv_transfer_dispatch_line")).isZero();
        assertThat(n("SELECT sum(loss_amount) FROM inv_transfer_variance_action")).isEqualTo(70);
        assertThat(stock(target)).isEqualTo(490);
    }

    private UUID keeperPermission;
    private void useWarehouseGrant() {
        keeperPermission=UUID.randomUUID();
        platform.update("""
            INSERT INTO sys_permission(id,role_id,permission_code,enabled)
            SELECT ?,id,'inventory.transfer.receive',true FROM sys_role WHERE code='WAREHOUSE'
            ON CONFLICT DO NOTHING
            """,keeperPermission);
        // Keep the platform ADMIN grant, only the selected account grant may authorize proxy receipt.
        platform.update("""
            UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code='WAREHOUSE'),role_code='WAREHOUSE'
            WHERE user_id=? AND account_set_id=?::uuid
            """,me,id);
    }

    @AfterEach void restoreKeeperPermission() {
        if(keeperPermission!=null) platform.update("DELETE FROM sys_permission WHERE id=?",keeperPermission);
    }

    private JsonNode pending(int statusCode) throws Exception {
        var response=mvc.perform(get(API+"pending").session(session).header(HEADER,id))
            .andExpect(status().is(statusCode)).andReturn().getResponse();
        return json.readTree(response.getContentAsByteArray());
    }

    private UUID secondTarget() {
        return uuid("INSERT INTO md_warehouse(code,name,manager,audit_status) VALUES('DST2','中转乙','仓管乙','AUDITED') RETURNING id");
    }

    @Test void administratorReceivesAcrossWarehousesWithoutEmployee() throws Exception {
        platform.update("UPDATE sys_user_account_set SET employee_code=NULL WHERE user_id=? AND account_set_id=?::uuid",me,id);
        var first=ship(12);
        target=secondTarget();
        var other=ship(19);
        var rows=pending(200);
        assertThat(rows.size()).isEqualTo(2);
        assertThat(rows.get(0).get("lineId")).isEqualTo(first.get("lineId"));
        assertThat(rows.get(1).get("lineId")).isEqualTo(other.get("lineId"));
        mvc.perform(get(API+"pending").param("billNo",rows.get(1).path("billNo").asText()).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
            .andExpect(jsonPath("$[0].lineId").value(other.get("lineId").asText()));
        call(API+"tickets/verify",Map.of("ticket",other.get("ticket").asText()),200);
        var input=receipt(other,19);
        var url=path(other)+"/receive";
        var result=call(url,input,200);
        assertThat(call(url,input,200)).isEqualTo(result);
        mvc.perform(get(API+"receipts/"+input.get("requestId")).session(session).header(HEADER,id)).andExpect(status().isOk());
        assertThat(pending(200).size()).isOne();
        assertThat(stock(target)).isEqualTo(19);
        assertThat(n("SELECT count(*) FROM inv_transfer_journal WHERE request_id=? AND actor=? AND action='RECEIVE'",
            input.get("requestId"),me)).isOne();
        assertThat(n("""
            SELECT count(*) FROM sys_operation_log WHERE action_code='TRANSFER_RECEIVE' AND success
              AND target_id=?::uuid AND operated_by=? AND actor_username=? AND btrim(actor_display_name)<>''
              AND after_state->>'requestId'=?
            """,other.get("lineId").asText(),me,owner,input.get("requestId").toString())).isOne();
        useWarehouseGrant();
        call(url,input,403);
        mvc.perform(get(API+"receipts/"+input.get("requestId")).session(session).header(HEADER,id)).andExpect(status().isForbidden());
    }

    @Test void ordinaryReceiverNeedsAuditedKeeperAndCorrectWarehouse() throws Exception {
        var own=ship(5);
        UUID ownTarget=target;
        target=secondTarget();
        var other=ship(7);
        var partial=ship(3);
        call(path(partial)+"/receive",receipt(partial,1),200);
        var retired=Map.of("ticket",partial.get("ticket").asText());
        assertThat(call(API+"tickets/verify",retired,409).toString()).contains("前次部分签收失效");
        useWarehouseGrant();
        assertThat(call(API+"tickets/verify",retired,409).toString()).doesNotContain("部分签收");
        var rows=pending(200);
        assertThat(rows.size()).isOne();
        assertThat(rows.get(0).get("lineId")).isEqualTo(own.get("lineId"));
        var bill=raw.queryForObject("""
            SELECT h.bill_no FROM inv_transfer_dispatch h JOIN inv_transfer_dispatch_line l ON l.dispatch_id=h.id
            WHERE l.id=?::uuid
            """,String.class,other.get("lineId").asText());
        mvc.perform(get(API+"pending").param("billNo",bill).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        call(API+"tickets/verify",Map.of("ticket",other.get("ticket").asText()),403);
        call(path(other)+"/receive",receipt(other,7),403);
        assertThat(stock(target)).isOne();
        raw.update("UPDATE md_warehouse SET manager='仓管乙' WHERE manager='仓管甲'");
        var missing=pending(403);
        assertThat(missing.path("code").asText()).isEqualTo("TRANSFER_KEEPER_REQUIRED");
        assertThat(missing.path("message").asText()).contains("尚未绑定中转仓仓管员","请联系管理员");
        call(path(own)+"/receive",receipt(own,5),403);
        raw.update("UPDATE md_warehouse SET manager='仓管甲' WHERE id=?",ownTarget);
        raw.update("UPDATE md_employee SET enabled=false WHERE code='WH230'");
        assertThat(pending(403).path("code").asText()).isEqualTo("TRANSFER_KEEPER_REQUIRED");
        raw.update("UPDATE md_employee SET enabled=true WHERE code='WH230'");
        call(path(own)+"/receive",receipt(own,5),200);
        assertThat(stock(ownTarget)).isEqualTo(5);
        assertThat(pending(200).size()).isZero();
        platform.update("UPDATE sys_user_account_set SET employee_code=NULL WHERE user_id=? AND account_set_id=?::uuid",me,id);
        assertThat(pending(403).path("code").asText()).isEqualTo("TRANSFER_KEEPER_REQUIRED");
        call(path(other)+"/receive",receipt(other,7),403);
    }

    @Test void permissionsScopeAndTicketBinding() throws Exception {
        var ticket=ship(1);
        var body=receipt(ticket,1);
        var url=path(ticket)+"/receive";
        for(String get:List.of(API+"pending",BOARD))
            mvc.perform(get(get).session(session)).andExpect(status().isConflict());
        mvc.perform(post(url).session(session).contentType("application/json").content(json.writeValueAsBytes(body)))
            .andExpect(status().isConflict());
        var verify=API+"tickets/verify";
        var scan=Map.of("ticket",body.get("ticket"));
        call(verify,scan,200);
        call(verify,Map.of("ticket","BLD-PT:1:"+"x".repeat(43)),409);
        body.put("version",0);
        call(url,body,409);
        body.put("version",1);
        raw.update("UPDATE inv_transfer_scan_ticket SET account_id=gen_random_uuid()");
        call(url,body,409);
        raw.update("UPDATE inv_transfer_scan_ticket SET account_id=?::uuid,expires_at=now()-interval '1 second'",id);
        call(url,body,409);
        raw.update("UPDATE inv_transfer_scan_ticket SET expires_at=now()+interval '1 hour'");
        useWarehouseGrant();
        raw.update("INSERT INTO md_employee(code,name,audit_status) VALUES('AMB','仓管甲','AUDITED')");
        call(url,body,403);
        raw.update("UPDATE md_employee SET enabled=false WHERE code='AMB'");
        raw.update("UPDATE md_warehouse SET manager='其他' WHERE code='DST'");
        call(url,body,403);
        platform.update("UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code='FINANCE') WHERE user_id=? AND account_set_id=?::uuid",me,id);
        call(verify,scan,403);
        call(path(ticket)+"/reissue",Map.of("requestId",UUID.randomUUID(),"expectedVersion",1),403);
        call(url,body,403);
        mvc.perform(get(BOARD).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        assertThat(stock(target)).isZero();
        var firstAccount=id;
        plant();
        var other=ship(1);
        assertThat(uuid("SELECT id FROM inv_transfer_dispatch_line").toString()).isNotEqualTo(ticket.path("lineId").asText());
        assertThat(raw.queryForObject("SELECT bill_no FROM inv_transfer_dispatch",String.class)).isEqualTo("ZT-1");
        call(verify,scan,409);
        call(path(other)+"/receive",body,409);
        mvc.perform(get(API+"pending").session(session).header(HEADER,firstAccount)).andExpect(status().isConflict());
        assertThat(stock(target)).isZero();
    }

    private int attempt(String path,Object input,CyclicBarrier gate) throws Exception {
        gate.await(10,TimeUnit.SECONDS);
        return mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(input))).andReturn().getResponse().getStatus();
    }

    private List<Integer> race(String left,Object a,String right,Object b) throws Exception {
        var gate=new CyclicBarrier(2);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(()->attempt(left,a,gate));
            var second=pool.submit(()->attempt(right,b,gate));
            return List.of(first.get(30,TimeUnit.SECONDS),second.get(30,TimeUnit.SECONDS));
        }
    }

    @Test void concurrentReplayAndResolution() throws Exception {
        var dispatch=draft(20);
        var send=Map.of("requestId",UUID.randomUUID(),"expectedVersion",0);
        var shipped=call(dispatch,send,200);
        assertThat(call(dispatch,send,200)).isEqualTo(shipped);
        var ticket=shipped.path("lines").get(0);
        var url=path(ticket)+"/receive";
        var input=receipt(ticket,15);
        assertThat(race(url,input,url,input)).containsExactly(200,200);
        var changed=new HashMap<>(input);
        changed.put("receivedQty",14);
        assertThat(race(url,input,url,changed)).containsExactly(200,409);
        changed.put("receivedQty",15);
        changed.put("ticket","BLD-PT:1:"+"a".repeat(43));
        call(url,changed,409);
        assertThat(n("SELECT count(*) FROM inv_transfer_journal WHERE payload::text LIKE '%BLD-PT%' OR result::text LIKE '%BLD-PT%'")).isZero();
        var resolve=API+"variances/"+uuid("SELECT id FROM inv_transfer_variance_case")+"/resolve";
        var a=Map.of("requestId",UUID.randomUUID(),"version",0,"kind","RETURN","qty",5);
        var b=Map.of("requestId",UUID.randomUUID(),"version",0,"kind","SUPPLEMENT","qty",5);
        assertThat(race(resolve,a,resolve,b)).containsExactlyInAnyOrder(200,409);
        assertThat(n("SELECT count(*) FROM inv_transfer_variance_action")).isOne();
        assertThat(stock(source)+stock(target)).isEqualTo(600);
    }

    @Test void literalGuardsBeforeJournal() throws Exception {
        var ticket=ship(5);
        for(var bad:List.of("1e200000","1e10","1".repeat(65))) {
            var line=leg(2);
            line.put("qty",bad);
            var body=Map.of("requestId",UUID.randomUUID(),"expectedVersion",0,"directLines",List.of(line));
            call(API+"bills/OUT/SAVE",outbound(bad),400);
            call("/api/production/product-ins/C230/audit",body,400);
            if(bad.contains("e")) purchasePost("/api/production/product-ins/C230/audit",
                json.writeValueAsString(body).replace("\""+bad+"\"",bad),400);
            var input=receipt(ticket,2);
            input.put("receivedQty",bad);
            call(path(ticket)+"/receive",input,400);
            call(API+"variances/"+UUID.randomUUID()+"/resolve",Map.of("requestId",UUID.randomUUID(),"version",0,"kind","RETURN","qty",bad),400);
        }
        assertThat(n("SELECT count(*) FROM inv_transfer_journal")).isOne();
    }

    @Test void fractionalRelayAndInvalidData() throws Exception {
        var task=task(1);
        raw.update("UPDATE production_task SET completed_qty=0.5 WHERE id=?",task);
        var ticket=ship(9);
        assertThat(board().path("projectedSets").textValue()).isEqualTo("10");
        call(path(ticket)+"/receive",receipt(ticket,9),200);
        var result=board();
        assertThat(result.path("readySets").textValue()).isEqualTo(result.path("targetSets").textValue()).isEqualTo("10");
        assertThat(result.at("/rows/0/gapQty").isTextual()).isTrue();
        assertThat(n("SELECT count(*) FROM collab_event WHERE kind='RELAY_READY'")).isOne();
        raw.update("UPDATE inv_stock_balance SET qty_available='NaN' WHERE warehouse_id=?",target);
        mvc.perform(get(BOARD).session(session).header(HEADER,id)).andExpect(status().isConflict());
        raw.update("UPDATE inv_stock_balance SET qty_available=9 WHERE warehouse_id=?",target);
        raw.update("UPDATE production_task_material_snapshot SET issued_qty=0 WHERE task_id=?",task);
        mvc.perform(get(BOARD).session(session).header(HEADER,id)).andExpect(status().isConflict());
    }

    @Test void competingReceiptsAndReturn() throws Exception {
        for(boolean cancel:List.of(false,true)) {
            var ticket=ship(20);
            var gate=new CyclicBarrier(2);
            var url=path(ticket);
            try(var pool=Executors.newFixedThreadPool(2)) {
                var a=pool.submit(()->attempt(url+"/receive",receipt(ticket,20),gate));
                var b=pool.submit(()->attempt(url+(cancel?"/cancel":"/receive"),cancel?
                    Map.of("requestId",UUID.randomUUID(),"version",1,"returned",true):receipt(ticket,20),gate));
                assertThat(List.of(a.get(30,TimeUnit.SECONDS),b.get(30,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
            }
            assertThat(stock(source)+stock(target)).isEqualTo(600);
        }
        var ticket=ship(1);
        call(path(ticket)+"/cancel",Map.of("requestId",UUID.randomUUID(),"version",1,"returned",false),400);
        call(path(ticket)+"/cancel",Map.of("requestId",UUID.randomUUID(),"version",1,"returned",true),200);
        call(path(ticket)+"/receive",receipt(ticket,1),409);
    }

    @Test void reservationsAndSplitLines() throws Exception {
        var abandoned=draft(30);
        call(abandoned.replace("/dispatch","/void"),Map.of("requestId",UUID.randomUUID(),"expectedVersion",0),200);
        assertThat(stock(source)).isEqualTo(600);
        call(draft(300,201),Map.of("requestId",UUID.randomUUID(),"expectedVersion",0),409);
        assertThat(stock(source)).isEqualTo(600);
        var gate=new CyclicBarrier(2);
        String dispatch=draft(500);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var send=pool.submit(()->attempt(dispatch,Map.of("requestId",UUID.randomUUID(),"expectedVersion",0),gate));
            var reserve=pool.submit(()->{
                gate.await(10,TimeUnit.SECONDS);
                return raw.update("""
                    UPDATE inv_stock_balance SET qty_reserved=qty_reserved+1,qty_available=qty_available-1,version=version+1
                    WHERE product_id=? AND warehouse_id=? AND qty_available>=1
                    """,product,source);
            });
            assertThat(send.get(30,TimeUnit.SECONDS)).isEqualTo(reserve.get()==1?409:200);
        }
        assertThat(n("SELECT qty_reserved+qty_available-qty_on_hand FROM inv_stock_balance WHERE product_id=? AND warehouse_id=?",product,source)).isZero();
    }

    private UUID task(int issued) {
        raw.update("INSERT INTO md_production_department(code,name,manager,audit_status) VALUES('W230','焊接','仓管甲','AUDITED')");
        raw.update("INSERT INTO prod_bom(code,product_id) VALUES('BLD230',?)",product);
        var task=raw.queryForObject("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_code_snapshot,product_name_snapshot,department_code)
            SELECT 'T230',id,?,?,10,'AUDITED','CP-001','母件','W230' FROM prod_bom WHERE code='BLD230' RETURNING id
            """,UUID.class,product,source);
        raw.update("""
            INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,
                product_code_snapshot,product_name_snapshot,issue_warehouse_id,issue_warehouse_name_snapshot)
            VALUES(?,1,?,1,10,?,'CP-001','子件',?,'目标')
            """,task,product,issued,target);
        return task;
    }

    private JsonNode board() throws Exception { return station().get("board"); }

    private JsonNode station() throws Exception {
        var res=mvc.perform(get(BOARD).session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse();
        return json.readTree(res.getContentAsByteArray()).get(0);
    }

    @Test void relayCrossingOnlyAfterCommit() throws Exception {
        var task=task(0);
        call(BOARD+"/threshold",Map.of("taskId",task,"warehouseId",target,"expectedVersion",0,"threshold",11),400);
        raw.update("UPDATE production_task_material_snapshot SET required_qty=6 WHERE task_id=?",task);
        raw.update("""
            INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,
                product_code_snapshot,product_name_snapshot,issue_warehouse_id,issue_warehouse_name_snapshot)
            VALUES(?,2,?,0.4,4,0,'CP-001','子件',?,'目标')
            """,task,product,target);
        var one=ship(4);
        assertThat(board().at("/rows/0/light").asText()).isEqualTo("SHORT");
        var two=ship(6);
        assertThat(board().at("/rows/0/light").asText()).isEqualTo("IN_TRANSIT");
        call(path(one)+"/receive",receipt(one,4),200);
        assertThat(board().path("readySets").asInt()).isEqualTo(4);
        assertThat(board().path("rows").size()).isOne();
        call(path(two)+"/receive",receipt(two,7),409);
        assertThat(n("SELECT count(*) FROM production_relay_alert_edge")).isZero();
        call(path(two)+"/receive",receipt(two,6),200);
        assertThat(board().at("/rows/0/light").asText()).isEqualTo("READY");
        assertThat(n("SELECT count(*) FROM production_relay_alert_edge WHERE task_id=?",task)).isOne();
        drain();
        raw.update("UPDATE collab_event SET processed_at=NULL,next_retry_at=now() WHERE kind='RELAY_READY'");
        drain();
        assertThat(n("SELECT count(*) FROM collab_task WHERE summary_code='RELAY_READY' AND assignee_user_id=?",me)).isOne();
        call(BOARD+"/threshold",Map.of("taskId",task,"warehouseId",target,"expectedVersion",0,"threshold",1),200);
        var swap=source;
        source=target;
        target=swap;
        ship(10);
        source=swap;
        target=uuid("SELECT id FROM md_warehouse WHERE code='DST'");
        var first=ship(1);
        call(path(first)+"/receive",receipt(first,1),200);
        assertThat(n("SELECT count(*) FROM production_relay_alert_edge WHERE threshold=1")).isOne();
    }

    @Test void encryptedTicketLifecycle() throws Exception {
        String dispatch=draft(2);
        var command=Map.of("requestId",UUID.randomUUID(),"expectedVersion",0);
        var result=call(dispatch,command,200);
        var ticket=result.at("/lines/0");
        var token=ticket.get("ticket").asText();
        var scan=Map.of("ticket",token);
        String verify=API+"tickets/verify";
        var encrypted=raw.queryForObject("SELECT ticket_token_enc FROM inv_transfer_scan_ticket",String.class);
        assertThat(encrypted).hasSize(108).doesNotContain(token);
        assertThat(n("""
            SELECT count(*) FROM information_schema.columns WHERE table_name='inv_transfer_scan_ticket'
            AND column_name='ticket_token'
            """)).isZero();
        assertThat(n("SELECT count(*) FROM inv_transfer_scan_ticket k WHERE to_jsonb(k)::text LIKE '%BLD-PT%'")).isZero();
        assertThat(call(dispatch,command,200)).isEqualTo(result);
        for(var path:List.of("pending",result.path("dispatchId").asText()+"/manifest")) {
            var response=mvc.perform(get(API+path).session(session).header(HEADER,id))
                .andExpect(status().isOk()).andReturn().getResponse();
            var row=json.readTree(response.getContentAsByteArray()).get(0);
            assertThat(row.get("ticket").asText()).isEqualTo(token);
            assertThat(row.toString()).doesNotContain("encrypted","ticket_hash",encrypted);
        }
        var input=receipt(ticket,2);
        String receive=path(ticket)+"/receive";
        input.put("ticket","BLD-PT:1:"+"x".repeat(43));
        call(receive,input,409);
        // A substituted lookup hash alone must never authenticate a forged scan.
        var originalHash=raw.queryForObject("SELECT ticket_hash FROM inv_transfer_scan_ticket",String.class);
        var forgedHash=HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
            .digest(input.get("ticket").toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        raw.update("UPDATE inv_transfer_scan_ticket SET ticket_hash=?",forgedHash);
        call(verify,Map.of("ticket",input.get("ticket")),409);
        call(receive,input,409);
        raw.update("UPDATE inv_transfer_scan_ticket SET ticket_hash=?",originalHash);
        input.put("ticket",token);
        var bytes=Base64.getDecoder().decode(encrypted);
        bytes[bytes.length-1]^=1;
        raw.update("UPDATE inv_transfer_scan_ticket SET ticket_token_enc=?",Base64.getEncoder().encodeToString(bytes));
        call(verify,scan,409);
        call(receive,input,409);
        raw.update("UPDATE inv_transfer_scan_ticket SET ticket_token_enc=?",encrypted);
        assertThat(stock(target)).isZero();
        call(receive,input,200);
        call(verify,scan,409);
        call(dispatch,command,409);
        assertThat(n("SELECT count(*) FROM inv_transfer_scan_ticket WHERE ticket_token_enc IS NULL AND consumed_at IS NOT NULL")).isOne();
        var other=ship(1);
        call(path(other)+"/cancel",Map.of("requestId",UUID.randomUUID(),"version",1,"returned",true),200);
        assertThat(n("SELECT count(*) FROM inv_transfer_scan_ticket WHERE ticket_token_enc IS NULL AND consumed_at IS NOT NULL")).isEqualTo(2);
        assertThat(n("SELECT count(*) FROM inv_transfer_journal WHERE (payload::text||result::text) LIKE '%BLD-PT%'")).isZero();
    }

    @Test void expiredTicketReissue() throws Exception {
        var old=ship(3);
        for(String endpoint:List.of("dispatches?billNo=ZT-1","options?keyword=CP-001")) {
            var response=mvc.perform(get(API+endpoint).session(session).header(HEADER,id))
                .andExpect(status().isOk()).andReturn().getResponse();
            var data=json.readTree(response.getContentAsByteArray());
            if(endpoint.startsWith("dispatches")) {
                assertThat(data.get(0).get("lineId")).isEqualTo(old.get("lineId"));
                assertThat(data.get(0).has("ticket")).isFalse();
            } else {
                assertThat(data.at("/products/0/id").asText()).isEqualTo(product.toString());
                assertThat(data.get("warehouses").size()).isGreaterThanOrEqualTo(2);
            }
        }
        var url=path(old)+"/reissue";
        var reissue=Map.of("requestId",UUID.randomUUID(),"expectedVersion",1);
        call(url,reissue,409);
        raw.update("UPDATE inv_transfer_scan_ticket SET expires_at=now()-interval '1 hour'");
        var res=mvc.perform(get(API+"pending").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        var pending=json.readTree(res.getContentAsByteArray()).get(0);
        assertThat(n("SELECT count(*) FROM inv_transfer_scan_ticket WHERE ticket_token_enc IS NOT NULL")).isZero();
        assertThat(pending.get("expired").asBoolean()).isTrue();
        assertThat(pending.get("ticket").isNull()).isTrue();
        assertThat(pending.get("lineId")).isEqualTo(old.get("lineId"));
        var scan=Map.of("ticket",old.get("ticket").asText());
        call(API+"tickets/verify",scan,409);
        call(url,Map.of("requestId",UUID.randomUUID(),"expectedVersion",0),409);
        raw.update("UPDATE inv_transfer_scan_ticket SET account_id=gen_random_uuid()");
        call(url,reissue,409);
        raw.update("UPDATE inv_transfer_scan_ticket SET account_id=?::uuid",id);
        var fresh=call(path(old)+"/reissue-ticket",reissue,200);
        assertThat(call(url,reissue,200)).isEqualTo(fresh);
        assertThat(fresh.get("version").asInt()).isEqualTo(2);
        assertThat(fresh.get("ticket")).isNotEqualTo(old.get("ticket"));
        assertThat(n("""
            SELECT count(*) FROM sys_operation_log WHERE action_code='REISSUE_TRANSFER_TICKET'
            AND target_id=?::uuid AND account_set_id=?::uuid AND success AND after_state->>'version'='2'
            AND after_state::text NOT LIKE '%BLD-PT%'
            """,old.get("lineId").asText(),id)).isOne();
        call(API+"tickets/verify",scan,409);
        var input=receipt(old,3);
        input.put("version",2);
        call(path(old)+"/receive",input,409);
        input.put("ticket",fresh.get("ticket").asText());
        call(API+"tickets/verify",Map.of("ticket",input.get("ticket")),200);
        call(path(old)+"/receive",input,200);
        call(url,Map.of("requestId",UUID.randomUUID(),"expectedVersion",3),409);
        assertThat(stock(target)).isEqualTo(3);
    }

    @Test void resetDiscardsDraftAndReceipt() throws Exception {
        var input=outbound(10);
        var old=call(API+"bills/OUT/SAVE",input,200).get("id").asText();
        var reset="/api/system/account-sets/current/initialize";
        var clear=Map.of("clearBusinessData",true,"expectedAccountSetId",id);
        call(reset,clear,200);
        assertThat(n("SELECT count(*) FROM inv_transfer_dispatch_line")).isZero();
        assertThat(n("SELECT count(*) FROM inv_transfer_journal")).isZero();
        raw.update("INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available) VALUES(?,?,20,20)",product,source);
        call(API+"bills/OUT/AUDIT",command(old,0),409);
        assertThat(stock(source)).isEqualTo(20);
        assertThat(call(API+"bills/OUT/SAVE",input,200).get("id").asText()).isNotEqualTo(old);
        var ticket=ship(1);
        call(reset,clear,409);
        assertThat(n("SELECT count(*) FROM inv_transfer_scan_ticket")).isOne();
        call(path(ticket)+"/receive",receipt(ticket,1),200);
    }

    @Test void lossAffectsGapAndLight() throws Exception {
        var task=task(10);
        issue(task);
        raw.update("""
            INSERT INTO production_material_scrap(bill_no,bill_date,source_issue_id,workshop_id,workshop_code_snapshot,workshop_name_snapshot,status)
            SELECT 'LOSS',current_date,i.id,d.id,d.code,d.name,'AUDITED' FROM production_material_issue i,md_production_department d
            WHERE i.bill_no='I230' AND d.code='W230'
            """);
        raw.update("""
            INSERT INTO production_material_scrap_line(scrap_id,line_no,source_issue_line_id,product_id,product_code_snapshot,
                product_name_snapshot,product_unit_snapshot,source_warehouse_id,source_warehouse_code_snapshot,
                issue_qty_snapshot,available_scrap_qty_snapshot,scrap_qty,scrap_reason)
            SELECT h.id,1,l.id,l.product_id,'CP-001','子件',l.product_unit_snapshot,l.warehouse_id,'DST',10,10,1,'损失'
            FROM production_material_scrap h JOIN production_material_issue_line l ON l.issue_id=h.source_issue_id
            """);
        var board=board();
        assertThat(board.get("readySets").asInt()).isEqualTo(9);
        assertThat(board.at("/rows/0/gapQty").asInt()).isOne();
        assertThat(board.at("/rows/0/projectedGapQty").asInt()).isOne();
        assertThat(board.at("/rows/0/light").asText()).isEqualTo("SHORT");
        assertThat(board.at("/bottlenecks/0").asText()).isEqualTo("CP-001");
        var ticket=ship(1);
        assertThat(board().at("/rows/0/light").asText()).isEqualTo("IN_TRANSIT");
        call(path(ticket)+"/receive",receipt(ticket,1),200);
        assertThat(board().at("/rows/0/light").asText()).isEqualTo("READY");
        assertThat(board().get("readySets").asInt()).isEqualTo(10);
    }

    @Test void sourceSurvivesLastReceipt() throws Exception {
        task(0);
        var staged="/rows/0/component/sourceWarehouseQty";
        assertThat(board().at(staged).isNull()).isTrue();
        for(int i=0;i<2;i++) {
            var ticket=ship(200);
            call(path(ticket)+"/receive",receipt(ticket,200),200);
        }
        assertThat(board().at(staged).asInt()).isEqualTo(100);
        var last=ship(100);
        call(path(last)+"/receive",receipt(last,100),200);
        assertThat(board().at(staged).isTextual()).isTrue();
        assertThat(board().at(staged).asInt()).isZero();
    }

    @Test void thresholdCompareAndSet() throws Exception {
        var task=task(0);
        raw.update("UPDATE production_task SET version=8 WHERE id=?",task);
        var url=BOARD+"/threshold";
        for(int version:List.of(0,1)) {
            var gate=new CyclicBarrier(2);
            var a=Map.of("taskId",task,"warehouseId",target,"expectedVersion",version,"threshold",version+1);
            var b=Map.of("taskId",task,"warehouseId",target,"expectedVersion",version,"threshold",version+5);
            try(var pool=Executors.newFixedThreadPool(2)) {
                var left=pool.submit(()->attempt(url,a,gate));
                var right=pool.submit(()->attempt(url,b,gate));
                int first=left.get(30,TimeUnit.SECONDS);
                assertThat(List.of(first,right.get(30,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
                var current=station();
                assertThat(current.get("revision").asInt()).isEqualTo(8);
                assertThat(current.get("version").asInt()).isEqualTo(version+1);
                assertThat(current.get("threshold").asInt()).isEqualTo(first==200?version+1:version+5);
            }
        }
    }

    private void issue(UUID task) {
        var issue=raw.queryForObject("INSERT INTO production_material_issue(bill_no,task_id,status) VALUES('I230',?,'AUDITED') RETURNING id",UUID.class,task);
        raw.update("""
            INSERT INTO production_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty,product_unit_snapshot)
            SELECT ?,1,product_id,issue_warehouse_id,issued_qty,product_unit_snapshot FROM production_task_material_snapshot WHERE task_id=?
            """,issue,task);
    }

    @Test void directRollbackAndDownstream() throws Exception {
        var task=task(10);
        issue(task);
        var head=raw.queryForObject("INSERT INTO production_completion(bill_no,task_id,qty) VALUES('C230',?,10) RETURNING id",UUID.class,task);
        var line=raw.queryForObject("""
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,product_code_snapshot,product_name_snapshot)
            VALUES(?,1,?,?,10,'CP-001','母件') RETURNING id
            """,UUID.class,head,product,source);
        String api="/api/production/product-ins/C230/";
        var leg=leg(6);
        leg.put("completionLineId",line);
        call(api+"audit",Map.of("requestId",UUID.randomUUID(),"expectedVersion",0,"directLines",List.of(leg,leg)),400);
        assertThat(n("SELECT count(*) FROM inv_transfer_dispatch")).isZero();
        assertThat(n("SELECT count(*) FROM inv_stock_txn WHERE source_bill_id=?",head)).isZero();
        assertThat(n("SELECT completed_qty FROM production_task WHERE id=?",task)).isZero();
        assertThat(n("SELECT count(*) FROM collab_event WHERE kind IN ('RELAY_READY','TRANSFER_SHORT')")).isZero();
        leg.put("qty",5);
        var body=Map.of("requestId",UUID.randomUUID(),"expectedVersion",0,"directLines",List.of(leg,leg));
        var incoming=ship(1);
        var receive=path(incoming)+"/receive";
        assertThat(race(api+"audit",body,receive,receipt(incoming,1))).containsExactly(200,200);
        call(api+"audit",body,200);
        assertThat(n("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()")).isZero();
        assertThat(n("SELECT sum(in_transit) FROM inv_transfer_dispatch_line")).isEqualTo(10);
        assertThat(stock(target)).isOne();
        assertThat(stock(source)).isEqualTo(599);
        call("/api/document-lifecycle/productIn/actions/batch/reverse",Map.of("reason","纠错",
            "targets",List.of(Map.of("billNo","C230","expectedVersion",1))),409);
        for(String op:List.of("reverse","red-reverse"))
            call(api+op,Map.of("expectedVersion",1,"reason","纠错","requestId",UUID.randomUUID()),409);
        raw.update("INSERT INTO production_completion(bill_no,task_id,qty,red_source_bill_id) VALUES('RED230',?,-10,?)",task,head);
        call("/api/production/product-ins/RED230/audit",Map.of("requestId",UUID.randomUUID(),"expectedVersion",0,"directLines",List.of(leg)),400);
    }

    @Test void purchaseAndTransferFenceBeforeSharedStock() throws Exception {
        raw.update("UPDATE md_product SET is_purchase=true WHERE id=?",product);
        raw.update("UPDATE sys_business_params SET allow_direct_purchase_in=true WHERE id=1");
        var in=call("/api/purchase-ins/draft",Map.of("supplierCode","GYS-001","billDate","2026-12-23",
            "currency","CNY","exchangeRate",1,"lines",List.of(Map.of("productCode","CP-001","warehouseCode","CK-001",
                "qty",4,"unitPrice",7,"taxRate",13))),201);
        var move=call(API+"bills/OUT/SAVE",outbound(1),200);
        var gate=new CyclicBarrier(2);
        var command=Map.of("id",uuid("SELECT id FROM purchase_in"),"expectedVersion",0);
        try(var workers=Executors.newFixedThreadPool(2);var blocker=raw.getDataSource().getConnection();
            var sql=blocker.createStatement()) {
            blocker.setAutoCommit(false);
            sql.execute("SELECT singleton_key FROM tenant_runtime_state FOR UPDATE");
            var first=workers.submit(()->attempt("/api/purchase-ins/"+in.get("billNo").asText()+"/audit",command,gate));
            var second=workers.submit(()->attempt(API+"bills/OUT/AUDIT",command(move.get("id").asText(),0),gate));
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
            Set<Integer> pids=new HashSet<>();
            do {
                pids.clear();
                try(var rows=sql.executeQuery("""
                    WITH fitment AS (
                      SELECT pid,granted FROM pg_locks
                      WHERE database=(SELECT oid FROM pg_database WHERE datname=current_database())
                        AND locktype='advisory' AND mode='ExclusiveLock' AND classid=71010 AND objid=1 AND objsubid=2
                    ), leader AS (
                      SELECT f.pid FROM fitment f WHERE f.granted AND pg_backend_pid()=ANY(pg_blocking_pids(f.pid))
                        AND EXISTS (SELECT FROM pg_locks l WHERE l.pid=f.pid AND l.granted
                          AND l.relation='tenant_runtime_state'::regclass AND l.mode='RowShareLock')
                    ), writers AS (
                      SELECT pid FROM leader
                      UNION ALL
                      SELECT f.pid FROM fitment f JOIN leader a ON a.pid=ANY(pg_blocking_pids(f.pid)) WHERE NOT f.granted
                    )
                    SELECT l.pid FROM writers l
                    WHERE NOT EXISTS (SELECT 1 FROM pg_locks held WHERE held.pid=l.pid AND held.granted
                        AND held.relation IN ('inv_stock_balance'::regclass,'purchase_in'::regclass,'inv_transfer_bill'::regclass)
                        AND held.mode IN ('RowShareLock','RowExclusiveLock'))
                    """)) {
                    while(rows.next()) pids.add(rows.getInt(1));
                }
                if(pids.size()<2) Thread.sleep(10);
            } while(pids.size()<2 && System.nanoTime()<deadline);
            blocker.rollback();
            assertThat(pids).hasSize(2);
            assertThat(List.of(first.get(15,TimeUnit.SECONDS),second.get(15,TimeUnit.SECONDS))).containsExactly(200,200);
        }
        assertThat(n("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()")).isZero();
        assertThat(stock(source)).isEqualTo(603);
        assertThat(stock(target)).isZero();
        assertThat(n("SELECT sum(in_transit) FROM inv_transfer_dispatch_line")).isOne();
    }

    @Test void stockTransferStillPostsBothLegs() throws Exception {
        var saved=call(API+"bills/OUT/SAVE",outbound(30),200);
        var dispatch=saved.path("id").asText();
        assertThat(saved.path("billNo").asText()).startsWith("DBCK");
        raw.update("UPDATE inv_stock_balance SET qty_on_hand=30,qty_available=30,qty_reserved=0,unit_cost=0.033333,amount=1 WHERE warehouse_id=?",source);
        var task=task(0);
        var threshold=Map.of("taskId",task,"warehouseId",target,"expectedVersion",0,"threshold","1");
        assertThat(race(API+"bills/OUT/AUDIT",command(dispatch,0),BOARD+"/threshold",threshold)).containsExactly(200,200);
        assertThat(n("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()")).isZero();
        assertThat(stock(source)).isZero();
        assertThat(stock(target)).isZero();
        var line=uuid("SELECT id FROM inv_transfer_dispatch_line");
        var receipts=new ArrayList<String>();
        var previousTickets=new ArrayList<String>();
        for(int batch=0;batch<3;batch++) {
            var currentTicket=pending(200).at("/0/ticket").asText();
            assertThat(currentTicket).startsWith("BLD-PT:1:").isNotIn(previousTickets);
            call(API+"tickets/verify",Map.of("ticket",currentTicket),200);
            previousTickets.add(currentTicket);
            var body=new HashMap<>(outbound(10));
            body.put("dispatchId",dispatch);
            body.put("lines",List.of(Map.of("lineId",line,"productId",product,"qty",10)));
            var receipt=call(API+"bills/IN/SAVE",body,200);
            assertThat(receipt.path("billNo").asText()).startsWith("DBRK");
            var key=receipt.path("id").asText();
            receipts.add(key);
            var audit=command(key,0);
            audit.put("dispatchId",dispatch);
            call(API+"bills/IN/AUDIT",audit,200);
            for(var oldTicket:previousTickets) {
                String message=call(API+"tickets/verify",Map.of("ticket",oldTicket),409).path("message").asText();
                if(batch<2) assertThat(message).contains("前次部分签收失效");
                else assertThat(message).doesNotContain("部分签收");
            }
            if(batch==0) raw.update("UPDATE inv_stock_balance SET qty_reserved=8,qty_available=2 WHERE warehouse_id=?",target);
        }
        assertThat(stock(target)).isEqualTo(30);
        assertThat(n("SELECT 100*amount FROM inv_stock_balance WHERE warehouse_id=?",target)).isEqualTo(100);
        var first=command(receipts.getFirst(),1);
        first.put("dispatchId",dispatch);
        call(API+"bills/IN/REVERSE_AUDIT",first,409);
        var last=command(receipts.getLast(),1);
        last.put("dispatchId",dispatch);
        call(API+"bills/IN/REVERSE_AUDIT",last,200);
        assertThat(n("SELECT 100*amount FROM inv_stock_balance WHERE warehouse_id=?",target)).isEqualTo(66);
        assertThat(n("SELECT 100*remaining_amount FROM inv_transfer_dispatch_line")).isEqualTo(34);
        assertThat(n("SELECT count(*) FROM stock_transfer")).isZero();
    }

    @Test void stockTransferDeleteRequiresDraftAndAccount() throws Exception {
        var base=API+"bills/OUT/";
        var bill=call(base+"SAVE",outbound(1),200).path("id").asText();
        mvc.perform(post(base+"DELETE_DRAFT").session(session).contentType("application/json")
            .content(json.writeValueAsBytes(command(bill,0)))).andExpect(status().isConflict());
        var lock=command(bill,0);
        lock.put("lease",UUID.randomUUID());
        call(base+"LOCK",lock,200);
        call(base+"DELETE_DRAFT",command(bill,0),409);
        raw.update("UPDATE inv_transfer_bill SET expires_at=now()-interval '1 minute'");
        lock.put("requestId",UUID.randomUUID());
        call(base+"LOCK",lock,200);
        lock.put("requestId",UUID.randomUUID());
        call(base+"RELEASE",lock,200);
        call(base+"DELETE_DRAFT",command(bill,0),200);
        call(base+"DELETE_DRAFT",command(bill,0),409);
        assertThat(n("SELECT count(*) FROM sys_operation_log WHERE action_code='DELETE_DRAFT' AND target_type='inv_transfer_bill' AND success")).isOne();
        var audited=call(base+"SAVE",outbound(1),200).path("id").asText();
        call(base+"AUDIT",command(audited,0),200);
        call(base+"DELETE_DRAFT",command(audited,1),409);
        call(base+"REVERSE_AUDIT",command(audited,1),200);
        call(base+"DELETE_DRAFT",command(audited,2),409);
        assertThat(n("SELECT count(*) FROM inv_transfer_bill WHERE status='DRAFT'")).isOne();
    }

    private JsonNode ordinaryStock(String route,int qty) throws Exception {
        var saved=call(route+"/draft",Map.of("expectedAccountSetId",id,"billDate",java.time.LocalDate.now().toString(),
            "department","库存","ownerName","测试","lines",List.of(Map.of("warehouseCode","DST","productCode","CP-001","qty",String.valueOf(qty)))),201);
        return call(route+"/"+saved.path("billNo").asText()+"/audit",revision(saved),200);
    }

    private Map<String,Object> revision(JsonNode document) {
        return Map.of("expectedAccountSetId",id,"documentId",document.required("id").asText(),
            "expectedVersion",document.required("version").asText());
    }

    private String pricedReceipt() throws Exception {
        raw.update("INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,unit_cost,amount) VALUES(?,?,3,3,0.333333,1)",product,target);
        var out=call(API+"bills/OUT/SAVE",outbound(2),200).required("id").asText();
        call(API+"bills/OUT/AUDIT",command(out,0),200);
        var ticket=pending(200).get(0);
        call(path(ticket)+"/receive",receipt(ticket,2),200);
        return out;
    }

    @Test void ordinaryReceiptReversesBeforePricedTransfer() throws Exception {
        var out=pricedReceipt();
        var route="/api/other-stock-ins";
        var ordinary=ordinaryStock(route,4);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND mixed_unknown_qty=4 AND mixed_known_amount=15",target)).isOne();
        call(route+"/"+ordinary.required("billNo").asText()+"/reverse",revision(ordinary),200);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND amount=15 AND unit_cost=3 AND mixed_unknown_qty IS NULL",target)).isOne();
        reverseReceiptAndDispatch(out);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=3 AND amount=1.00 AND unit_cost=0.333333 AND mixed_unknown_qty IS NULL",target)).isOne();
    }

    @Test void ordinaryIssuePreservesMixedSubtotal() throws Exception {
        var out=pricedReceipt();
        var receipt=ordinaryStock("/api/other-stock-ins",4);
        var first=ordinaryStock("/api/other-stock-outs",2);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=7 AND mixed_unknown_qty=2 AND mixed_known_amount=15 AND unit_cost IS NULL",target)).isOne();
        var second=ordinaryStock("/api/other-stock-outs",3);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=4 AND amount=12 AND unit_cost=3 AND mixed_unknown_qty IS NULL",target)).isOne();
        assertThat(n("""
            SELECT count(*) FROM inv_stock_txn WHERE source_bill_no=? AND transfer_known_amount=-3
                AND transfer_unknown_qty=-2 AND transfer_prior_amount=15 AND transfer_prior_unknown_qty=2
            """,second.required("billNo").asText())).isOne();
        reverseOrdinaryIssue(second);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=7 AND mixed_unknown_qty=2 AND mixed_known_amount=15",target)).isOne();
        reverseOrdinaryIssue(first);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=9 AND mixed_unknown_qty=4 AND mixed_known_amount=15 AND mixed_known_unit=3",target)).isOne();
        call("/api/other-stock-ins/"+receipt.required("billNo").asText()+"/reverse",revision(receipt),200);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=5 AND amount=15 AND unit_cost=3 AND mixed_unknown_qty IS NULL",target)).isOne();
        reverseReceiptAndDispatch(out);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=3 AND amount=1 AND unit_cost=0.333333",target)).isOne();
    }

    private void reverseOrdinaryIssue(JsonNode issue) throws Exception {
        call("/api/other-stock-outs/"+issue.required("billNo").asText()+"/reverse",revision(issue),200);
    }

    @Test void emptyMixedWarehouseAndRestoreItsComponents() throws Exception {
        raw.update("INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,unit_cost,amount) VALUES(?,?,2,2,3,6)",product,target);
        ordinaryStock("/api/other-stock-ins",2);
        var issue=ordinaryStock("/api/other-stock-outs",4);
        assertThat(n("""
            SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=0 AND qty_available=0
            AND amount IS NULL AND unit_cost IS NULL AND mixed_known_amount IS NULL
            AND mixed_known_unit IS NULL AND mixed_unknown_qty IS NULL
            """,target)).isOne();
        reverseOrdinaryIssue(issue);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=4 AND mixed_unknown_qty=2 AND mixed_known_amount=6 AND mixed_known_unit=3",target)).isOne();
    }

    @Test void reversedReceiptIsReadOnlyAndReleasesDispatch() throws Exception {
        var out=call(API+"bills/OUT/SAVE",outbound(2),200).required("id").asText();
        call(API+"bills/OUT/AUDIT",command(out,0),200);
        var line=uuid("SELECT id FROM inv_transfer_dispatch_line");
        var body=new HashMap<>(outbound(2));
        body.put("dispatchId",out);
        body.put("lines",List.of(Map.of("lineId",line,"productId",product,"qty",2)));
        var in=call(API+"bills/IN/SAVE",body,200).required("id").asText();
        for(int version=0;version<2;version++) {
            var request=command(in,version);
            request.put("dispatchId",out);
            call(API+"bills/IN/"+(version==0?"AUDIT":"REVERSE_AUDIT"),request,200);
        }
        for(var action:List.of("LOCK","SAVE","AUDIT","DELETE_DRAFT")) {
            body.putAll(command(in,2));
            body.put("lease",UUID.randomUUID());
            var denied=call(API+"bills/IN/"+action,body,409);
            if(!action.equals("DELETE_DRAFT"))
                assertThat(denied.path("message").asText()).isEqualTo("该调拨入库单已反审留痕，请另建新调拨入库单");
        }
        assertThat(n("SELECT count(*) FROM inv_transfer_bill WHERE kind='IN' AND version=2 AND status='DRAFT' AND lease IS NULL AND revision=0")).isOne();
        call(API+"bills/OUT/REVERSE_AUDIT",command(out,1),200);
        assertThat(n("SELECT count(*) FROM inv_transfer_dispatch_line WHERE state='CANCELLED'")).isOne();
        assertThat(stock(source)).isEqualTo(600);
        assertThat(stock(target)).isZero();
    }

    private void reverseReceiptAndDispatch(String out) throws Exception {
        var bill=uuid("SELECT id FROM inv_transfer_bill WHERE kind='IN'").toString();
        var reverse=command(bill,1);
        reverse.put("dispatchId",out);
        call(API+"bills/IN/REVERSE_AUDIT",reverse,200);
        var delete=command(bill,2);
        delete.put("dispatchId",out);
        call(API+"bills/IN/DELETE_DRAFT",delete,409);
        call(API+"bills/OUT/REVERSE_AUDIT",command(out,1),200);
    }

    @Test void zeroReceiptAuditHistoryBlocksDeletionWithoutStockMovement() throws Exception {
        var out=call(API+"bills/OUT/SAVE",outbound(1),200).required("id").asText();
        call(API+"bills/OUT/AUDIT",command(out,0),200);
        var ticket=pending(200).get(0);
        var zero=receipt(ticket,0);
        zero.put("confirmShortage",true);
        call(path(ticket)+"/receive",zero,200);
        assertThat(n("SELECT count(*) FROM inv_stock_txn WHERE txn_type='TRANSFER_RECEIVE'")).isZero();
        reverseReceiptAndDispatch(out);
    }

    @Test void mixedCostDispatchRoundTripAndLegacyReadOnly() throws Exception {
        raw.update("INSERT INTO stock_transfer(bill_no,bill_date) VALUES('HISTORY439',current_date)");
        mvc.perform(get("/api/stock-transfers/HISTORY439").session(session).header(HEADER,id)).andExpect(status().isOk());
        for(String url:List.of("/api/stock-transfers/draft","/api/stock-transfers/HISTORY439/audit","/api/stock-transfers/HISTORY439/reverse"))
            mvc.perform(post(url).session(session).header(HEADER,id).contentType("application/json").content("{}"))
                .andExpect(status().is4xxClientError());
        assertThat(n("SELECT count(*) FROM stock_transfer WHERE status='DRAFT' AND version=0")).isOne();
        raw.update("UPDATE inv_stock_balance SET unit_cost=NULL,amount=NULL WHERE warehouse_id=?",source);
        raw.update("INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,unit_cost,amount) VALUES(?,?,1,1,1,1)",product,target);
        var first=call(API+"bills/OUT/SAVE",outbound(1),200).path("id").asText();
        call(API+"bills/OUT/AUDIT",command(first,0),200);
        var ticket=pending(200).get(0);
        var received=call(path(ticket)+"/receive",receipt(ticket,1),200);
        assertThat(received.path("billNo").asText()).startsWith("DBRK");
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND mixed_unknown_qty=1 AND mixed_known_amount=1",target)).isOne();
        var second=new HashMap<>(outbound(1));
        second.put("sourceId",target);
        second.put("targetId",secondTarget());
        var next=call(API+"bills/OUT/SAVE",second,200).path("id").asText();
        call(API+"bills/OUT/AUDIT",command(next,0),200);
        var undo=command(uuid("SELECT id FROM inv_transfer_bill WHERE kind='IN'").toString(),1);
        undo.put("dispatchId",first);
        call(API+"bills/IN/REVERSE_AUDIT",undo,409);
        call(API+"bills/OUT/REVERSE_AUDIT",command(next,1),200);
        call(API+"bills/IN/REVERSE_AUDIT",undo,200);
        assertThat(n("SELECT count(*) FROM inv_stock_balance WHERE warehouse_id=? AND qty_on_hand=1 AND amount=1.00 AND unit_cost=1 AND coalesce(mixed_unknown_qty,0)=0",target)).isOne();
    }

    @Test void concurrentReceiptsAndReversalCannotOverpost() throws Exception {
        var out=call(API+"bills/OUT/SAVE",outbound(5),200).path("id").asText();
        call(API+"bills/OUT/AUDIT",command(out,0),200);
        var ticket=pending(200).get(0);
        var url=path(ticket)+"/receive";
        assertThat(race(url,receipt(ticket,5),url,receipt(ticket,5))).containsExactlyInAnyOrder(200,409);
        var receiptId=uuid("SELECT id FROM inv_transfer_bill WHERE kind='IN'").toString();
        var a=command(receiptId,1);
        var b=command(receiptId,1);
        a.put("dispatchId",out);
        b.put("dispatchId",out);
        var reverse=API+"bills/IN/REVERSE_AUDIT";
        assertThat(race(reverse,a,reverse,b)).containsExactlyInAnyOrder(200,409);
        assertThat(stock(target)).isZero();
        assertThat(n("SELECT sum(in_transit) FROM inv_transfer_dispatch_line")).isEqualTo(5);
        assertThat(n("SELECT count(*) FROM inv_stock_txn WHERE txn_type='TRANSFER_RECEIVE_REVERSE' AND reversal_of_txn_id IS NOT NULL")).isOne();
    }
}
