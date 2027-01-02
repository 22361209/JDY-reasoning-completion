package com.bld.erp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class BusinessParamsTest extends HttpSecurityFixture {
    private static final String API="/api/system/business-params", PO="/api/purchase-orders/", IN="/api/purchase-ins/",
        RET="/api/purchase-returns/", PRODUCT="/api/master-data/product/CP-001", OUTPUT="/api/production/product-ins/";
    private final ObjectMapper json=new ObjectMapper();
    private JdbcTemplate db;
    private String firstId;

    @BeforeEach void isolatedTenant() throws Exception {
        firstId=id;
        String code="BP"+UUID.randomUUID().toString().substring(0,8).toUpperCase(Locale.ROOT);
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        id=target.get("id").toString();
        db=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        db.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        db.update("update md_product set enabled=true,is_purchase=true,is_produce=true,audit_status='AUDITED' where code='CP-001'");
        db.update("update md_supplier set enabled=true,audit_status='AUDITED' where code='GYS-001'");
        db.update("update md_warehouse set enabled=true,audit_status='AUDITED'");
        session=loginAccount(code);
    }

    private String policy(int version,boolean enabled,boolean direct) {
        return """
            {"expectedVersion":%d,"purchase":{"enabled":%s,"percent":"5","pieces":"10"},
             "production":{"enabled":%s,"percent":"5","pieces":"10"},"directPurchaseIn":%s}
            """.formatted(version,enabled,enabled,direct);
    }

    private MockHttpServletRequestBuilder write(String body) {
        return put(API).session(session).header(HEADER,id).contentType("application/json").content(body);
    }

    private void change(int version,boolean enabled,boolean direct) throws Exception {
        mvc.perform(write(policy(version,enabled,direct))).andExpect(status().isOk())
            .andExpect(jsonPath("$.version").value(version+1));
    }

    private void race(MockHttpServletRequestBuilder a,MockHttpServletRequestBuilder b) throws Exception {
        var barrier=new CyclicBarrier(2);
        try (var pool=Executors.newFixedThreadPool(2)) {
            var tasks=List.of(a,b).stream().map(req -> pool.submit(()->{
                barrier.await(10,TimeUnit.SECONDS);
                return mvc.perform(req).andReturn().getResponse().getStatus();
            })).toList();
            assertThat(List.of(tasks.getFirst().get(20,TimeUnit.SECONDS),tasks.getLast().get(20,TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder(200,409);
        }
    }

    @Test void optimisticWriteAuditRollbackAndIsolation() throws Exception {
        var body=policy(0,true,false);
        mvc.perform(get(API).session(session)).andExpect(status().isConflict());
        mvc.perform(put(API).session(session).contentType("application/json").content(body)).andExpect(status().isConflict());
        mvc.perform(get(API).session(session).header(HEADER,firstId)).andExpect(status().isConflict());
        mvc.perform(put(API).session(session).header(HEADER,firstId).contentType("application/json").content(body))
            .andExpect(status().isConflict());
        for (var value:List.of("-1","101","0.00001","1e9999999","null","false"))
            mvc.perform(write(body.replace("\"5\"",value))).andExpect(status().isBadRequest());
        for (var value:List.of("-1","1.5","100000000000000","1e4"))
            mvc.perform(write(body.replace("\"10\"",value))).andExpect(status().isBadRequest());
        mvc.perform(write(body.replace("expectedVersion","allowNegativeStock\":true,\"expectedVersion")))
            .andExpect(status().isBadRequest());
        race(write(body),write(body));
        assertThat(db.queryForObject("""
            select count(*) from sys_operation_log where action_code='UPDATE_BUSINESS_PARAMS' and success
              and account_set_id=?::uuid and actor_username=? and before_state->>'version'='0' and after_state->>'version'='1'
              and before_state->>'allowDirectPurchaseIn'='true' and after_state->>'allowDirectPurchaseIn'='false'
            """,Integer.class,id,owner)).isOne();
        assertThat(platform.queryForObject("select count(*) from sys_platform_operation_log where action_code='UPDATE_BUSINESS_PARAMS'",Integer.class)).isZero();
        db.execute("alter table sys_operation_log add constraint refuse_update check (action_code<>'UPDATE_BUSINESS_PARAMS' or not success) not valid");
        mvc.perform(write(policy(1,false,true))).andExpect(status().is5xxServerError());
        mvc.perform(get(API).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.version").value(1)).andExpect(jsonPath("$.directPurchaseIn").value(false));
        mvc.perform(get(API).session(loginAccount("FIRST")).header(HEADER,firstId)).andExpect(status().isOk())
            .andExpect(jsonPath("$.version").value(0)).andExpect(jsonPath("$.directPurchaseIn").value(true));
    }

    private void patchProduct(String value,int expected) throws Exception {
        var target=db.queryForMap("select id,version from md_product where code='CP-001'");
        mvc.perform(patch(PRODUCT).session(session).header(HEADER,id).contentType("application/json").content("""
            {"expectedId":"%s","version":%d,"changes":{"purchaseOverReceiptPctOverride":%s,"productionOverCompletionPctOverride":%s}}
            """.formatted(target.get("id"),target.get("version"),value,value))).andExpect(status().is(expected));
    }

    @Test void ordinaryRoleEvenWithGrantsAndRetiredWarehouseKeys() throws Exception {
        db.update("update md_warehouse set audit_status='DRAFT' where code='CK-001'");
        db.update("INSERT INTO md_employee(code,name,audit_status) VALUES ('BP-K','仓管员','AUDITED')");
        var warehouse="/api/master-data/warehouse/CK-001";
        var warehouseId=db.queryForObject("select id from md_warehouse where code='CK-001'",UUID.class);
        var version=db.queryForObject("select version from md_warehouse where code='CK-001'",Long.class);
        mvc.perform(patch(warehouse).session(session).header(HEADER,id).contentType("application/json").content("""
            {"expectedId":"%s","version":%d,"changes":{"manager":"仓管员"}}
            """.formatted(warehouseId,version))).andExpect(status().isOk());
        assertThat(db.queryForObject("select manager from md_warehouse where code='CK-001'",String.class)).isEqualTo("仓管员");
        for (String key:List.of("stockPolicy","allowNegativeStock")) {
            purchasePost("/api/master-data/warehouse","{\"code\":\"W1\",\"name\":\"W1\",\""+key+"\":true}",400);
            mvc.perform(patch(warehouse).session(session).header(HEADER,id)
                .contentType("application/json").content(json.writeValueAsString(
                    Map.of("expectedId",warehouseId,"version",version+1,"changes",Map.of(key,false))))).andExpect(status().isBadRequest());
        }
        assertThatThrownBy(()->db.update("update md_warehouse set allow_negative_stock=true"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        for (String v:List.of("-1","100.0001","1.00001","1e20","[1]")) patchProduct(v,400);
        var material=db.queryForMap("""
            select 'PARAM-NEW' as code,name,unit,product_category_id::text as "categoryId",
                0 as "purchaseOverReceiptPctOverride", 7.25 as "productionOverCompletionPctOverride"
            from md_product where code='CP-001'
            """);
        var created=purchasePost("/api/master-data/product",json.writeValueAsString(material),201);
        assertThat(created.path("purchaseOverReceiptPctOverride").asText()).isEqualTo("0");
        assertThat(created.path("productionOverCompletionPctOverride").asText()).isEqualTo("7.25");
        patchProduct("7.25",200);
        patchProduct("null",200);
        var member=platform.queryForObject("select id from sys_role where builtin_kind='MEMBER'",UUID.class);
        var actor=platform.queryForObject("select id from sys_user where username=?",UUID.class,owner);
        var original=platform.queryForObject("select id from sys_role where code='ADMIN'",UUID.class);
        var added=platform.queryForList("""
            insert into sys_permission(id,role_id,permission_code,enabled)
            select gen_random_uuid(),?,permission_code,true from sys_permission_catalog
            where permission_code in ('system.businessParams.manage','master.data.manage','master.product.write')
            on conflict do nothing returning id
            """,UUID.class,member);
        try {
            platform.update("update sys_user_role set role_id=? where user_id=? and role_id=?",member,actor,original);
            platform.update("update sys_user_account_set set role_id=?,role_code=(select code from sys_role where id=?) where user_id=? and account_set_id=?::uuid",member,member,actor,id);
            mvc.perform(write(policy(0,true,false))).andExpect(status().isForbidden());
            mvc.perform(write(policy(0,true,false).replace("expectedVersion","canManage\":true,\"expectedVersion")))
                .andExpect(status().isForbidden());
            patchProduct("0",403);
            material.put("code","PARAM-MEMBER");
            for (var key:List.of("purchaseOverReceiptPctOverride","productionOverCompletionPctOverride")) {
                var attempt=new HashMap<>(material);
                attempt.remove(key);
                purchasePost("/api/master-data/product",json.writeValueAsString(attempt),403);
            }
            material.remove("purchaseOverReceiptPctOverride");
            material.remove("productionOverCompletionPctOverride");
            purchasePost("/api/master-data/product",json.writeValueAsString(material),201);
        } finally {
            platform.update("update sys_user_role set role_id=? where user_id=? and role_id=?",original,actor,member);
            platform.update("update sys_user_account_set set role_id=?,role_code='ADMIN' where user_id=? and account_set_id=?::uuid",original,actor,id);
            for (var key:added) platform.update("delete from sys_permission where id=?",key);
        }
    }

    @Test void platformAdminWithMemberAccountAndStaleHeaders() throws Exception {
        var actor=platform.queryForObject("select id from sys_user where username=?",UUID.class,owner);
        var member=platform.queryForObject("select id from sys_role where builtin_kind='MEMBER'",UUID.class);
        try {
            assertThat(platform.update("""
                update sys_user_account_set set role_id=?,role_code=(select code from sys_role where id=?)
                where user_id=? and account_set_id=?::uuid
                """,member,member,actor,id)).isOne();
            mvc.perform(get(API).session(session).header(HEADER,id)).andExpect(status().isOk());
            change(0,true,false);
            for (var req:List.of(get(API),put(API).contentType("application/json").content(policy(1,false,true)),get(IN+"policy/direct")))
                mvc.perform(req.session(session).header(HEADER,firstId)).andExpect(status().isConflict())
                    .andExpect(header().string("X-Account-Conflict","true"));
            mvc.perform(get(IN+"policy/direct").session(session)).andExpect(status().isConflict())
                .andExpect(header().string("X-Account-Conflict","true"));
            // Platform parameter administration does not confer local purchase document privileges.
            mvc.perform(get(IN+"policy/direct").session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(API).session(loginAccount("FIRST")).header(HEADER,firstId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0));
        } finally {
            platform.update("""
                update sys_user_account_set set role_code='ADMIN',role_id=(select id from sys_role where code='ADMIN')
                where user_id=? and account_set_id=?::uuid
                """,actor,id);
        }
    }

    private ObjectNode command(String api,String no) {
        String table=api.equals(PO)?"purchase_order":api.equals(IN)?"purchase_in":api.equals(RET)?"purchase_return":"production_completion";
        var row=db.queryForMap("select id,version from "+table+" where bill_no=?",no);
        return json.createObjectNode().put("id",row.get("id").toString()).put("expectedVersion",((Number)row.get("version")).longValue())
            .put("reason","核对业务参数").put("billDate","2026-12-23");
    }

    private String line(String source,String no,int number,String qty) {
        var result=json.createObjectNode().put("productCode","CP-001").put("warehouseCode","CK-001")
            .put("qty",new BigDecimal(qty)).put("unitPrice",2).put("taxRate",13);
        if (no!=null) result.put("sourceOrderNo",no).put("sourceLineNo",number)
            .set("sourceVersion",command(source,no).get("expectedVersion"));
        return result.toString();
    }

    private String draft(String... lines) {
        return """
            {"supplierCode":"GYS-001","billDate":"2026-12-23","currency":"CNY","exchangeRate":1,"lines":[%s]}
            """.formatted(String.join(",",lines));
    }

    private String action(String api,String no,String action,int expected) throws Exception {
        return purchasePost(api+no+"/"+action,command(api,no).toString(),expected).path("billNo").asText();
    }

    private String save(String api,boolean audit,String... lines) throws Exception {
        String no=purchasePost(api+"draft",draft(lines),201).required("billNo").asText();
        if (audit) action(api,no,"audit",200);
        return no;
    }

    @Test void lineLimitsOverridesAndHistory() throws Exception {
        change(0,true,true);
        for (var pair:Map.of(100,110,200,210,500,525).entrySet()) {
            var order=save(PO,true,line(PO,null,1,pair.getKey().toString()),line(PO,null,2,"100"));
            purchasePost(IN+"draft",draft(line(PO,order,1,pair.getValue()+".0001")),409);
            var one=line(PO,order,1,pair.getValue().toString());
            purchasePost(IN+"draft",draft(one,line(PO,order,1,"0.0001")),409);
            save(IN,true,one);
            mvc.perform(get("/api/lists/purchase-order-form-list").session(session).header(HEADER,id).param("keyword",order))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].remainingQty").value("100"))
                .andExpect(jsonPath("$.rows[0].overReceivedQty").value(""+(pair.getValue()-pair.getKey())));
            if (pair.getKey()==100) {
                db.update("""
                    update purchase_order_line set product_unit_snapshot=case when line_no=1 then '件' else '箱' end
                    where order_id=(select id from purchase_order where bill_no=?)
                    """,order);
                var rows=mvc.perform(get("/api/lists/purchase-order-form-list").session(session).header(HEADER,id).param("keyword",order))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
                var header=json.readTree(rows).at("/rows/0");
                assertThat(header.path("remainingQty").asText()).contains("0 件","100 箱");
                assertThat(header.path("overReceivedQty").asText()).contains("10 件","0 箱");
                assertThat(header.path("receivableWithTolerance").asText()).contains("0 件","110 箱");
            }
        }
        var order=save(PO,true,line(PO,null,1,"100"));
        patchProduct("0",200);
        purchasePost(IN+"draft",draft(line(PO,order,1,"100.0001")),409);
        patchProduct("20",200);
        var old=save(IN,false,line(PO,order,1,"120"));
        patchProduct("null",200);
        action(IN,old,"audit",409);
        save(IN,true,line(PO,order,1,"105"));
        var partial=save(IN,true,line(PO,order,1,"2"));
        var last=save(IN,true,line(PO,order,1,"3"));
        change(1,false,true);
        action(IN,last,"reverse",200);
        var red=action(IN,partial,"red-reverse",201);
        action(IN,red,"audit",200);
        action(IN,red,"reverse",409);
        mvc.perform(get(PO+order).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.lines[0].remainingQty").value(0))
            .andExpect(jsonPath("$.lines[0].overReceivedQty").value(5))
            .andExpect(jsonPath("$.lines[0].receivableWithTolerance").value(0));
        patchProduct("25",200);
        var fresh=save(PO,true,line(PO,null,1,"200.0001"));
        purchasePost(IN+"draft",draft(line(PO,fresh,1,"201")),409);
        patchProduct("null",200);
        mvc.perform(write(policy(2,true,true).replace("\"5\"","\"0\""))).andExpect(status().isOk());
        save(IN,true,line(PO,fresh,1,"210.0001"));
        change(3,true,true);
        var fraction=save(PO,true,line(PO,null,1,"500.0019"));
        purchasePost(IN+"draft",draft(line(PO,fraction,1,"525.002")),409);
        save(IN,true,line(PO,fraction,1,"525.0019"));
        db.update("update purchase_order_line set receipt_policy_version=null where order_id=(select id from purchase_order where bill_no=?)",fraction);
        mvc.perform(get("/api/lists/purchase-order-tracking").session(session).header(HEADER,id).param("keyword",fraction))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].status").value("异常"));
    }

    @Test void lastAllowanceRaceAndMixedSources() throws Exception {
        var plain=line(PO,null,1,"100");
        var order=save(PO,true,plain);
        var direct=save(IN,false,plain);
        // Hold the audit insert after PUT has updated the singleton. A racing approval must wait
        // for its commit and recheck the newly disabled direct-receipt policy.
        try (var pool=Executors.newFixedThreadPool(2); var blocker=db.getDataSource().getConnection();
             var statement=blocker.createStatement()) {
            blocker.setAutoCommit(false);
            statement.execute("LOCK TABLE sys_operation_log IN SHARE MODE");
            var writer=pool.submit(()->mvc.perform(write(policy(0,true,false))).andReturn().getResponse().getStatus());
            try {
                awaitBlocked("sys_operation_log");
                var command=auditRequest(direct);
                var approval=pool.submit(()->mvc.perform(command).andReturn().getResponse().getStatus());
                awaitBlocked("sys_business_params");
                blocker.rollback();
                assertThat(writer.get(15,TimeUnit.SECONDS)).isEqualTo(200);
                assertThat(approval.get(15,TimeUnit.SECONDS)).isEqualTo(409);
            } finally { blocker.rollback(); }
        }
        mvc.perform(get(IN+"policy/direct").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.directPurchaseIn").value(false));
        var source=line(PO,order,1,"100");
        purchasePost(IN+"draft",draft(plain),409);
        purchasePost(IN+"draft",draft(source,plain),409);
        purchasePost(IN+"draft",draft(source).replace("CNY","USD"),409);
        purchasePost(IN+"draft",draft(((ObjectNode)json.readTree(plain)).put("sourceLineNo",1).toString()),409);
        purchasePost(IN+"draft",draft(((ObjectNode)json.readTree(source)).put("sourceVersion",9999).toString()),409);
        var edit=(ObjectNode)json.readTree(draft(plain));
        edit.setAll(command(IN,direct));
        edit.put("billNo",direct);
        purchasePost(IN+"draft",edit.toString(),409);
        purchasePost(IN+"draft",draft(source.replace(order,"MISSING")),409);
        action(IN,direct,"audit",409);
        db.update("insert into md_supplier(code,name,audit_status) values ('S2','异厂','AUDITED')");
        purchasePost(IN+"draft",draft(source).replace("GYS-001","S2"),409);
        var valid=save(IN,false,source);
        var group=json.createObjectNode();
        var targets=group.putArray("targets");
        for (var no:List.of(valid,direct)) {
            var cmd=command(IN,no);
            targets.addObject().put("billNo",no).put("documentId",cmd.path("id").asText())
                .put("expectedVersion",cmd.path("expectedVersion").asLong());
        }
        purchasePost("/api/document-lifecycle/purchaseIn/actions/batch/audit",group.toString(),409);
        assertThat(db.queryForObject("select count(*) from inv_stock_txn",Integer.class)).isZero();
        action(IN,valid,"audit",200);
        mvc.perform(get(PO+"selectable-lines").session(session).header(HEADER,id).param("supplierCode","GYS-001"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.lines[0].remainingQty").value(0))
            .andExpect(jsonPath("$.lines[0].receivableWithTolerance").value(10));
        String left=save(IN,false,line(PO,order,1,"10")), right=save(IN,false,line(PO,order,1,"10"));
        race(auditRequest(left),auditRequest(right));
        assertThat(db.queryForObject("select received_qty from purchase_order_line",Integer.class)).isEqualTo(110);
        var winner=db.queryForObject("select bill_no from purchase_in where bill_no in (?,?) and status='AUDITED'",String.class,left,right);
        var returned=save(RET,true,line(IN,winner,1,"2"));
        change(1,false,false);
        action(RET,returned,"reverse",409);
    }

    @Test void disabledDirectKeepsHistoricalCorrectionsAndFrozenDraftReductions() throws Exception {
        var plain=line(PO,null,1,"10");
        var reverse=save(IN,true,plain);
        var offset=save(IN,true,plain);
        var refund=save(IN,true,plain);
        var order=save(PO,true,plain);
        var receipt=save(IN,false,line(PO,order,1,"6"));
        var freeze=command(PO,order);
        freeze.put("lineId",db.queryForObject("select id from purchase_order_line where order_id=?::uuid",
            String.class,freeze.path("id").asText()));
        purchasePost("/api/document-lifecycle/purchaseOrder/"+order+"/lines/1/freeze",freeze.toString(),200);
        change(0,false,false);
        action(IN,reverse,"reverse",200);
        action(IN,reverse,"audit",409);
        action(IN,action(IN,offset,"red-reverse",201),"audit",200);
        save(RET,true,line(IN,refund,1,"3"));
        assertThat(db.queryForObject("select sum(qty_on_hand) from inv_stock_balance",BigDecimal.class)).isEqualByComparingTo("7");
        purchasePost(IN+"draft",draft(line(PO,order,1,"1")),409);
        for (int qty:List.of(6,5,7)) {
            var edit=command(IN,receipt).put("billNo",receipt);
            edit.setAll((ObjectNode)json.readTree(draft(line(PO,order,1,String.valueOf(qty)))));
            purchasePost(IN+"draft",edit.toString(),qty==7 ? 409 : 200);
        }
        action(IN,receipt,"audit",409);
        assertThat(db.queryForObject("select qty from purchase_in_line where bill_id=?::uuid",BigDecimal.class,
            command(IN,receipt).path("id").asText())).isEqualByComparingTo("5");
    }

    private void awaitBlocked(String table) throws Exception {
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(4);
        while (System.nanoTime()<deadline) {
            if (Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT FROM pg_locks l WHERE l.database=(SELECT oid FROM pg_database WHERE datname=current_database())
                    AND l.relation=?::regclass AND l.mode=? AND cardinality(pg_blocking_pids(l.pid))>0)
                """,Boolean.class,table,table.equals("sys_operation_log")?"RowExclusiveLock":"RowShareLock"))) return;
            Thread.sleep(15);
        }
        fail("未观察到锁等待 "+table);
    }

    private MockHttpServletRequestBuilder auditRequest(String no) {
        return post(IN+no+"/audit").session(session).header(HEADER,id).contentType("application/json").content(command(IN,no).toString());
    }

    private static final String ISSUES="/api/production/material-issues/", RETURNS="/api/production/material-returns/";

    private String supplement(int qty,int limit) throws Exception {
        var body=json.createObjectNode().put("sourceOrderNo","BP").put("materialWarehouseCode","CK-001")
            .put("issueType","SUPPLEMENT").put("supplementReason","整包称重").put("approvedSupplementLimit",String.valueOf(limit))
            .put("requestId",UUID.randomUUID().toString());
        body.putArray("lines").addObject().put("sourceLineNo",1).put("productCode","PJ-014").put("qty",qty);
        var draft=purchasePost(ISSUES+"draft",body.toString(),201);
        var no=draft.required("billNo").asText();
        purchasePost(ISSUES+no+"/audit",issueCommand(no),200);
        return no;
    }

    private String issueCommand(String no) {
        return json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("reason","退回多领")
            .put("expectedVersion",db.queryForObject("select version from production_material_issue where bill_no=?",Long.class,no))
            .toString();
    }

    @Test void surplusIssuesAndReturnAfterOverCompletionAllowClose() throws Exception {
        change(0,true,true);
        db.update("update md_product set enabled=true,audit_status='AUDITED' where code='PJ-014'");
        db.update("insert into prod_bom(code,product_id) select 'BP',id from md_product where code='CP-001'");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_code_snapshot,department_name_snapshot)
            select 'BP',b.id,b.product_id,w.id,100,'AUDITED','CP-001','焊接' from prod_bom b,md_warehouse w
            where b.code='BP' and w.code='CK-001'
            """);
        db.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issue_warehouse_id,
                product_unit_snapshot,product_code_snapshot,product_name_snapshot,issue_warehouse_code_snapshot)
            select t.id,1,p.id,1,100,t.warehouse_id,p.unit,p.code,p.name,'CK-001'
            from production_task t,md_product p where p.code='PJ-014'
            """);
        db.update("""
            insert into inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available)
            select product_id,issue_warehouse_id,150,150 from production_task_material_snapshot
            """);
        var base=supplement(112,12);
        var extra=supplement(3,3);
        var body=json.createObjectNode().put("sourceOrderNo","BP").put("qty",110).put("requestId",UUID.randomUUID().toString());
        var completed=purchasePost(OUTPUT+"draft",body.toString(),201).required("billNo").asText();
        action(OUTPUT,completed,"audit",200);
        change(1,false,true);
        purchasePost(ISSUES+extra+"/reverse",issueCommand(extra),200);
        assertThat(db.queryForObject("select issued_qty from production_task_material_snapshot",Integer.class)).isEqualTo(112);
        // Reversal leaves a draft. Re-audit and offset it so close sees no pending documents.
        purchasePost(ISSUES+extra+"/audit",issueCommand(extra),200);
        var red=purchasePost(ISSUES+extra+"/red-reverse",issueCommand(extra),201).required("billNo").asText();
        purchasePost(ISSUES+red+"/audit",issueCommand(red),200);
        purchasePost(ISSUES+base+"/reverse",issueCommand(base),409);
        var preview=mvc.perform(get(RETURNS+"preview").session(session).header(HEADER,id).param("sourceIssueNo",base))
            .andExpect(status().isOk()).andExpect(jsonPath("$.lines[0].remainingQty").value(2))
            .andReturn().getResponse().getContentAsByteArray();
        var back=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("sourceOrderNo",base);
        var line=back.putArray("lines").addObject().put("sourceIssueLineId",json.readTree(preview).at("/lines/0/sourceIssueLineId").asText())
            .put("productCode","PJ-014").put("warehouseCode","CK-001").put("qty",3);
        purchasePost(RETURNS+"draft",back.toString(),409);
        back.put("requestId",UUID.randomUUID().toString());
        line.put("qty",2);
        var returned=purchasePost(RETURNS+"draft",back.toString(),201);
        purchasePost(RETURNS+returned.required("billNo").asText()+"/audit",
            json.createObjectNode().put("expectedVersion",returned.required("version").asLong()).toString(),200);
        assertThat(db.queryForObject("select issued_qty from production_task_material_snapshot",Integer.class)).isEqualTo(110);
        assertThat(db.queryForObject("select qty_on_hand from inv_stock_balance where product_id=(select id from md_product where code='PJ-014')",Integer.class)).isEqualTo(40);
        var close=json.createObjectNode().put("reason","已退余料")
            .put("expectedVersion",db.queryForObject("select version from production_task",Long.class));
        purchasePost("/api/document-lifecycle/productionTask/BP/close",close.toString(),200);
        assertThat(db.queryForObject("select close_status from production_task",String.class)).isEqualTo("CLOSED");
    }

    @Test void processedOutputRequiresEveryNetMaterial() throws Exception {
        change(0,true,true);
        db.update("insert into prod_bom(code,product_id) select 'BP',id from md_product where code='CP-001'");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_code_snapshot)
            select 'BP',b.id,b.product_id,w.id,100,'AUDITED','CP-001' from prod_bom b,md_warehouse w
            where b.code='BP' and w.code='CK-001'
            """);
        String output="""
            {"requestId":"%s","sourceOrderNo":"BP","lines":[{"productCode":"CP-001","warehouseCode":"CK-001",
             "qty":105,"scrapQty":5,"scrapReason":"检验不合格"}]}
            """.formatted(UUID.randomUUID());
        purchasePost(OUTPUT+"draft",output,409);
        db.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty,
                issue_warehouse_id,product_unit_snapshot)
            select t.id,n,p.id,1,100,100,t.warehouse_id,p.unit from production_task t,md_product p,generate_series(1,2) n
            where p.code='PJ-014'
            """);
        db.update("insert into production_material_issue(bill_no,task_id,status) select 'ISSUE',id,'AUDITED' from production_task");
        db.update("""
            insert into production_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty,product_unit_snapshot)
            select h.id,s.line_no,s.product_id,s.issue_warehouse_id,100,s.product_unit_snapshot
            from production_material_issue h,production_task_material_snapshot s
            """);
        for (int n=1;n<=2;n++) {
            purchasePost(OUTPUT+"draft",output,409);
            db.update("""
                insert into production_material_issue(bill_no,task_id,status,issue_type,approved_supplement_limit,supplement_reason)
                select ?,id,'AUDITED','SUPPLEMENT',10,'已核准补料' from production_task
                ""","SUP"+n);
            db.update("""
                insert into production_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty,product_unit_snapshot)
                select h.id,s.line_no,s.product_id,s.issue_warehouse_id,10,s.product_unit_snapshot
                from production_material_issue h,production_task_material_snapshot s where h.bill_no=? and s.line_no=?
                ""","SUP"+n,n);
            db.update("update production_task_material_snapshot set issued_qty=110 where line_no=?",n);
        }
        // Either a material loss or a return on just one line reduces the executable ceiling.
        db.update("""
            insert into production_material_scrap(bill_no,bill_date,source_issue_id,workshop_id,workshop_code_snapshot,workshop_name_snapshot,status)
            select 'LOSS',current_date,i.id,d.id,d.code,d.name,'AUDITED' from production_material_issue i,md_production_department d
            where i.bill_no='ISSUE' and d.code='HJ'
            """);
        assertThat(db.update("""
            insert into production_material_scrap_line(scrap_id,line_no,source_issue_line_id,product_id,product_code_snapshot,
                product_name_snapshot,product_unit_snapshot,source_warehouse_id,source_warehouse_code_snapshot,
                issue_qty_snapshot,available_scrap_qty_snapshot,scrap_qty,scrap_reason)
            select h.id,1,l.id,l.product_id,'PJ-014','主料',l.product_unit_snapshot,l.warehouse_id,'CK-001',100,100,1,'损失'
            from production_material_scrap h join production_material_issue_line l on l.issue_id=h.source_issue_id where l.line_no=1
            """)).isOne();
        purchasePost(OUTPUT+"draft",output,409);
        db.update("update production_material_scrap set status='DRAFT' where bill_no='LOSS'");
        db.update("""
            insert into production_material_return(bill_no,bill_date,source_issue_id,status)
            select 'RET',current_date,id,'AUDITED' from production_material_issue where bill_no='ISSUE'
            """);
        assertThat(db.update("""
            insert into production_material_return_line(return_id,line_no,source_issue_line_id,source_line_no,product_id,warehouse_id,
                product_code_snapshot,product_name_snapshot,product_unit_snapshot,warehouse_code_snapshot,issue_qty_snapshot,qty)
            select h.id,1,l.id,l.line_no,l.product_id,l.warehouse_id,'PJ-014','主料',l.product_unit_snapshot,'CK-001',100,1
            from production_material_return h join production_material_issue_line l on l.issue_id=h.source_issue_id where l.line_no=2
            """)).isOne();
        db.update("update production_task_material_snapshot set issued_qty=109 where line_no=2");
        purchasePost(OUTPUT+"draft",output,409);
        db.update("update production_material_return set status='DRAFT' where bill_no='RET'");
        db.update("update production_task_material_snapshot set issued_qty=110 where line_no=2");
        db.update("update md_product set is_produce=true,enabled=true,audit_status='AUDITED' where code='PJ-014'");
        purchasePost(OUTPUT+"draft",output.replace("CP-001","PJ-014"),409);
        patchProduct("0",200);
        purchasePost(OUTPUT+"draft",output,409);
        patchProduct("null",200);
        mvc.perform(get("/api/lists/product-in-task-source-selector").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].completableQty").value(110.0));
        var automatic=json.createObjectNode().put("sourceOrderNo","BP").put("requestId",UUID.randomUUID().toString());
        assertThat(purchasePost(OUTPUT+"draft",automatic.toString(),201).required("qty").decimalValue())
            .isEqualByComparingTo("100");
        var no=purchasePost(OUTPUT+"draft",output,201).required("billNo").asText();
        change(1,false,true);
        action(OUTPUT,no,"audit",409);
        change(2,true,true);
        action(OUTPUT,no,"audit",200);
        change(3,false,true);
        mvc.perform(get("/api/production/material-returns/RET").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.productInfo.remainingQty").value(0));
        assertThat(db.queryForObject("select min(reconciled_qty) from production_task_material_snapshot",Integer.class)).isEqualTo(110);
        action(OUTPUT,no,"reverse",200);
        assertThat(db.queryForObject("select max(reconciled_qty) from production_task_material_snapshot",Integer.class)).isZero();
        change(4,true,true);
        var good=json.createObjectNode().put("sourceOrderNo","BP").put("qty",110).put("requestId",UUID.randomUUID().toString());
        var blue=purchasePost(OUTPUT+"draft",good.toString(),201).required("billNo").asText();
        action(OUTPUT,blue,"audit",200);
        change(5,false,true);
        String red=purchasePost(OUTPUT+blue+"/red-reverse",command(OUTPUT,blue).put("requestId",UUID.randomUUID().toString())
            .toString(),201).required("billNo").asText();
        action(OUTPUT,red,"audit",200);
        action(OUTPUT,red,"reverse",409);
    }
}
