package com.bld.erp;

import com.bld.erp.reports.application.ReportExportCleanupManager;
import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class Item411SecurityAndInventoryHardeningTest extends HttpSecurityFixture {
    private final ObjectMapper json = new ObjectMapper();
    private JdbcTemplate db;
    private static final String OPEN = "/api/inventory/opening-stock";
    private static final String IN = "/api/other-stock-ins", OUT = "/api/other-stock-outs";
    private static final String MOVE = "/api/stock-transfers";
    private static final String W = "CK-001";

    @BeforeEach void isolated() throws Exception {
        var code = "I411" + UUID.randomUUID().toString().substring(0,8).toUpperCase(Locale.ROOT);
        var target = NativeFixture.create(lifecycle, platform, owner, code);
        id = target.get("id").toString();
        db = new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"), System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        db.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        db.update("UPDATE md_product SET enabled=true,is_inventory=true,audit_status='AUDITED' WHERE code='CP-001'");
        db.update("UPDATE md_warehouse SET enabled=true,audit_status='AUDITED'");
        db.update("INSERT INTO md_warehouse(code,name,audit_status) VALUES ('W411B','乙仓','AUDITED'),('W411C','丙仓','AUDITED')");
        db.update("DELETE FROM inv_stock_balance");
        session = loginAccount(code);
    }

    private JsonNode call(MockHttpServletRequestBuilder req, int expected) throws Exception {
        var response = mvc.perform(req.session(session).header(HEADER,id)).andReturn().getResponse();
        var content = response.getContentAsByteArray();
        assertThat(response.getStatus()).as("%s %s",req, new String(content,java.nio.charset.StandardCharsets.UTF_8)
            .substring(0,Math.min(180,new String(content,java.nio.charset.StandardCharsets.UTF_8).length()))).isEqualTo(expected);
        return json.readTree(content);
    }

    private JsonNode send(MockHttpServletRequestBuilder req, Object body, int status) throws Exception {
        return call(req.contentType("application/json").content(json.writeValueAsBytes(body)),status);
    }

    private ObjectNode line(String warehouse,String qty) {
        return json.createObjectNode().put("productCode","CP-001").put("warehouseCode",warehouse).put("qty",qty);
    }

    private ObjectNode draft(ObjectNode... lines) {
        return json.createObjectNode().put("billDate",LocalDate.now().toString()).put("expectedAccountSetId",id)
            .put("department","库存").put("ownerName","测试").set("lines",json.valueToTree(lines));
    }

    private ObjectNode saveOpening(int status,ObjectNode... rows) throws Exception {
        var result=send(put(OPEN),Map.of("expectedAccountSetId",id,"lines",rows),status);
        if (status!=200) return null;
        var row=(ObjectNode)result.path("rows").get(0);
        row.set("expectedVersion",row.get("version"));
        return row;
    }

    private void reconcile() {
        assertThat(db.queryForObject("""
            SELECT count(*) FROM inv_stock_balance b FULL JOIN
                (SELECT product_id,warehouse_id,sum(qty_delta) AS delta FROM inv_stock_txn GROUP BY 1,2) t
                USING(product_id,warehouse_id)
            WHERE qty_on_hand IS DISTINCT FROM coalesce(delta,0)
               OR qty_available+qty_reserved<>qty_on_hand OR least(qty_available,qty_on_hand,qty_reserved)<0
            """,Integer.class)).isZero();
        assertThat(db.queryForObject("""
            SELECT count(*) FROM inv_stock_txn r JOIN inv_stock_txn o ON r.reversal_of_txn_id=o.id
            WHERE r.qty_delta<>-o.qty_delta
            """,Integer.class)).isZero();
    }

    @Test void stockThresholdVersionAndLockAudit() throws Exception {
        String path="/api/inventory/stock-alert-settings";
        var row=json.createObjectNode().put("productCode","CP-001").put("warehouseCode","W411B");
        for (var invalid:List.of("0.00005","1e1","100000000000000")) send(put(path),row.put("safetyQty",invalid),400);
        var saved=send(put(path),row.put("safetyQty","0.0001"),200);
        send(put(path),row,409);
        var create=row.deepCopy();
        row.set("expectedVersion",saved.required("version"));
        send(put(path),row,400);
        row.set("id",saved.required("id"));
        call(delete(path+"/"+saved.required("id").asText()).param("expectedVersion","0"),200);
        var replacement=send(put(path),create,200);
        assertThat(replacement.required("id")).isNotEqualTo(saved.required("id"));
        assertThat(replacement.required("version")).isEqualTo(saved.required("version"));
        send(put(path),row.put("safetyQty","1"),409);
        assertThat(db.queryForObject("SELECT safety_qty FROM inv_safety_stock_setting WHERE id=?::uuid",
            BigDecimal.class,replacement.required("id").asText())).isEqualByComparingTo("0.0001");
        row.set("id",replacement.required("id"));
        send(put(path),row,200);
        send(put(path),row,409);
        String lock="/api/document-locks/salesOrder/R2LOCK/";
        send(post(lock+"acquire"),Map.of(),200);
        send(post(lock+"override"),Map.of(),200);
        assertThat(db.queryForObject("""
            SELECT count(*) FROM sys_operation_log WHERE action_code='OVERRIDE_DOCUMENT_LOCK' AND success
            AND before_state->>'username'=? AND after_state->>'username'=?
            """,Integer.class,owner,owner)).isOne();
        assertThat(AccountTimeZone.formatIfInstant("2026-12-01T00:00:00Z")).isEqualTo("2026-12-01T00:00:00Z");
    }

    @Test void openingIdentityPrecisionAndRollback() throws Exception {
        var initial=line(W,"10").put("unitCost","5");
        saveOpening(400,initial,initial);
        saveOpening(400,line(W,"0.99995"));
        saveOpening(400,line(W,"1").put("unitCost","1.0049999"));
        saveOpening(400,line("","1"));
        var a=saveOpening(200,initial);
        saveOpening(409,initial);
        saveOpening(409,a.deepCopy().put("warehouseCode","W411B"));
        var b=saveOpening(200,a.deepCopy().putNull("unitCost"));
        assertThat(b.path("amount").isNull()).isTrue();
        saveOpening(409,line("W411B","2"),a);
        assertThat(db.queryForObject("SELECT count(*) FROM inv_stock_opening",Integer.class)).isOne();
        var c=saveOpening(200,b.put("unitCost","6"));
        assertThat(db.queryForObject("SELECT sum(amount) FROM inv_stock_txn",BigDecimal.class)).isEqualByComparingTo("60");
        var d=saveOpening(200,c.put("qty","1.2345").put("unitCost","2.123456"));
        assertThat(d.get("qty").asText()).isEqualTo("1.2345");
        assertThat(d.get("unitCost").asText()).isEqualTo("2.123456");
        var e=saveOpening(200,d.put("qty","10000000000.1234"));
        assertThat(saveOpening(200,e.put("remark","复核")).get("qty").asText()).isEqualTo("10000000000.1234");
        var fresh=(ObjectNode)call(get(OPEN),200).path("rows").get(0);
        fresh.set("expectedVersion",fresh.get("version"));
        saveOpening(200,fresh.put("qty","0"));
        for (var table:List.of("inv_stock_opening","inv_stock_balance"))
            assertThat(db.queryForObject("SELECT count(*) FROM "+table+" WHERE unit_cost IS NOT NULL OR amount IS NOT NULL",Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT sum(qty_delta) FROM inv_stock_txn",BigDecimal.class)).isZero();
        reconcile();
    }

    private ObjectNode revision(JsonNode saved,int offset) {
        return json.createObjectNode().put("documentId",saved.required("id").asText())
            .put("expectedVersion",String.valueOf(saved.required("version").asLong()+offset))
            .put("expectedAccountSetId",id);
    }

    private String postStock(String path,String warehouse,String qty) throws Exception {
        var saved=send(post(path+"/draft"),draft(line(warehouse,qty)),201);
        var no=saved.required("billNo").asText();
        send(post(path+"/"+no+"/audit"),revision(saved,0),200);
        return no;
    }

    @Test void staleDraftAuditReverseAndRoundedTotals() throws Exception {
        saveOpening(200,line(W,"20"));
        for (String path:List.of(IN,OUT,"/api/stock-count-gains","/api/stock-count-losses")) {
            var first=line(W,"1").put("unitPrice","1.005");
            var second=first.deepCopy();
            var body=draft(first,second);
            var saved=send(post(path+"/draft"),body,201);
            var no=saved.required("billNo").asText();
            var base=path+"/"+no;
            var detail=call(get(base),200);
            assertThat(detail.at("/document/totalAmount").isTextual()).isTrue();
            for (var key:List.of("qty","unitPrice","amount"))
                assertThat(detail.at("/lines/0/"+key).isTextual()).as(path+" "+key).isTrue();
            var old=revision(saved,0);
            body.put("billNo",no).setAll(old);
            var edited=send(post(path+"/draft"),body,201);
            assertThat(edited.required("totalAmount").decimalValue()).isEqualByComparingTo("2.02");
            send(post(path+"/draft"),body,409);
            send(post(base+"/audit"),Map.of(),400);
            send(post(base+"/audit"),old,409);
            var audited=send(post(base+"/audit"),revision(edited,0),200);
            assertThat(audited.required("version").asLong()).isEqualTo(edited.required("version").asLong()+1);
            send(post(base+"/reverse"),revision(edited,0),409);
            var reversed=send(post(base+"/reverse"),revision(audited,0),200);
            assertThat(reversed.required("version").asLong()).isEqualTo(audited.required("version").asLong()+1);
            reconcile();
        }
    }

    @Test void countRejectsMovementAndPreviouslyAbsentBalance() throws Exception {
        saveOpening(200,line(W,"10").put("unitCost","5"));
        for (String warehouse:List.of(W,"W411B")) {
            var book=call(get("/api/stock-counts/book-quantity").param("warehouseCode",warehouse)
                .param("productCode","CP-001"),200);
            var entry=line(warehouse,book.required("bookQuantity").asText());
            entry.set("candidate",book.required("candidate"));
            postStock(warehouse.equals(W)?OUT:IN,warehouse,"4");
            send(post("/api/stock-counts/draft"),draft(entry),409);
            assertThat(db.queryForObject("SELECT count(*) FROM stock_count",Integer.class)).isZero();
        }
        var fresh=call(get("/api/stock-counts/book-quantity").param("warehouseCode",W).param("productCode","CP-001"),200);
        var counted=line(W,"6");
        counted.set("candidate",fresh.required("candidate"));
        send(post("/api/stock-counts/draft"),draft(counted),201);
        postStock(OUT,W,"6");
        postStock(IN,W,"3");
        assertThat(db.queryForObject("SELECT count(*) FROM inv_stock_balance WHERE unit_cost IS NOT NULL OR amount IS NOT NULL",Integer.class)).isZero();
        reconcile();
    }

    @Test void transfersReverseInPostingOrderAndRejectConsumption() throws Exception {
        saveOpening(200,line(W,"10"));
        for (String end:List.of(W,"W411C")) {
            var saved=send(post(MOVE+"/draft"),draft(line(W,"10").put("targetWarehouseCode","W411B"),
                line("W411B","10").put("targetWarehouseCode",end)),201);
            String path=MOVE+"/"+saved.required("billNo").asText();
            var detail=call(get(path),200);
            for (var key:List.of("qty","unitPrice","amount"))
                assertThat(detail.at("/lines/0/"+key).isTextual()).as(path+" "+key).isTrue();
            long version=saved.required("version").asLong();
            send(post(path+"/audit"),Map.of("expectedVersion",version),200);
            if (!end.equals(W)) {
                var out=postStock(OUT,end,"1");
                send(post(path+"/reverse"),Map.of("expectedVersion",version+1),409);
                reconcile();
                var document=call(get(OUT+"/"+out),200).required("document");
                send(post(OUT+"/"+out+"/reverse"),revision(document,0),200);
            }
            send(post(path+"/reverse"),Map.of("expectedVersion",version+1),200);
            assertThat(db.queryForObject("SELECT qty_on_hand FROM inv_stock_balance b JOIN md_warehouse w ON b.warehouse_id=w.id WHERE w.code=?",BigDecimal.class,W)).isEqualByComparingTo("10");
            reconcile();
        }
    }

    @Test void replacementAndConsumptionLeaveOnlyCurrentLegs() throws Exception {
        var original=send(post(IN+"/draft"),draft(line(W,"10"),line("W411B","3")),201);
        String no=original.required("billNo").asText();
        var edited=send(post(IN+"/draft"),draft(line("W411C","7")).put("billNo",no).setAll(revision(original,0)),201);
        assertThat(db.queryForObject("SELECT count(*) FROM inv_stock_txn",Integer.class)).isZero();
        send(post(IN+"/"+no+"/audit"),revision(edited,0),200);
        send(post(IN+"/"+no+"/reverse"),revision(edited,1),200);
        var moved=send(post(IN+"/draft"),draft(line(W,"10")).put("billNo",no).setAll(revision(edited,2)),201);
        send(post(IN+"/"+no+"/audit"),revision(moved,0),200);
        db.update("UPDATE other_stock_in_line SET qty=8 WHERE qty=10");
        send(post(IN+"/"+no+"/reverse"),revision(moved,1),409);
        db.update("UPDATE other_stock_in_line SET qty=10 WHERE qty=8");
        postStock(OUT,W,"1");
        send(post(IN+"/"+no+"/reverse"),revision(moved,1),409);
        reconcile();
        // Deliberately inconsistent historical fixture, isolated from normal reconciliation.
        var duplicate=send(post(IN+"/draft"),draft(line("W411B","5")),201);
        var base=IN+"/"+duplicate.required("billNo").asText();
        send(post(base+"/audit"),revision(duplicate,0),200);
        assertThat(db.update("""
            INSERT INTO inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,
                source_bill_id,source_bill_line_id,source_bill_no,source_bill_date,posting_action,
                qty_on_hand_after,trace_quality,unit_cost,amount,occurred_at)
            SELECT txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,
                source_bill_line_id,source_bill_no,source_bill_date,posting_action,qty_on_hand_after,
                trace_quality,unit_cost,amount,clock_timestamp() FROM inv_stock_txn WHERE source_bill_no=?
            """,duplicate.get("billNo").asText())).isOne();
        send(post(base+"/reverse"),revision(duplicate,1),409);
        assertThat(db.queryForObject("SELECT count(*) FROM inv_stock_txn WHERE reversal_of_txn_id IS NOT NULL AND source_bill_no=?",
            Integer.class,duplicate.get("billNo").asText())).isZero();
    }

    @Test void largeCashTransferSurvivesRemarkEdit() throws Exception {
        db.update("INSERT INTO md_financial_account(code,name,account_type,audit_status) VALUES ('A','A','CASH','AUDITED'),('B','B','CASH','AUDITED')");
        var accounts=db.queryForList("SELECT id::text FROM md_financial_account WHERE code IN ('A','B') ORDER BY code",String.class);
        var form=json.createObjectNode().put("sourceAccountId",accounts.getFirst()).put("targetAccountId",accounts.getLast())
            .put("billDate",LocalDate.now().toString()).put("amount","9007199254740993.01");
        String path="/api/cash-transfers/";
        for (var invalid:List.of("1e2","0.001","10000000000000000"))
            send(post(path+"draft"),form.deepCopy().put("amount",invalid),400);
        var saved=send(post(path+"draft"),form,201);
        var doc=call(get(path+saved.required("billNo").asText()),200).required("document");
        assertThat(doc.required("amount").textValue()).isEqualTo("9007199254740993.01");
        form.put("remark","已核对").put("amount",doc.get("amount").textValue()).set("billNo",doc.required("billNo"));
        form.set("expectedVersion",doc.required("version"));
        send(post(path+"draft"),form,201);
        assertThat(db.queryForObject("SELECT amount FROM cash_transfer",BigDecimal.class)).isEqualByComparingTo("9007199254740993.01");
    }

    @Test void listSelectorsAndBoundedExport() throws Exception {
        for (String key:List.of("customer-master","warehouse-master","unit-master","product-name","product-category",
                "production-department","supplier-master","product-master","employee-master","financial-account-master")) {
            var path="/api/lists/"+key+"-selector";
            var items=call(get(path),200);
            if (key.equals("customer-master") || key.equals("warehouse-master"))
                assertThat(items.toString()).doesNotContain("phone","contact","taxNo","address","manager","creditLimit");
            call(get(path+"/export.csv"),403);
        }
        call(get("/api/lists/not-registered"),403);
        for (var list:List.of("role-list/export.csv","operation-log-list/export.csv?scope=platform",
                "operation-log-list/export.csv?scope=historical","operation-log-list/export.csv?scope=current")) {
            var csv=mvc.perform(get("/api/lists/"+list).session(session).header(HEADER,id)).andReturn().getResponse();
            assertThat(csv.getStatus()).as(list).isEqualTo(200);
            assertThat(csv.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).startsWith("\ufeff");
        }
        db.update("UPDATE sys_business_params SET default_time_zone='America/New_York' WHERE id=1");
        for (var scope:List.of("platform","historical")) {
            var logId=platform.queryForObject("""
                INSERT INTO sys_platform_operation_log(module_code,action_code,target_type,success,actor_type,account_set_code,operated_at)
                VALUES ('SYSTEM','LINK_EMPLOYEE_ACCOUNT','sys_user_account_set',true,'SYSTEM',?,'2026-01-02 02:15:00+00') RETURNING id
                """,UUID.class,scope.equals("platform")?"platform":"");
            try {
                var csv=mvc.perform(get("/api/lists/operation-log-list/export.csv").session(session).header(HEADER,id)
                    .param("scope",scope).param("dateFrom","2026-01-01").param("dateTo","2026-01-01")
                    .param("columnFilters",json.writeValueAsString(Map.of("operatedAt",Map.of("operator","包含","value","21:15")))))
                    .andReturn().getResponse();
                assertThat(csv.getStatus()).as(scope).isEqualTo(200);
                assertThat(csv.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains(logId.toString(),"2026-01-01 21:15:00");
            } finally {
                platform.update("DELETE FROM sys_platform_operation_log WHERE id=?",logId);
            }
        }
        call(get("/api/list-presets/not-registered"),403);
        send(post("/api/list-presets/not-registered"),Map.of("name","测试"),403);
        db.update("INSERT INTO md_unit(code,name,audit_status) SELECT 'U411'||n, '件'||n,'AUDITED' FROM generate_series(1,20001)n");
        var rows=call(get("/api/lists/unit-master-list").param("pageSize","9999999"),200);
        assertThat(rows.path("rows").size()).isLessThanOrEqualTo(1000);
        call(get("/api/lists/unit-master-list/export.csv"),400);
        db.update("DELETE FROM md_unit WHERE code LIKE 'U411%' AND substring(code,5)::int>1001");
        var csv=mvc.perform(get("/api/lists/unit-master-list/export.csv").session(session).header(HEADER,id))
            .andReturn().getResponse();
        assertThat(csv.getStatus()).isEqualTo(200);
        assertThat(csv.getContentAsString(java.nio.charset.StandardCharsets.UTF_8).lines().count())
            .isEqualTo(1L+db.queryForObject("SELECT count(*) FROM md_unit",Long.class));
    }

    @Test void delegatedScopeAndDocumentLockPolicy() throws Exception {
        var member=platform.queryForObject("SELECT id FROM sys_role WHERE builtin_kind='MEMBER'",UUID.class);
        var actor=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        var admin=platform.queryForObject("SELECT id FROM sys_role WHERE code='ADMIN'",UUID.class);
        var remote=NativeFixture.create(lifecycle,platform,owner,"R411"+UUID.randomUUID().toString().substring(0,8).toUpperCase(Locale.ROOT)).get("id");
        var name="member411_"+UUID.randomUUID().toString().substring(0,8);
        var target=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash)
            SELECT ?, '委派范围测试', password_hash FROM sys_user WHERE username=? RETURNING id
            """,UUID.class,name,owner);
        var added=platform.queryForList("""
            INSERT INTO sys_permission(id,role_id,permission_code,enabled)
            SELECT gen_random_uuid(),?,permission_code,true FROM sys_permission_catalog
            WHERE permission_code IN ('system.role_permission.manage','system.account_set.manage','document.lock.override')
            ON CONFLICT DO NOTHING RETURNING id
            """,UUID.class,member);
        try {
            platform.update("INSERT INTO sys_user_role(user_id,role_id) VALUES(?,?)",target,member);
            platform.update("INSERT INTO sys_user_account_set(user_id,account_set_id,role_id) VALUES(?,?::uuid,?)",target,id,member);
            platform.update("INSERT INTO sys_password_reset_request(username,requested_user_id) VALUES(?,?)",name,target);
            platform.update("""
                INSERT INTO sys_notification_outbox(channel,template_code,recipient_user_id,recipient_username,title,body)
                VALUES('IN_APP','PASSWORD_RESET_TEST',?,?,'测试','测试')
                """,target,name);
            platform.update("UPDATE sys_user_account_set SET enabled=false WHERE user_id=? AND account_set_id=?::uuid",actor,remote);
            platform.update("UPDATE sys_user_role SET role_id=? WHERE user_id=? AND role_id=?",member,actor,admin);
            platform.update("UPDATE sys_user_account_set SET role_id=?,role_code=(SELECT code FROM sys_role WHERE id=?) WHERE user_id=? AND account_set_id=?::uuid",member,member,actor,id);
            for (var key:List.of("customer-master-list","warehouse-master-list","unit-master-list","product-name-list",
                    "product-category-list","production-department-list","warehouse-master-selector")) {
                call(get("/api/lists/"+key),403);
                call(get("/api/list-presets/"+key),403);
            }
            send(post("/api/document-locks/cashTransfer/T411/override"),Map.of(),403);
            platform.update("UPDATE sys_user_account_set SET enabled=false WHERE user_id=?",target);
            send(put("/api/system/managed-users/"+name+"/account-sets"),Map.of("accountSetCodes",List.of("FIRST")),403);
            platform.update("UPDATE sys_user_account_set SET enabled=true WHERE user_id=?",target);
            for (var permission:List.of("master.product.write","production.document.create",
                    "master.supplierMaterialPrice.read","master.supplierMaterialPrice.manage")) {
                var extra=platform.queryForList("INSERT INTO sys_permission(id,role_id,permission_code,enabled) VALUES(gen_random_uuid(),?,?,true) ON CONFLICT DO NOTHING RETURNING id",UUID.class,member,permission);
                try {
                    call(get("/api/lists/supplier-master-selector"),200);
                    call(get("/api/lists/supplier-master-selector/export.csv"),403);
                } finally {
                    for (var key:extra) platform.update("DELETE FROM sys_permission WHERE id=?",key);
                }
            }
            for (var endpoint:List.of("users","notification-outbox","managed-users")) {
                var response=call(get("/api/system/"+endpoint),200);
                assertThat(response.toString()).contains(name);
                if (endpoint.equals("managed-users")) assertThat(response.path("passwordResetRequests").toString()).contains(name);
            }
            platform.update("INSERT INTO sys_user_account_set(user_id,account_set_id,role_id) VALUES(?,?::uuid,?)",target,remote,member);
            for (var endpoint:List.of("users","notification-outbox","managed-users")) {
                var response=call(get("/api/system/"+endpoint),200);
                assertThat(response.path("users").toString()).doesNotContain(name);
                assertThat(response.path("notificationOutbox").toString()).doesNotContain(name);
                assertThat(response.path("passwordResetRequests").toString()).doesNotContain(name);
            }
            for (var action:List.of("resend","receipt"))
                send(put("/api/system/notification-outbox/"+UUID.randomUUID()+"/"+action),Map.of(),403);
        } finally {
            platform.update("UPDATE sys_user_role SET role_id=? WHERE user_id=? AND role_id=?",admin,actor,member);
            platform.update("UPDATE sys_user_account_set SET role_id=?,role_code='ADMIN' WHERE user_id=? AND account_set_id=?::uuid",admin,actor,id);
            platform.update("UPDATE sys_user_account_set SET enabled=true WHERE user_id=? AND account_set_id=?::uuid",actor,remote);
            platform.update("DELETE FROM sys_notification_outbox WHERE recipient_user_id=?",target);
            platform.update("DELETE FROM sys_password_reset_request WHERE requested_user_id=?",target);
            platform.update("DELETE FROM sys_user_account_set WHERE user_id=?",target);
            platform.update("DELETE FROM sys_user_role WHERE user_id=?",target);
            platform.update("DELETE FROM sys_user WHERE id=?",target);
            for (var key:added) platform.update("DELETE FROM sys_permission WHERE id=?",key);
        }
    }

    @Test void timeZoneRoundTripRejectsInvalidAndAudits() throws Exception {
        String path="/api/system/business-params";
        var params=(ObjectNode)call(get(path),200);
        assertThat(params.required("defaultTimeZone").asText()).isEqualTo("Asia/Shanghai");
        assertThat(call(get("/api/test-time-zone"),200).path("instant").asText()).isEqualTo("2026-07-01 11:04:05");
        params.set("expectedVersion",params.remove("version"));
        send(put(path),params.put("defaultTimeZone","Invalid/Region"),400);
        assertThat(db.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='UPDATE_BUSINESS_PARAMS' AND NOT success",Integer.class)).isPositive();
        send(put(path),params.put("defaultTimeZone","America/New_York"),200);
        assertThat(call(get(path),200).required("defaultTimeZone").asText()).isEqualTo("America/New_York");
        var formatted=call(get("/api/test-time-zone"),200);
        assertThat(formatted.required("iso").asText()).isEqualTo("2026-07-01T03:04:05Z");
        for (String key:List.of("instant","print"))
            assertThat(formatted.required(key).asText()).isEqualTo("2026-06-30 23:04:05");
        db.update("UPDATE md_unit SET updated_at=TIMESTAMPTZ '2026-07-01 03:04:05+00'");
        var csv=mvc.perform(get("/api/lists/unit-master-list/export.csv").session(session).header(HEADER,id))
            .andReturn().getResponse();
        assertThat(csv.getStatus()).isEqualTo(200);
        assertThat(csv.getContentAsString(java.nio.charset.StandardCharsets.UTF_8)).contains("2026-06-30 23:04:05");
        assertThat(AccountTimeZone.currentZone()).isEqualTo(AccountTimeZone.DEFAULT_ZONE);
    }

    @Test void privateExportPermissions(@org.junit.jupiter.api.io.TempDir Path root) throws Exception {
        if (!root.getFileSystem().supportedFileAttributeViews().contains("posix")) return;
        var directory=root.resolve("exports");
        var manager=new ReportExportCleanupManager(directory, Clock.systemUTC(), Duration.ofHours(1),()->owner, Files::deleteIfExists);
        var csv=manager.createOwnedFile("test");
        try {
            assertThat(PosixFilePermissions.toString(Files.getPosixFilePermissions(directory))).isEqualTo("rwx------");
            assertThat(PosixFilePermissions.toString(Files.getPosixFilePermissions(csv))).isEqualTo("rw-------");
        } finally {
            manager.abandonGeneration(csv,"test");
            manager.destroy();
        }
        var link=Files.createSymbolicLink(root.resolve("link"),directory);
        var invalid=new ReportExportCleanupManager(link, Clock.systemUTC(), Duration.ofHours(1),()->owner, Files::deleteIfExists);
        assertThatThrownBy(invalid::afterPropertiesSet).isInstanceOf(IllegalStateException.class);
    }
}
