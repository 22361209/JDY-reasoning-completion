package com.bld.erp;

import com.bld.erp.system.application.list.ListQueryRequest;
import com.bld.erp.system.application.list.PurchaseOrderTrackingQuery;
import com.bld.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpSession;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class PurchaseHttpTest extends HttpSecurityFixture {
    @Test void purchaseCorrections() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"S3FIX");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var login=json.writeValueAsString(Map.of("username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode","S3FIX"));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(login))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        var other=id;
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        raw.update("update md_product set enabled=true,is_purchase=true,audit_status='AUDITED' where code='CP-001'");
        raw.update("update md_supplier set enabled=true,audit_status='AUDITED' where code='GYS-001'");
        raw.update("update md_warehouse set enabled=true,audit_status='AUDITED'");
        String po="/api/purchase-orders/",in="/api/purchase-ins/",ret="/api/purchase-returns/";
        String life="/api/document-lifecycle/purchaseOrder/";
        class Flow {
            String table(String api) { return api.equals(in)?"purchase_in":api.equals(ret)?"purchase_return":"purchase_order"; }
            com.fasterxml.jackson.databind.node.ObjectNode command(String api,String no) {
                var row=raw.queryForMap("select id,version from "+table(api)+" where bill_no=?",no);
                return json.createObjectNode().put("id",row.get("id").toString()).put("expectedVersion",(Long)row.get("version"))
                    .put("reason","核查收退").put("billDate","2026-12-23");
            }
            String line(String api,String no,int n,int qty,String warehouse) {
                var l=json.createObjectNode().put("productCode","CP-001").put("warehouseCode",warehouse)
                    .put("qty",qty).put("unitPrice",2).put("taxRate",13);
                if(no!=null) l.put("sourceOrderNo",no).put("sourceLineNo",n)
                    .set("sourceVersion",command(api,no).get("expectedVersion"));
                return l.toString();
            }
            String draft(String... lines) {
                return """
                    {"supplierCode":"GYS-001","billDate":"2026-12-23","currency":"CNY","exchangeRate":1,"lines":[%s]}
                    """.formatted(String.join(",",lines));
            }
            String save(String api,String body) throws Exception {
                return purchasePost(api+"draft",body,201).required("billNo").asText();
            }
            String act(String api,String no,String action,int code) throws Exception {
                var body=command(api,no);
                if(action.startsWith("lines/")) body.put("lineId",raw.queryForObject(
                    "select id from purchase_order_line where order_id=?::uuid and line_no=?",String.class,
                    body.path("id").asText(),Integer.parseInt(action.split("/")[1])));
                return purchasePost(api+no+"/"+action,body.toString(),code).path("billNo").asText();
            }
            String audited(String api,String body) throws Exception {
                var no=save(api,body);
                act(api,no,"audit",200);
                return no;
            }
            void race(String path,String first,String path2,String second,Integer... expected) throws Exception {
                var gate=new java.util.concurrent.CyclicBarrier(2);
                try(var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
                    var blocker=raw.getDataSource().getConnection(); var sql=blocker.createStatement()) {
                    blocker.setAutoCommit(false);
                    sql.execute("select pg_advisory_xact_lock(71010,1)");
                    var futures=List.of(Map.entry(path,first),Map.entry(path2,second)).stream().map(e->pool.submit(()->{
                        gate.await(10,java.util.concurrent.TimeUnit.SECONDS);
                        return mvc.perform(post(e.getKey()).session(session).header(HEADER,id)
                            .contentType("application/json").content(e.getValue())).andReturn().getResponse().getStatus();
                    })).toList();
                    // pg_locks.pid identifies the actual waiting backend, not a probe connection.
                    var pids = new HashSet<Integer>();
                    long deadline=System.nanoTime()+3_000_000_000L;
                    do {
                        try(var waiting=sql.executeQuery("""
                            select pid from pg_locks where locktype='advisory' and classid=71010 and objid=1
                              and database=(select oid from pg_database where datname=current_database())
                              and pid<>pg_backend_pid() and not granted
                            """)) {
                            while(waiting.next()) pids.add(waiting.getInt(1));
                        }
                        if (pids.size()<2) Thread.sleep(10);
                    } while(pids.size()<2 && System.nanoTime()<deadline);
                    blocker.rollback();
                    assertThat(pids).as(path+" / "+path2).hasSize(2);
                    int firstCode=futures.getFirst().get(), secondCode=futures.getLast().get();
                    if (path.endsWith("/replenishment-review") && firstCode==409) {
                        var fresh=mvc.perform(get(path.replace("-review","-preview")).session(session).header(HEADER,id))
                            .andExpect(status().isOk()).andReturn().getResponse();
                        var retry=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(first);
                        retry.set("snapshotToken",json.readTree(fresh.getContentAsByteArray()).required("snapshotToken"));
                        purchasePost(path,retry.toString(),200);
                        assertThat(secondCode).isEqualTo(200);
                    } else assertThat(List.of(firstCode,secondCode)).containsExactlyInAnyOrder(expected);
                }
            }
            String snapshot() {
                return List.of("purchase_order","purchase_order_line","purchase_in","purchase_in_line","purchase_return",
                        "purchase_return_line","inv_stock_txn","inv_stock_balance","sys_operation_log").stream()
                    .map(t->raw.queryForObject("select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x))::text,'[]') from "+t+
                        " x"+(t.equals("sys_operation_log")?" where success":""),String.class)).toList().toString();
            }
        }
        var f=new Flow();
        var w="CK-001";
        var plain=f.line(po,null,1,10,w);
        var order=f.save(po,f.draft(plain,plain));
        String maker=platform.queryForObject("SELECT display_name FROM sys_user WHERE username=?",String.class,owner);
        String editor="edit_"+UUID.randomUUID(),password=UUID.randomUUID().toString();
        var actor=platform.queryForObject("INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,'采购复核',?) RETURNING id",
            UUID.class,editor,new com.bld.erp.system.security.PasswordHashService().encode(password));
        var original=session;
        try {
            platform.update("INSERT INTO sys_user_role(user_id,role_id) SELECT ?,id FROM sys_role WHERE code='ADMIN'",actor);
            platform.update("""
                INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code)
                SELECT ?,?::uuid,id,code FROM sys_role WHERE code='ADMIN'
                """,actor,id);
            var credentials=json.writeValueAsBytes(Map.of("username",editor,"password",password,"accountSetCode","S3FIX"));
            session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(credentials))
                .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
            var edit=f.command(po,order).put("billNo",order).put("remark","其他用户修改");
            edit.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(plain,plain)));
            purchasePost(po+"draft",edit.toString(),200);
            assertThat(raw.queryForObject("SELECT owner_name FROM purchase_order WHERE bill_no=?",String.class,order)).isEqualTo(maker);
            mvc.perform(get(po+order).session(session).header(HEADER,id)).andExpect(jsonPath("$.document.createdByName").value(maker));
            var print="/api/documents/purchase-order/"+order+"/";
            mvc.perform(get(print+"print-data").session(session).header(HEADER,id)).andExpect(jsonPath("$.header.createdByName").value(maker));
            var html=mvc.perform(get(print+"print.html").session(session).header(HEADER,id)).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            assertThat(html).contains(maker).doesNotContain("采购复核");
        } finally {
            session=original;
            platform.update("UPDATE sys_user SET enabled=false WHERE id=?",actor);
        }
        f.act(po,order,"audit",200);
        var receipt=f.save(in,f.draft(f.line(po,order,1,6,w)));
        for (var url:List.of(po+order,in+receipt,ret+"test",po+"selectable-lines",po+"selectable-requisition-lines",
                ret+"selectable-lines",ret+"test/replenishment-preview"))
            for (var request:List.of(get(url),get(url).header(HEADER,other)))
                mvc.perform(request.session(session)).andExpect(status().isConflict());
        var cmd=f.command(in,receipt).toString();
        for(var req:List.of(post(in+receipt+"/audit"),post(in+receipt+"/audit").header(HEADER,other)))
            mvc.perform(req.session(session).contentType("application/json").content(cmd)).andExpect(status().isConflict());
        f.act(life,order,"close",409);
        f.act(life,order,"lines/1/close",409);
        raw.update("update purchase_in set source_order_id=(select id from purchase_order)");
        raw.update("update purchase_in_line set source_line_no=999");
        f.act(life,order,"lines/2/close",409);
        raw.update("update purchase_in_line set source_line_no=1");
        f.act(life,order,"freeze",200);
        f.act(in,receipt,"audit",409);
        purchasePost(in+"draft",f.draft(f.line(po,order,1,1,w)),409);
        for(int qty:List.of(7,5)) {
            var edit=f.command(in,receipt).put("billNo",receipt);
            edit.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(f.line(po,order,1,qty,w))));
            purchasePost(in+"draft",edit.toString(),qty==7?409:200);
        }
        mvc.perform(delete(in+receipt).session(session).header(HEADER,id).contentType("application/json")
            .content(f.command(in,receipt).toString())).andExpect(status().is2xxSuccessful());
        f.act(life,order,"unfreeze",200);
        var move=f.save(in,f.draft(f.line(po,order,1,2,w)));
        f.act(life,order,"lines/1/freeze",200);
        var edited=f.command(in,move).put("billNo",move);
        var one=f.line(po,order,1,1,w);
        edited.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(one,one)));
        purchasePost(in+"draft",edited.toString(),409);
        edited.setAll((com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(f.draft(f.line(po,order,2,2,w))));
        purchasePost(in+"draft",edited.toString(),200);
        f.act(life,order,"freeze",200);
        purchasePost(in+move+"/void",f.command(in,move).put("username",owner)
            .put("password",System.getenv("BLD_BOOTSTRAP_PASSWORD")).toString(),200);
        f.act(life,order,"unfreeze",200);
        assertThat(raw.queryForObject("select line_frozen_status from purchase_order_line where line_no=1",String.class)).isEqualTo("FROZEN");
        f.act(life,order,"lines/1/unfreeze",200);
        purchasePost(life+order+"/lines/999/close",f.command(po,order).put("lineId",UUID.randomUUID().toString()).toString(),404);
        f.act(life,order,"lines/1/unfreeze",409);
        f.act(life,order,"lines/2/close",200);
        var lockedState=f.snapshot();
        f.act(life,order,"lines/2/close",409);
        f.act(life,order,"lines/2/freeze",409);
        assertThat(f.snapshot()).isEqualTo(lockedState);
        raw.update("update purchase_order_line set line_frozen_status='FROZEN' where line_no=2");
        f.act(life,order,"lines/2/unfreeze",200);
        raw.update("update purchase_order_line set line_frozen_status='FROZEN' where line_no=2");
        f.act(life,order,"lines/2/unclose",200);
        f.act(life,order,"lines/2/close",409);
        f.act(life,order,"lines/2/unfreeze",200);
        f.act(life,order,"lines/2/close",200);
        f.act(life,order,"close",200);
        mvc.perform(get("/api/lists/purchase-order-form-list").session(session).header(HEADER,id)
            .param("view","detail").param("keyword",order)).andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].closeStatus").value("CLOSED"))
            .andExpect(jsonPath("$.rows[0].frozenStatus").value("NORMAL"));
        f.act(life,order,"unclose",200);
        assertThat(raw.queryForList("select line_close_status from purchase_order_line order by line_no",String.class))
            .containsExactly("OPEN","CLOSED");
        var blue=f.audited(in,f.draft(f.line(po,order,1,10,w)));
        var part=f.line(in,blue,1,6,w);
        purchasePost(ret+"draft",f.draft(part,part),409);
        var returned=f.audited(ret,f.draft(f.line(in,blue,1,3,w)));
        f.act(in,blue,"red-reverse",409);
        var more=f.audited(in,f.draft(f.line(po,order,1,3,w)));
        f.act(ret,returned,"reverse",409);
        f.act(life,order,"freeze",200);
        var red=f.act(in,more,"red-reverse",201);
        purchasePost(ret+"draft",f.draft(f.line(in,more,1,1,w)),409);
        f.act(in,red,"audit",200);
        f.act(in,red,"reverse",200);
        f.act(in,red,"audit",200);
        assertThat(raw.queryForObject("select frozen_status from purchase_order",String.class)).isEqualTo("FROZEN");
        f.act(life,order,"unfreeze",200);
        var extra=f.audited(in,f.draft(f.line(po,order,1,3,w)));
        f.act(in,red,"reverse",409);
        f.act(life,order,"close",200);
        var old=f.audited(ret,f.draft(f.line(in,blue,1,1,w)));
        raw.update("update purchase_return set replenishment_basis=null where bill_no=?",old);
        raw.update("update purchase_order_line set received_qty=10 where line_no=1");
        var preview=mvc.perform(get(ret+old+"/replenishment-preview").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.canConfirm").value(true)).andReturn().getResponse();
        var review=f.command(ret,old).put("snapshotToken","stale");
        var invalidReview=review.deepCopy();
        invalidReview.set("snapshotToken",json.readTree(preview.getContentAsByteArray()).required("snapshotToken"));
        for (Object reason:List.of(" ","\u00a0","\u200b",123,true,Map.of(),"测".repeat(1001))) {
            invalidReview.set("reason",json.valueToTree(reason));
            purchasePost(ret+old+"/replenishment-review",invalidReview.toString(),400);
        }
        purchasePost(ret+old+"/replenishment-review",review.toString(),409);
        review.set("snapshotToken",json.readTree(preview.getContentAsByteArray()).required("snapshotToken"));
        raw.update("update purchase_order_line set received_qty=9 where line_no=1");
        purchasePost(ret+old+"/replenishment-review",review.toString(),409);
        raw.update("update purchase_order_line set received_qty=10 where line_no=1");
        var concurrent=f.save(ret,f.draft(f.line(in,blue,1,1,w)));
        f.race(ret+old+"/replenishment-review",review.toString(),ret+concurrent+"/audit",
            f.command(ret,concurrent).toString(),200,200);
        review.set("expectedVersion",f.command(ret,old).get("expectedVersion"));
        purchasePost(ret+old+"/replenishment-review",review.toString(),409);
        assertThat(raw.queryForObject("select received_qty from purchase_order_line where line_no=1",Integer.class)).isEqualTo(8);
        assertThat(raw.queryForObject("select close_status from purchase_order",String.class)).isEqualTo("CLOSED");
        f.act(life,order,"unclose",200);
        var head=f.command(po,order);
        var row=head.deepCopy().put("lineId",raw.queryForObject("select id from purchase_order_line where line_no=1",String.class));
        f.race(life+order+"/close",head.toString(),life+order+"/lines/1/freeze",row.toString(),200,409);
        assertThat(raw.queryForObject("select close_status||line_frozen_status from purchase_order o join purchase_order_line l on l.order_id=o.id where line_no=1",String.class))
            .isIn("CLOSEDNORMAL","OPENFROZEN");
        // Each contender starts from an audited blue receipt without a red or return reservation.
        for (var currency:List.of("CNY","USD")) {
            var seed=f.draft(plain).replace("CNY",currency);
            var fresh=f.audited(in,seed);
            var save=f.draft(f.line(in,fresh,1,1,w)).replace("CNY",currency);
            f.race(in+fresh+"/red-reverse",f.command(in,fresh).toString(),ret+"draft",save,201,409);
            assertThat(raw.queryForObject("""
                select (select count(*) from purchase_in where red_source_bill_id=(select id from purchase_in where bill_no=?))
                     + (select count(*) from purchase_return_line where source_in_no=?)
                """,Integer.class,fresh,fresh)).isOne();
        }
        // Force the second warehouse to fail after the first balance and ledger write.
        var warehouses=raw.queryForList("select code from md_warehouse where code in ('CK-002','CK-003') order by id",String.class);
        var w1=warehouses.getFirst();
        var w2=warehouses.getLast();
        var pair=f.audited(po,f.draft(f.line(po,null,1,10,w1),f.line(po,null,2,10,w2)));
        var a=f.line(po,pair,1,5,w1);
        var b=f.line(po,pair,2,5,w2);
        var left=f.save(in,f.draft(a,b));
        var right=f.save(in,f.draft(b,a));
        f.race(in+left+"/audit",f.command(in,left).toString(),in+right+"/audit",f.command(in,right).toString(),200,200);
        raw.update("update inv_stock_balance set qty_available=0,qty_on_hand=0 where warehouse_id=(select id from md_warehouse where code=?)",w2);
        // Sequence increments survive rollback. Verify the first debit ran in each transaction.
        assertThat(raw.queryForObject("select count(*) from purchase_in where bill_no in (?,?) and status='AUDITED'",Integer.class,left,right)).isEqualTo(2);
        String before, refund;
        try {
            raw.execute("create sequence s3_debits");
            raw.execute("""
                create function s3_count() returns trigger language plpgsql security definer set search_path=pg_catalog as $$
                begin perform nextval('public.s3_debits'); return new; end $$
                """);
            raw.execute("create trigger s3_count after insert on inv_stock_txn for each row execute function s3_count()");
            before=f.snapshot();
            f.act(in,left,"reverse",409);
            assertThat(f.snapshot()).isEqualTo(before);
            refund=f.save(ret,f.draft(f.line(in,left,1,1,w1),f.line(in,left,2,1,w2)));
            before=f.snapshot();
            f.act(ret,refund,"audit",409);
            assertThat(f.snapshot()).isEqualTo(before);
            var shortage=f.act(in,right,"red-reverse",201);
            before=f.snapshot();
            f.act(in,shortage,"audit",409);
            assertThat(f.snapshot()).isEqualTo(before);
            assertThat(raw.queryForObject("select last_value from s3_debits",Integer.class)).isEqualTo(3);
            var prior=f.command(in,right).path("expectedVersion").asLong();
            purchasePost(in+shortage+"/void",f.command(in,shortage).put("username",owner)
                .put("password",System.getenv("BLD_BOOTSTRAP_PASSWORD")).toString(),200);
            assertThat(f.command(in,right).path("expectedVersion").asLong()).isEqualTo(prior+1);
            raw.update("update inv_stock_balance set qty_available=10,qty_on_hand=10 where warehouse_id=(select id from md_warehouse where code=?)",w2);
        } finally {
            raw.execute("drop trigger if exists s3_count on inv_stock_txn");
            raw.execute("drop function if exists s3_count()");
            raw.execute("drop sequence if exists s3_debits");
        }
        f.act(ret,refund,"audit",200);
        f.act(ret,refund,"reverse",200);
        f.act(in,right,"reverse",200);
        var foreign=f.draft(plain).replace("CNY","USD").replace("\"exchangeRate\":1","\"exchangeRate\":7.123456");
        var usd=f.audited(in,foreign);
        var usdRed=f.act(in,usd,"red-reverse",201);
        f.act(in,usdRed,"audit",200);
        f.act(in,usdRed,"reverse",200);
        var usd2=f.audited(in,foreign);
        var usdReturn=f.audited(ret,f.draft(f.line(in,usd2,1,1,w)).replace("CNY","USD")
            .replace("\"exchangeRate\":1","\"exchangeRate\":7.123456"));
        f.act(ret,usdReturn,"reverse",200);
        assertThat(raw.queryForObject("""
            select count(*) from inv_stock_txn r join inv_stock_txn t on t.id=r.reversal_of_txn_id
            where r.source_bill_line_id=t.source_bill_line_id and r.qty_delta=-t.qty_delta
              and r.source_bill_id=t.source_bill_id and r.product_id=t.product_id and r.warehouse_id=t.warehouse_id
            """,Integer.class)).isEqualTo(7);
        // A prior reservation makes only its own audit eligible. Check both directions separately.
        var reserved=f.audited(in,f.draft(plain));
        var reservedReturn=f.save(ret,f.draft(f.line(in,reserved,1,1,w)));
        f.race(in+reserved+"/red-reverse",f.command(in,reserved).toString(),ret+reservedReturn+"/audit",
            f.command(ret,reservedReturn).toString(),200,409);
        assertThat(raw.queryForObject("select status from purchase_return where bill_no=?",String.class,reservedReturn)).isEqualTo("AUDITED");
        var reservedBlue=f.audited(in,f.draft(plain));
        var reservedRed=f.act(in,reservedBlue,"red-reverse",201);
        f.race(in+reservedRed+"/audit",f.command(in,reservedRed).toString(),ret+"draft",
            f.draft(f.line(in,reservedBlue,1,1,w)),200,409);
        assertThat(raw.queryForObject("select status from purchase_in where bill_no=?",String.class,reservedRed)).isEqualTo("AUDITED");
        assertThat(raw.queryForObject("select count(*) from purchase_return_line where source_in_no=?",Integer.class,reservedBlue)).isZero();
        var legacy=f.audited(in,f.draft(plain));
        raw.update("update purchase_in_line set original_unit_price=null,tax_included=null where bill_id=(select id from purchase_in where bill_no=?)",legacy);
        var legacyRed=f.act(in,legacy,"red-reverse",201);
        f.act(in,legacyRed,"audit",200);
        var coexist=f.save(ret,f.draft(f.line(in,blue,1,1,w)));
        raw.update("update purchase_return_line set source_in_no=? where bill_id=(select id from purchase_return where bill_no=?)",legacy,coexist);
        before=f.snapshot();
        f.act(in,legacyRed,"reverse",409);
        assertThat(f.snapshot()).isEqualTo(before);
        var released=f.audited(in,foreign);
        var obsolete=f.act(in,released,"red-reverse",201);
        var stale=f.command(in,released);
        mvc.perform(delete(in+obsolete).session(session).header(HEADER,id).contentType("application/json")
            .content(f.command(in,obsolete).toString())).andExpect(status().isOk());
        assertThat(purchasePost(in+released+"/red-reverse",stale.toString(),409).path("code").asText())
            .isEqualTo("PURCHASE_VERSION_CONFLICT");
        assertThat(raw.queryForObject("""
            select count(*) from sys_operation_log a join sys_operation_log b
              on a.after_state->>'correlationId'=b.after_state->>'correlationId'
            where a.target_no=? and a.action_code='DELETE' and b.target_no=? and b.action_code='RELEASE_RED'
              and b.after_state->'sourceNos'->>0=? and b.after_state->>'changeReason' is not null
            """,Integer.class,obsolete,released,obsolete)).isOne();
        var batchPath="/api/document-lifecycle/purchaseIn/actions/batch/";
        var batch=json.createObjectNode();
        var targets=batch.putArray("targets");
        for (int n=0;n<2;n++) {
            var no=f.save(in,f.draft(plain));
            var entry=f.command(in,no);
            targets.addObject().put("billNo",no).put("documentId",entry.path("id").asText()).put("expectedVersion",n);
        }
        for (var action:List.of("audit","reverse","delete")) {
            String url=batchPath+action;
            for (var request:List.of(post(url),post(url).header(HEADER,other)))
                mvc.perform(request.session(session).contentType("application/json").content(batch.toString())).andExpect(status().isConflict());
            var grant="update sys_permission set enabled=? where role_id=(select id from sys_role where code='ADMIN') and permission_code=?";
            try {
                platform.update(grant,false,"purchase.in."+action);
                purchasePost(url,batch.toString(),403);
            } finally { platform.update(grant,true,"purchase.in."+action); }
            purchasePost(url.replace("purchaseIn","salesOut"),batch.toString(),400);
            var invalid=batch.deepCopy();
            var list=invalid.putArray("targets");
            purchasePost(url,invalid.toString(),400);
            list.add(targets.get(0)).add(targets.get(0));
            purchasePost(url,invalid.toString(),400);
            list.removeAll();
            for(int n=0;n<=100;n++) list.addObject().put("billNo","N"+n).put("id",UUID.randomUUID().toString()).put("expectedVersion",0);
            purchasePost(url,invalid.toString(),400);
        }
        for(var doc:Map.of(po,order,in,blue,ret,returned).entrySet()) {
            var api=doc.getKey();
            String type=api.equals(po)?"purchaseOrder":api.equals(in)?"purchaseIn":"purchaseReturn";
            for (Object reason:List.of(" ","\u00a0","\u2007\u202f\u200b\u200c\u200d\ufeff",123,true,Map.of(),"后".repeat(1001))) {
                var single=f.command(api,doc.getValue()).put("billNo",doc.getValue());
                single.set("reason",json.valueToTree(reason));
                var group=json.createObjectNode();
                group.set("reason",single.get("reason"));
                group.putArray("targets").add(single);
                purchasePost(api+doc.getValue()+"/reverse",single.toString(),400);
                mvc.perform(delete(api+doc.getValue()).session(session).header(HEADER,id).contentType("application/json")
                    .content(single.toString())).andExpect(status().isBadRequest());
                if (api.equals(in)) purchasePost(in+blue+"/red-reverse",single.toString(),400);
                purchasePost((api.equals(po)?life:api)+doc.getValue()+"/void",single.toString(),400);
                if (api.equals(po)) for(var verb:List.of("close","freeze")) {
                    purchasePost(life+order+"/"+verb,single.toString(),400);
                    purchasePost(life+"actions/batch/"+verb,group.toString(),400);
                }
                for(var verb:List.of("reverse","delete","void"))
                    purchasePost(batchPath.replace("purchaseIn",type)+verb,group.toString(),400);
            }
        }
        var holder=platform.queryForMap("insert into sys_user(username,display_name,password_hash) select ?,'锁测试',password_hash from sys_user where username=? returning id,session_generation","lock_"+UUID.randomUUID(),owner);
        var scope=UUID.randomUUID();
        try {
            platform.update("insert into sys_session_account_scope(session_token,user_id,account_set_id,scope_token) values(?,?,?::uuid,?)",scope,holder.get("id"),id,UUID.randomUUID());
            raw.update("""
                insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at,holder_generation)
                values ('purchaseIn',?,?,'other','锁测试',now()+interval '1 hour',?)
                """,targets.get(1).path("billNo").asText(),holder.get("id"),holder.get("session_generation"));
            before=f.snapshot();
            assertThat(purchasePost(batchPath+"audit",batch.toString(),423).path("error").asText()).contains("LOCKED");
            assertThat(f.snapshot()).isEqualTo(before);
            raw.update("update doc_edit_lock set bill_no='actions' where holder_user_id=?",holder.get("id"));
            purchasePost(batchPath+"audit",batch.toString(),409);
        } finally {
            raw.update("delete from doc_edit_lock where holder_user_id=?",holder.get("id"));
            platform.update("delete from sys_session_account_scope where session_token=?",scope);
            platform.update("delete from sys_user where id=?",holder.get("id"));
        }
        before=f.snapshot();
        purchasePost(batchPath+"audit",batch.toString(),409);
        assertThat(f.snapshot()).isEqualTo(before);
        ((com.fasterxml.jackson.databind.node.ObjectNode)targets.get(1)).put("expectedVersion",0);
        assertThat(purchasePost(batchPath+"audit",batch.toString(),200).path("count").asInt()).isEqualTo(2);
        var firstTarget=(com.fasterxml.jackson.databind.node.ObjectNode)targets.get(0);
        firstTarget.set("id",firstTarget.remove("documentId"));
        targets.forEach(targetRow->((com.fasterxml.jackson.databind.node.ObjectNode)targetRow).put("expectedVersion",1));
        purchasePost(batchPath+"reverse",batch.toString(),400);
        purchasePost(batchPath+"reverse",batch.put("reason","整批核查").toString(),200);
        targets.forEach(item->((com.fasterxml.jackson.databind.node.ObjectNode)item).put("expectedVersion",2));
        // Reversed receipts still have historical postings and cannot be voided.
        batch.put("username",owner).put("password",System.getenv("BLD_BOOTSTRAP_PASSWORD"));
        purchasePost(batchPath+"void",batch.toString(),409);
        targets.removeAll();
        for (int i=0;i<2;i++) {
            var fresh=f.save(in,f.draft(plain));
            targets.add(f.command(in,fresh).put("billNo",fresh));
        }
        purchasePost(batchPath+"void",batch.toString(),200);
        for(var item:targets) assertThat(raw.queryForObject("select status from purchase_in where bill_no=?",String.class,item.get("billNo").asText())).isEqualTo("VOID");
        var blocked=f.audited(in,foreign);
        raw.update("update purchase_in set fx_status='LEGACY_UNKNOWN',legacy_fx_source=true,exchange_rate=null,"
            +"base_amount=null,base_net_amount=null,base_tax_amount=null where bill_no=?",blocked);
        f.act(in,blocked,"red-reverse",409);
        purchasePost(ret+"draft",f.draft(f.line(in,blocked,1,1,w)),409);
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn where unit_cost is not null or amount<>0",Integer.class)).isZero();
        assertThat(raw.queryForObject("select deadlocks from pg_stat_database where datname=current_database()",Integer.class)).isZero();

        String tracking="/api/lists/purchase-order-tracking";
        for (var path:List.of(tracking,tracking+"/export.csv","/api/lists/purchase-summary-report","/api/lists/purchase-summary-report/export.csv")) {
            mvc.perform(get(path).session(session)).andExpect(status().isConflict());
            mvc.perform(get(path).session(session).header(HEADER,other)).andExpect(status().isConflict());
        }
        for (var path:List.of(tracking,tracking+"/export.csv")) {
            for (var invalid:List.of(Map.of("displayMode","BAD"), Map.of("columnFilters","{"),
                    Map.of("columnFilters","{\"unknown\":\"x\"}"),Map.of("columnFilters","{\"billDateFrom\":\"2026-02-30\"}"),
                    Map.of("columnFilters","{\"planDeliveryDateTo\":\"+10000-01-01\"}"),
                    Map.of("columnFilters","{\"billDateFrom\":\"0000-01-01\"}"),Map.of("sortField","bad"),
                    Map.of("sortField","lineNo","sortOrder","invalid"))) {
                var invalidGet=get(path).session(session).header(HEADER,id);
                invalid.forEach(invalidGet::param);
                mvc.perform(invalidGet).andExpect(status().isBadRequest())
                    .andExpect(content().contentTypeCompatibleWith("application/json"))
                    .andExpect(header().doesNotExist("Content-Disposition")).andExpect(jsonPath("$.status").value(400));
            }
        }
        var tracked=f.audited(po,f.draft(plain,plain,plain));
        var six=f.audited(in,f.draft(f.line(po,tracked,1,6,w)));
        var four=f.audited(in,f.draft(f.line(po,tracked,1,4,w)));
        var correction=f.act(in,four,"red-reverse",201);
        f.act(in,correction,"audit",200);
        var two=f.audited(ret,f.draft(f.line(in,six,1,2,w)));
        raw.update("update purchase_return set replenishment_basis=null where bill_no=?",two);
        raw.update("update purchase_order_line set received_qty=6,plan_delivery_date=current_date-1 where order_id=(select id from purchase_order where bill_no=?) and line_no=1",tracked);
        class Tracking {
            void check(int pending,int remaining) throws Exception {
                mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",tracked)
                    .param("pageSize","1").param("sortField","lineNo"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(3))
                    .andExpect(jsonPath("$.rows[0].grossReceivedQty").value("6"))
                    .andExpect(jsonPath("$.rows[0].returnedQty").value("2"))
                    .andExpect(jsonPath("$.rows[0].netReceivedQty").value("4"))
                    .andExpect(jsonPath("$.rows[0].pendingReviewQty").value(""+pending))
                    .andExpect(jsonPath("$.rows[0].remainingQty").value(""+remaining))
                    .andExpect(jsonPath("$.rows[0].overdue").value(remaining==0?"否":"是"));
            }
        }
        var trackingCheck=new Tracking();
        trackingCheck.check(2,4);
        var confirm=mvc.perform(get(ret+two+"/replenishment-preview").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        var confirmBody=f.command(ret,two);
        confirmBody.set("snapshotToken",json.readTree(confirm.getContentAsByteArray()).required("snapshotToken"));
        purchasePost(ret+two+"/replenishment-review",confirmBody.toString(),200);
        trackingCheck.check(0,6);
        f.act(life,tracked,"freeze",200);
        trackingCheck.check(0,0);
        mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",tracked)
            .param("page","5").param("pageSize","1")).andExpect(status().isOk())
            .andExpect(jsonPath("$.rows").isEmpty()).andExpect(jsonPath("$.totals[0].orders").value(1))
            .andExpect(jsonPath("$.totals[0].matched").value(3));
        var csv=mvc.perform(get(tracking+"/export.csv").session(session).header(HEADER,id)
            .param("keyword",tracked).param("pageSize","1")).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv.lines().filter(line->line.contains(tracked)).count()).isEqualTo(3);
        assertThat(csv).contains("全部合计","单位合计","币种合计","未约定");

        String readGrant="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code='purchase.order.read'";
        try {
            platform.update(readGrant,false);
            for (var path:List.of(tracking,tracking+"/export.csv","/api/lists/purchase-summary-report","/api/lists/purchase-summary-report/export.csv"))
                mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally { platform.update(readGrant,true); }

        var staleLine=f.command(po,tracked).put("lineId",raw.queryForObject(
            "select id from purchase_order_line where order_id=(select id from purchase_order where bill_no=?) and line_no=1",String.class,tracked));
        f.act(life,tracked,"unfreeze",200);
        purchasePost(life+tracked+"/lines/1/close",staleLine.toString(),409);
        var incoming=f.save(in,f.draft(f.line(po,tracked,1,1,w)));
        String updatePermission="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
        var closeLine=f.command(po,tracked);
        closeLine.set("lineId",staleLine.get("lineId"));
        for (String grantName:List.of("purchase.in.create","purchase.order.audit","purchase.in.read")) {
            try {
                platform.update(updatePermission,false,grantName);
                if (grantName.equals("purchase.in.create")) purchasePost(in+"draft",f.draft(plain),403);
                else if (grantName.equals("purchase.order.audit")) purchasePost(life+tracked+"/lines/1/close",closeLine.toString(),403);
                else assertThat(purchasePost(life+tracked+"/lines/1/close",closeLine.toString(),409).path("message").asText())
                    .contains("草稿入库单").doesNotContain(incoming);
            } finally { platform.update(updatePermission,true,grantName); }
        }
        var incoming2=f.save(in,f.draft(f.line(po,tracked,2,1,w)));
        var request=new ListQueryRequest("purchase-order-tracking",tracked,"",1,1,"header","lineNo","asc",
            "","","","","","","current","","",false);
        var manager=context.getBean("tenantTransactionManager",org.springframework.transaction.PlatformTransactionManager.class);
        var queue=new ArrayDeque<>(List.of(incoming,incoming2));
        var intercepted=org.mockito.Mockito.spy(tenant);
        org.mockito.Mockito.doAnswer(call->{
            Object result=call.callRealMethod();
            if (((String)call.getArgument(0)).contains("GROUP BY GROUPING SETS") && !queue.isEmpty()) {
                var nextReceipt=queue.remove();
                try(var executor=java.util.concurrent.Executors.newSingleThreadExecutor()) {
                    executor.submit(()->f.act(in,nextReceipt,"audit",200)).get(15,java.util.concurrent.TimeUnit.SECONDS);
                }
            }
            return result;
        }).when(intercepted).queryForList(org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.any(Object[].class));
        var trackingQuery=new PurchaseOrderTrackingQuery(intercepted,manager);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='S3FIX'"));
            var stable=trackingQuery.query(request,null,null,null);
            assertThat(stable.rows().getFirst().get("remainingQty").toString()).isEqualTo("6");
            assertThat(stable.totals().stream().filter(g->"单位合计".equals(g.get("billNo"))).findFirst().orElseThrow()
                .get("remainingQty").toString()).isEqualTo("26");
            var output=new java.io.ByteArrayOutputStream();
            trackingQuery.export(request,"BOTH",output);
            assertThat(queue).isEmpty();
            var records=output.toString(java.nio.charset.StandardCharsets.UTF_8).lines().toList();
            assertThat(records.get(2).split(",")[3]).isEqualTo(com.bld.erp.shared.application.CsvSafety.cell(10));
            assertThat(records.stream().filter(r0->r0.contains("单位合计")).findFirst().orElseThrow().split(",")[3]).isEqualTo(com.bld.erp.shared.application.CsvSafety.cell(25));
            assertThatThrownBy(()->trackingQuery.export(request,"OWN",new java.io.OutputStream(){
                public void write(int value) throws java.io.IOException { throw new java.io.IOException("disconnect"); }
            })).isInstanceOf(java.io.UncheckedIOException.class);
            assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.hasResource(tenant.getDataSource())).isFalse();
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='FIRST'"));
            assertThat(trackingQuery.query(request,null,null,null).rows().stream()
                .anyMatch(item->staleLine.path("id").asText().equals(item.get("orderId").toString()))).isFalse();
        } finally { TenantContext.clear(); }

        var fxOrder=f.audited(po,foreign);
        String historic=raw.queryForObject("select supplier_name_snapshot from purchase_order where bill_no=?",String.class,tracked);
        raw.update("update md_supplier set name='改名后的供应商' where code='GYS-001'");
        raw.update("update purchase_order set supplier_name_snapshot=null,fx_status='LEGACY_UNKNOWN',exchange_rate=null,"
            +"base_amount=null,base_net_amount=null,base_tax_amount=null where bill_no=?",fxOrder);
        raw.update("update purchase_order_line set product_unit_snapshot=case line_no when 1 then '箱' when 2 then ' ' else '只' end "
            +"where order_id=(select id from purchase_order where bill_no=?)",tracked);
        var groups=mvc.perform(get(tracking).session(session).header(HEADER,id).param("page","999").param("pageSize","1"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows").isEmpty()).andReturn().getResponse();
        var summaryGroups=json.readTree(groups.getContentAsByteArray()).required("totals");
        assertThat(summaryGroups.get(0).path("matched").asInt()).isGreaterThan(3);
        assertThat(summaryGroups.get(0).path("missingFxOrders").asInt()).isPositive();
        mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",fxOrder))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].exchangeRate").value("缺汇率，未折算"))
            .andExpect(jsonPath("$.rows[0].supplier").value("历史未留存"))
            .andExpect(jsonPath("$.rows[0].overdue").value("否"))
            .andExpect(jsonPath("$.totals[0].baseAmount").doesNotExist());
        mvc.perform(get(tracking).session(session).header(HEADER,id).param("keyword",tracked))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].supplier").value(historic))
            .andExpect(jsonPath("$.rows[0].currentSupplier").doesNotHaveJsonPath())
            .andExpect(jsonPath("$.rows[0].currentProduct").doesNotHaveJsonPath())
            .andExpect(jsonPath("$.rows[0].currentWarehouse").doesNotHaveJsonPath());
        var report=mvc.perform(get("/api/lists/purchase-summary-report").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse();
        assertThat(json.readTree(report.getContentAsByteArray()).toString())
            .contains(historic,"历史未留存","缺汇率，未折算")
            .doesNotContain("currentSupplier","currentProduct","改名后的供应商");

        class Pages {
            com.fasterxml.jackson.databind.JsonNode read(String keyword,int page) throws Exception {
                return json.readTree(mvc.perform(get(tracking).session(session).header(HEADER,id)
                    .param("keyword",keyword).param("page",""+page).param("pageSize","150")
                    .param("sortField","lineNo").param("sortOrder","ASC")).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray());
            }
        }
        var pages=new Pages();
        var none=pages.read("absent-fixture",1);
        assertThat(none.path("total").asInt()).isZero();
        assertThat(none.at("/totals/0/matched").asInt(-1)).isZero();
        assertThat(none.at("/totals/0/orders").asInt(-1)).isZero();
        assertThat(none.at("/totals/0/baseAmount").isNull()).isTrue();
        assertThat(pages.read(fxOrder,1).at("/rows/0/remainingQty").asText()).isEqualTo("0");
        raw.update("""
            INSERT INTO purchase_order_line
            SELECT (jsonb_populate_record(NULL::purchase_order_line,to_jsonb(l) ||
              jsonb_build_object('id',gen_random_uuid(),'line_no',1000+n,'received_qty',0,
                'product_name_snapshot','S4BULK'))).*
            FROM purchase_order_line l JOIN purchase_order o ON o.id=l.order_id
            CROSS JOIN generate_series(1,150) n WHERE o.bill_no IN (?,?) AND l.line_no=1
            """,tracked,fxOrder);
        raw.update("""
            UPDATE purchase_order_line l SET product_unit_snapshot=case when o.currency='USD' then ' ' else '箱' end
            FROM purchase_order o WHERE o.id=l.order_id AND l.product_name_snapshot='S4BULK'
            """);
        var first=pages.read("S4BULK",1);
        var second=pages.read("S4BULK",2);
        var beyond=pages.read("S4BULK",3);
        assertThat(first.path("rows").size()).isEqualTo(150);
        assertThat(second.path("rows").size()).isEqualTo(150);
        assertThat(beyond.path("rows").size()).isZero();
        var totals=first.required("totals");
        assertThat(second.required("totals")).isEqualTo(totals);
        assertThat(beyond.required("totals")).isEqualTo(totals);
        assertThat(totals.size()).isEqualTo(5);
        assertThat(totals.get(0).path("matched").asInt()).isEqualTo(300);
        assertThat(totals.get(0).path("orders").asInt()).isEqualTo(2);
        assertThat(totals.get(0).path("missingFxCount").asInt()).isEqualTo(150);
        assertThat(totals.get(0).path("missingFxOrders").asInt()).isOne();
        assertThat(totals.get(1).path("unit").asText()).isEqualTo("箱");
        assertThat(totals.get(2).path("unit").asText()).isEqualTo("未知单位");
        assertThat(totals.get(3).path("currency").asText()).isEqualTo("CNY");
        assertThat(totals.get(4).path("currency").asText()).isEqualTo("USD");
        for(int k=1;k<=2;k++) {
            assertThat(totals.get(k).path("orderQty").asText()).isEqualTo("1500");
            assertThat(totals.get(k).path("remainingQty").asText()).isEqualTo(k==1?"1500":"0");
            assertThat(totals.get(k+2).path("amount").asText()).isEqualTo("3000");
        }
        var reconciled=json.readTree(mvc.perform(get("/api/lists/purchase-summary-report").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        int matchedGroups=0;
        for (var group:reconciled.required("rows")) {
            if (!group.path("productName").asText().contains("S4BULK")) continue;
            matchedGroups++;
            boolean unknown=group.path("currency").asText().equals("USD");
            assertThat(group.path("unit").asText()).isEqualTo(unknown?"未知单位":"箱");
            assertThat(group.path("remainingQty").asInt()).isEqualTo(unknown?0:1505);
            if(unknown) {
                assertThat(group.path("missingFxCount").asInt()).isEqualTo(150);
                assertThat(group.path("knownBaseOrderAmount").isNull()).isTrue();
            }
        }
        assertThat(matchedGroups).isEqualTo(2);
        for (String mode:List.of("OWN","PARTNER","BOTH")) {
            var body=mvc.perform(get(tracking+"/export.csv").session(session).header(HEADER,id)
                .param("displayMode",mode).param("pageSize","1").param("keyword","S4BULK"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
            var records=body.lines().toList();
            assertThat(records.size()).isEqualTo(306);
            assertThat(records.getFirst()).startsWith("\ufeff");
            assertThat(records.getFirst().contains("供应商料号")).isEqualTo(!mode.equals("OWN"));
            assertThat(records.getFirst().contains("物料编码")).isEqualTo(!mode.equals("PARTNER"));
            for(int k=0;k<5;k++) assertThat(records.get(301+k)).contains(totals.get(k).path("billNo").asText());
        }
        var bulk=new ListQueryRequest("purchase-order-tracking","S4BULK","",1,1,"header","lineNo","asc",
            "","","","","","","current","","",true);
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='S3FIX'"));
            var sink=new java.io.OutputStream() {
                int count;
                boolean inCursor;
                public void write(int value) throws java.io.IOException {
                    if (++count==20000) {
                        inCursor=StackWalker.getInstance().walk(frames->frames.anyMatch(frame->
                            frame.getClassName().contains("JdbcTemplate") && frame.getMethodName().equals("query")));
                        throw new java.io.IOException("cursor disconnected");
                    }
                }
            };
            assertThatThrownBy(()->trackingQuery.export(bulk,"BOTH",sink)).isInstanceOf(java.io.UncheckedIOException.class);
            assertThat(sink.inCursor).isTrue();
            assertThat(org.springframework.transaction.support.TransactionSynchronizationManager.hasResource(tenant.getDataSource())).isFalse();
            assertThat(tenant.queryForObject("select 1",Integer.class)).isOne();
        } finally { TenantContext.clear(); }
    }

    @Test void trackingCsvSafety() {
        for (var prefix:List.of(" ","\uFEFF","\u0001","\t","\r\n"))
            for (var formula:List.of("=1","+2","-3","@a"))
                assertThat(com.bld.erp.shared.application.CsvSafety.cell(prefix+formula)).startsWith("\"'");
        assertThat(com.bld.erp.shared.application.CsvSafety.cell(-3)).isEqualTo("\"-3\"");
        assertThat(com.bld.erp.shared.application.CsvSafety.cell("a\"\nb")).isEqualTo("\"a\"\"\nb\"");
    }
}
