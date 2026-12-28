package com.bld.erp;

import com.bld.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpSession;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class DbPerTenantHttpSecurityTest extends HttpSecurityFixture {
    private org.springframework.jdbc.core.JdbcTemplate openProbe(String prefix) throws Exception {
        String code=prefix+UUID.randomUUID().toString().substring(0,8);
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        id=target.get("id").toString();
        raw.update("update tenant_runtime_state set initialized=true");
        platform.update("update sys_account_set set initialized=true where id=?::uuid",id);
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode",code));
        session=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        return raw;
    }

    @Test void transferEditLock() throws Exception {
        var raw=openProbe("CASHLOCK");
        raw.update("insert into md_financial_account(code,name,account_type,audit_status) values ('A','A','CASH','AUDITED'),('B','B','CASH','AUDITED')");
        var ids=raw.queryForList("select id::text from md_financial_account order by code",String.class);
        String draft="/api/cash-transfers/draft";
        String data="""
            {"sourceAccountId":"%s","targetAccountId":"%s","billDate":"%s","amount":1}
            """.formatted(ids.getFirst(),ids.getLast(),java.time.LocalDate.now()).trim();
        var receipt=purchasePost(draft,data,201);
        String bill=receipt.path("billNo").asText();
        String edit=data.substring(0,data.length()-1)+",\"billNo\":\""+bill+"\",\"expectedVersion\":0}";
        String lock="/api/document-locks/cashTransfer/"+bill+"/acquire";
        var holder=platform.queryForMap("insert into sys_user(username,display_name,password_hash) select ?,'锁测试',password_hash from sys_user where username=? returning id,session_generation","lock_"+UUID.randomUUID(),owner);
        var scope=UUID.randomUUID();
        try {
            platform.update("insert into sys_session_account_scope(session_token,user_id,account_set_id,scope_token) values(?,?,?::uuid,?)",scope,holder.get("id"),id,UUID.randomUUID());
            for (int v=0;v<3;v++) {
                String path=switch(v) {
                    case 0 -> draft;
                    case 1 -> "/api/cash-transfers/"+bill+"/audit";
                    default -> "/api/cash-transfers/"+bill+"/reverse";
                };
                String body=v==0?edit:"{\"expectedVersion\":"+v+"}";
                raw.update("""
                    insert into doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at,holder_generation)
                    values ('cashTransfer',?,?,'other','锁测试',now()+interval '1 hour',?)
                    """,bill,holder.get("id"),holder.get("session_generation"));
                var before=raw.queryForMap("select status,version,amount from cash_transfer");
                var facts=raw.queryForList("select * from cash_transfer_fact order by id");
                Runnable unchanged = () -> {
                    assertThat(raw.queryForMap("select status,version,amount from cash_transfer")).isEqualTo(before);
                    assertThat(raw.queryForList("select * from cash_transfer_fact order by id")).isEqualTo(facts);
                };
                purchasePost(path,body,423);
                unchanged.run();
                raw.update("delete from doc_edit_lock where holder_user_id=?",holder.get("id"));
                for (String invalid : List.of("null","99",v+".9",v+".0","\"1.0\"","\"01\"","\"0"+v+"\"",
                        "true","-1","\"9223372036854775808\"",String.valueOf(v-1))) {
                    purchasePost(path,body.replace(":"+v+"}",":"+invalid+"}"),409);
                    unchanged.run();
                }
                if (v>0) {
                    purchasePost(path,"{}",409);
                    unchanged.run();
                    purchasePost(path+"?expectedVersion="+v,body,409);
                    unchanged.run();
                }
                purchasePost(lock,"{}",200);
                assertThat(purchasePost(path,body,v==0?201:200).path("version").asInt()).isEqualTo(v+1);
                assertThat(raw.queryForObject("select count(*) from doc_edit_lock",Integer.class)).isZero();
            }
            concurrentTransfer(draft,edit.replace("\"expectedVersion\":0","\"expectedVersion\":3"),201);
            concurrentTransfer("/api/cash-transfers/"+bill+"/audit","{\"expectedVersion\":4}",200);
            assertThat(raw.queryForObject("select count(*) from cash_transfer_fact where posting_version=5",Integer.class)).isEqualTo(2);
        } finally {
            platform.update("delete from sys_session_account_scope where session_token=?",scope);
            platform.update("delete from sys_user where id=?",holder.get("id"));
        }
    }

    private void concurrentTransfer(String path,String body,int success) throws Exception {
        var gate=new java.util.concurrent.CyclicBarrier(2);
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<Integer> call=()->{
                gate.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
                    .content(body)).andReturn().getResponse().getStatus();
            };
            var results=pool.invokeAll(List.of(call,call),30,java.util.concurrent.TimeUnit.SECONDS);
            assertThat(List.of(results.getFirst().get(),results.getLast().get())).containsExactlyInAnyOrder(success,409);
        }
    }

    private void printGovernance(String sales,org.springframework.jdbc.core.JdbcTemplate raw) throws Exception {
        String root="/api/documents/sales-order/print-templates/";
        String sample="/api/documents/sales-order/print-sample-data";
        String draft=root+"S42/draft";
        String history=root+"S42/revisions";
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        for (String path:List.of(sample,history,"/api/documents/print-templates","/api/documents/sales-order/print-template")) {
            mvc.perform(get(path).session(session)).andExpect(status().isConflict());
            for (String wrong:List.of(" ",UUID.randomUUID().toString()))
                mvc.perform(get(path).session(session).header(HEADER,wrong)).andExpect(status().isConflict());
        }
        mvc.perform(post(root+"clone").session(session).header(HEADER,id).contentType("application/json")
            .content("{\"templateCode\":\"S42\",\"roleCode\":\"NOT_REAL\"}")).andExpect(status().isBadRequest());
        for (int expected:List.of(200,409))
            mvc.perform(post(root+"clone").session(session).header(HEADER,id).contentType("application/json")
                .content("{\"templateCode\":\"S42\"}")).andExpect(status().is(expected));
        mvc.perform(put(root+"BUILTIN_STANDARD/draft").session(session).header(HEADER,id).contentType("application/json")
            .content("{}")).andExpect(status().isBadRequest());
        var nonTrade=mvc.perform(get("/api/documents/stock-transfer/print-sample-data").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        var wrongMode=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(nonTrade).get("layout");
        String transfer="/api/documents/stock-transfer/print-templates/";
        mvc.perform(post(transfer+"clone").session(session).header(HEADER,id).contentType("application/json")
            .content("{\"templateCode\":\"S42\"}")).andExpect(status().isOk());
        mvc.perform(put(transfer+"S42/draft").session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsString(Map.of("expectedVersion",1,"layout",wrongMode.put("codeMode","PARTNER")))))
            .andExpect(status().isBadRequest());
        var response=mvc.perform(get(sample).param("templateCode","S42").param("stage","draft")
            .session(session).header(HEADER,id)).andExpect(status().isOk()).andExpect(jsonPath("$.layout.schemaVersion").value(1))
            .andReturn().getResponse().getContentAsByteArray();
        var layout=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(response).get("layout");
        for (String field:List.of("unknown","width","key","html","margin","nested","duplicate","url","control")) {
            var bad=layout.deepCopy();
            var col=(com.fasterxml.jackson.databind.node.ObjectNode)bad.at("/table/columns/0");
            switch (field) {
                case "unknown" -> bad.put("unexpected",true);
                case "width" -> col.put("widthPct",81);
                case "key" -> col.put("key","redSourceBillNo");
                case "duplicate" -> col.put("key",bad.at("/table/columns/1/key").asText());
                case "html" -> col.put("label","<script>test</script>");
                case "url" -> col.put("label","https://invalid.example");
                case "control" -> col.put("label","A\tB");
                case "margin" -> ((com.fasterxml.jackson.databind.node.ObjectNode)bad.get("page"))
                    .put("size","A5").putArray("marginMm").add(50).add(50).add(50).add(50);
                default -> col.put("unexpected",true);
            }
            mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
                .content(json.writeValueAsString(Map.of("expectedVersion",1,"layout",bad))))
                .andExpect(status().isBadRequest()).andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("script>"))));
        }
        ((com.fasterxml.jackson.databind.node.ObjectNode)layout.at("/table/columns/0")).put("label","定制列");
        ((com.fasterxml.jackson.databind.node.ObjectNode)layout.get("header")).put("companyName","修订抬头");
        var first=(com.fasterxml.jackson.databind.node.ObjectNode)layout.at("/table/columns/0");
        for (String value:List.of("&amp;lt;script&amp;gt;","jav&#x61;script:","&#60;b&#62;","java\nscript:",
                "h t t p :x","https:x","vbscript:x","data:x","file:x","www.example","http&colon;x",
                "foo data:text/html,1","Note\ndata:text/html,1","a d a t a : 1","a file:/etc/passwd",
                "a https:example.com","a mailto:a@b","a ftp:x","a w s s :x","a b l o b:x",
                "ftps:x","data:text/html","blob:x","about:blank","ws:x","wss:x","view-source:x","jar:x",
                "file:/etc","https:example.com","//example","liveScript:x","V b S c R i P t:x","H t T p S:x",
                "F t P S:x","m A i L t O:x","D a T a:x","B l O b:x","a B o U t:x","W s:x","W s S:x",
                "v I e W - S o U r C e:x","J a R:x","F i L e:x","L i V e S c R i P t:x","/ /example",
                "JaVaScRiPt:alert(1)","ftp:x","mailto:x","F T P+X.1-Y:x","&#xZZ;","&#;","&#12bad;",
                "&#1114112;","&#xD800;","&#9999999999999999999;","&unknown;","&"+"amp;".repeat(6)+"quot;")) {
            first.put("label",value);
            mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
                .content(json.writeValueAsString(Map.of("expectedVersion",1,"layout",layout)))).andExpect(status().isBadRequest());
        }
        first.put("label","定制列");
        var width=first.get("widthPct").decimalValue();
        first.put("widthPct",width.add(new java.math.BigDecimal("0.011")));
        mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("expectedVersion",1,"layout",layout)))).andExpect(status().isBadRequest());
        first.put("widthPct",width.add(new java.math.BigDecimal("0.01")));
        var precise=layout.deepCopy();
        ((com.fasterxml.jackson.databind.node.ObjectNode)precise.get("page")).putArray("marginMm")
            .add(new java.math.BigDecimal("1.111")).add(10).add(10).add(10);
        mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("expectedVersion",1,"layout",precise)))).andExpect(status().isBadRequest());
        String safeNote="A &amp; B · IATF 16949:2016 · ISO 9001:2015 · Tel: 0574-88888888 · OE: 31126852991 · AM 09:00 · Screws: M8 · Rows: 10 · Profile: A · Metadata: B · Tel: 0574-8888 · Fax: 0574 · Email: a@b";
        var header=(com.fasterxml.jackson.databind.node.ObjectNode)layout.get("header");
        header.put("headerNote",safeNote);
        header.put("titleOverride","R&D / A & B / &quot; &apos; &nbsp; &#65; &#x42;");
        String valid="{\"expectedVersion\":1,\"layout\":"+layout+"}";
        String exact=valid+" ".repeat(65536-valid.getBytes(java.nio.charset.StandardCharsets.UTF_8).length);
        for (String bad:List.of(exact+" ",valid.replace("\"layout\":","\"expectedVersion\":1,\"layout\":"),
                valid.replace("\"copies\":1","\"copies\":1e999999"),valid.replace("\"copies\":1","\"copies\":-1e999999"),
                valid.replace("\"copies\":1","\"copies\":NaN"),valid.replace("\"copies\":1","\"copies\":Infinity"),
                valid.replace("\"marginMm\":[","\"marginMm\":[1.111,"))) {
            mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
                .content(bad)).andExpect(status().isBadRequest());
        }
        for (String bad:List.of("{}","{\"expectedVersion\":0}")) {
            mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json").content(bad))
                .andExpect(status().isConflict());
            mvc.perform(post(root+"S42/publish").session(session).header(HEADER,id).contentType("application/json").content(bad))
                .andExpect(status().isConflict());
        }
        mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
            .content(exact)).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
        assertThat(raw.queryForObject("""
            SELECT layout_json #>> '{header,headerNote}' FROM sys_print_template_revision
            WHERE template_id=(SELECT id FROM sys_print_template WHERE document_type='sales-order' AND template_code='S42')
              AND status='DRAFT'
            """,String.class)).isEqualTo(safeNote);
        concurrentTransfer(root+"S42/publish","{\"expectedVersion\":2,\"setAsDefault\":true}",200);
        mvc.perform(get(sales).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.layout.header.companyName").value("修订抬头"));
        String scope=" FROM sys_print_template WHERE document_type='sales-order' AND role_code IS NULL";
        String activeVersion="SELECT version"+scope+" AND enabled AND is_default";
        assertThat(raw.queryForObject(activeVersion,Integer.class)).isEqualTo(3);
        assertThat(raw.queryForObject("SELECT count(*)"+scope+" AND enabled AND is_default",Integer.class)).isOne();
        assertThat(raw.queryForObject("""
            SELECT count(*)||':'||count(*) FILTER (WHERE status='PUBLISHED') FROM sys_print_template_revision
            WHERE template_id=(SELECT id FROM sys_print_template WHERE document_type='sales-order' AND template_code='S42')
            """,String.class)).isEqualTo("1:1");
        first.put("label","保留草稿");
        mvc.perform(put(draft).session(session).header(HEADER,id).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("expectedVersion",3,"layout",layout))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.effective").value(true));
        mvc.perform(get(sales).session(session).header(HEADER,id)).andExpect(jsonPath("$.layout.table.columns[0].label").value("定制列"));
        for (String code:List.of("BAD/CODE","A".repeat(65)))
            mvc.perform(put("/api/documents/sales-order/print-template").session(session).header(HEADER,id)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("templateCode",code))))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/documents/sales-order/print-template").session(session).header(HEADER,id)
            .contentType("application/json").content("{\"templateCode\":\"S42\",\"companyName\":\"新抬头\"}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.publishedRevisionNo").value(3)).andExpect(jsonPath("$.draftRevisionNo").value(4));
        mvc.perform(get(history).param("revisionNo","3").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].layout.table.columns[0].label").value("定制列"))
            .andExpect(jsonPath("$[0].layout.header.companyName").value("新抬头"));
        mvc.perform(get(history).param("revisionNo","4").session(session).header(HEADER,id))
            .andExpect(jsonPath("$[0].layout.table.columns[0].label").value("保留草稿"));
        for (String code:List.of("S42","BUILTIN_STANDARD")) {
            for (String suffix:List.of("",",\"expectedVersion\":0"))
                mvc.perform(post(root+"default").session(session).header(HEADER,id).contentType("application/json")
                    .content("{\"templateCode\":\""+code+"\""+suffix+"}")).andExpect(status().isConflict());
        }
        int version=raw.queryForObject(activeVersion,Integer.class);
        concurrentTransfer(root+"default",json.writeValueAsString(Map.of("templateCode","S42","expectedVersion",version)),200);
        String restore=json.writeValueAsString(Map.of("templateCode","BUILTIN_STANDARD","expectedVersion",version+1));
        for (int expected:List.of(200,409))
            mvc.perform(post(root+"default").session(session).header(HEADER,id).contentType("application/json")
                .content(restore)).andExpect(status().is(expected));
        assertThat(raw.queryForObject("SELECT count(*)"+scope+" AND builtin_pointer AND is_default",Integer.class)).isOne();
        assertThat(raw.queryForObject("SELECT count(*)"+scope+" AND enabled AND is_default",Integer.class)).isOne();
        mvc.perform(get("/api/documents/print-templates").session(session).header(HEADER,id))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("\"templateCode\":\"@"))));
        mvc.perform(get(sales).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.template.templateCode").value("BUILTIN_STANDARD"))
            .andExpect(jsonPath("$.layout.header.companyName").isNotEmpty());
        mvc.perform(get(history).session(session).header(HEADER,id)).andExpect(jsonPath("$.length()").value(3));
    }

    private void printV2(org.springframework.jdbc.core.JdbcTemplate raw) throws Exception {
        String base="/api/documents/sales-order/";
        String root=base+"print-templates/";
        String target=root+"V2COPY/";
        var baseUrl=com.bld.erp.reports.application.PrintRegistry.class.getDeclaredMethod("publicBaseUrl",String.class);
        baseUrl.setAccessible(true);
        for (String invalid:List.of("127.1","0177.0.0.1","0x7f000001","2130706433","0.2.3.4","localhost..",
                "a.localhost","example..com","-a.example","example.com.","0x7f.0.0.1","256.1.2.3","01.2.3.4"))
            assertThat(baseUrl.invoke(null,"https://"+invalid)).isEqualTo("");
        for (String valid:List.of("https://erp.example.com/app","http://192.168.1.2:8080"))
            assertThat(baseUrl.invoke(null,valid)).isEqualTo(valid);
        var json=new com.fasterxml.jackson.databind.ObjectMapper();
        var list=mvc.perform(get("/api/documents/print-templates").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        int count=0;
        for (var t:json.readTree(list)) if (t.path("isBuiltin").asBoolean()) count++;
        assertThat(count).isEqualTo(24);
        var clone=mvc.perform(post(root+"clone").session(session).header(HEADER,id).contentType("application/json")
            .content("{\"templateCode\":\"V2COPY\"}")).andExpect(status().isOk()).andReturn().getResponse();
        var l=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(clone.getContentAsByteArray()).get("editLayout");
        l.put("schemaVersion",2);
        var page=l.putObject("page").put("size","CUSTOM").put("orientation","LANDSCAPE").put("widthMm",241)
            .put("heightMm",140).put("preset","DOT_MATRIX").put("copyMode","CARBON_SINGLE").put("copies",1)
            .put("carbonPlacement","RIGHT_VERTICAL").put("carbonText","白联：存根 ｜ 红联：财务 ｜ 黄联：客户回单");
        page.putObject("margins").put("topMm",10).put("bottomMm",10).put("leftMm",10).put("rightMm",10);
        page.putObject("offset").put("xMm",-1.25).put("yMm",2);
        page.putObject("qrCode").put("enabled",true).put("placement","TOP_RIGHT");
        var styles=l.putObject("styles");
        for (String key:List.of("company","title","header","tableHead","tableBody","summary","footer","signature"))
            styles.putObject(key).put("fontId","SONG").put("sizePt",9.5).put("color","#000000").put("bold",true).put("align","left");
        ((com.fasterxml.jackson.databind.node.ObjectNode)l.get("header")).put("columns",3);
        var table=l.putObject("table").put("headMinHeightMm",6).put("rowMinHeightMm",6).put("repeatHead",true)
            .put("fixedRowsPerPage",8).put("overflowMode","WRAP");
        var column=table.putArray("columns").addObject().put("key","qty").put("visible",true).put("label","数量").put("widthMm",221);
        l.putObject("summary").put("showTotalQty",true).put("showPageSubtotal",true).put("showAmountUpper",false).put("showTotalAmount",true);
        l.putObject("footer").put("leftText","备注").put("showPageNumber",true).put("showCopyLabel",true);
        l.remove("signatures");
        var slots=l.putObject("signature").put("placement","PAGE_BOTTOM").put("columns",3).put("gapMm",5)
            .put("visible",true).put("showSeal",true).putArray("slots");
        for (int i=0;i<12;i++) slots.addObject().put("key","custom_"+i).put("label","收货日期")
            .put("visible",true).put("kind","DATE").put("lineWidthMm",30);
        for (var bad:List.of(column.deepCopy().put("widthMm",221.01),column.deepCopy().put("unknown",1),
                column.deepCopy().put("label","https://invalid.example"),column.deepCopy().put("label","x".repeat(65537)))) {
            var copy=l.deepCopy();
            ((com.fasterxml.jackson.databind.node.ArrayNode)copy.at("/table/columns")).set(0,bad);
            saveV2(target,copy,1,400);
        }
        var company=(com.fasterxml.jackson.databind.node.ObjectNode)styles.get("company");
        company.put("color","red");
        saveV2(target,l,1,400);
        company.put("color","#ffffff");
        l.put("codeMode","OWN");
        column.put("key","partnerCode");
        saveV2(target,l,1,400);
        column.put("key","qty");
        var slot=(com.fasterxml.jackson.databind.node.ObjectNode)slots.get(1);
        slot.put("key","custom_0");
        saveV2(target,l,1,400);
        slot.put("key","custom_1");
        slots.add(slot.deepCopy().put("key","custom_12"));
        saveV2(target,l,1,400);
        slots.remove(12);
        column.put("label","Screws: M6");
        ((com.fasterxml.jackson.databind.node.ObjectNode)l.get("footer")).put("leftText","A &amp; B");
        saveV2(target,l,1,200);
        mvc.perform(get(base+"print-sample-data").param("stage","draft").param("templateCode","V2COPY").session(session).header(HEADER,id))
            .andExpect(jsonPath("$.layout.footer.leftText").value("A &amp; B"))
            .andExpect(jsonPath("$.layout.table.columns[0].label").value("Screws: M6"));
        String old="{\"templateCode\":\"V2COPY\"}";
        mvc.perform(put(base+"print-template").session(session).header(HEADER,id).contentType("application/json").content(old))
            .andExpect(status().isConflict());
        actionV2(target+"publish",2,",\"setAsDefault\":true",200);
        mvc.perform(get(base+"PRINT-S/print.html").session(session).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(base+"PRINT-S/print.pdf").session(session).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(base+"PRINT-S/print-data").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.layout.page.qrCode.enabled").value(true)).andExpect(jsonPath("$.template.paperSize").value("CUSTOM"))
            .andExpect(jsonPath("$.template.marginLeftMm").value("10"));
        actionV2(target+"archive",3,"",409);
        actionV2(root+"BUILTIN_STANDARD/archive",1,"",400);
        actionV2(root+"BUILTIN_STANDARD/rename",1,",\"templateName\":\"X\"",400);
        mvc.perform(post(target+"rename").session(session).header(HEADER,UUID.randomUUID()).contentType("application/json")
            .content("{}")).andExpect(status().isConflict());
        actionV2(root+"builtin_standard/rename",1,",\"templateName\":\"X\"",400);
        for (String invalid:List.of("  ","A\\nB","X\\n","A\\rB"))
            actionV2(target+"rename",3,",\"templateName\":\""+invalid+"\"",400);
        mvc.perform(post(target+"archive").session(session).header(HEADER,UUID.randomUUID()).contentType("application/json")
            .content("{\"expectedVersion\":3}")).andExpect(status().isConflict());
        concurrentTransfer(target+"rename","{\"expectedVersion\":3,\"templateName\":\"签收\"}",200);
        actionV2(target+"rename",3,",\"templateName\":\"过期\"",409);
        page.remove(List.of("carbonText","carbonPlacement"));
        page.put("copyMode","PLAIN_MULTI").put("copies",2).put("heightMm",93).putArray("copyLabels").add("包装联").add("核对联");
        saveV2(target,l,4,200);
        actionV2(target+"publish",5,"",200);
        mvc.perform(put(base+"print-template").session(session).header(HEADER,id).contentType("application/json").content(old))
            .andExpect(status().isConflict());
        actionV2(root+"default",6,",\"templateCode\":\"BUILTIN_STANDARD\"",200);
        actionV2(target+"archive",6,"",409);
        actionV2(target+"archive",7,"",200);
        assertThat(raw.queryForObject("SELECT count(*) FROM sys_print_template WHERE template_code='V2COPY' AND archived_at IS NOT NULL AND NOT enabled AND NOT is_default AND template_name='签收'",Integer.class)).isOne();
        for (int no:List.of(1,2))
            mvc.perform(get(target+"revisions").param("revisionNo",String.valueOf(no)).session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].schemaVersion").value(2))
                .andExpect(jsonPath("$[0].layout.schemaVersion").value(2))
                .andExpect(jsonPath("$[0].layout.page.heightMm").value(no==1?140:93));
        mvc.perform(get("/api/documents/print-templates").session(session).header(HEADER,id))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("V2COPY"))));
        mvc.perform(post(root+"clone").session(session).header(HEADER,id).contentType("application/json")
            .content("{\"templateCode\":\"NEWCOPY\",\"sourceTemplateCode\":\"V2COPY\"}")).andExpect(status().isNotFound());
        mvc.perform(post(root+"clone").session(session).header(HEADER,id).contentType("application/json").content(old))
            .andExpect(status().isConflict());
        mvc.perform(put(base+"print-template").session(session).header(HEADER,id).contentType("application/json").content(old))
            .andExpect(status().isConflict());
        actionV2(root+"default",8,",\"templateCode\":\"V2COPY\"",404);
        actionV2(target+"archive",8,"",404);
        saveV2(target,l,8,404);
        actionV2(target+"rename",8,",\"templateName\":\"X\"",404);
    }

    private void saveV2(String target,Object layout,int version,int expected) throws Exception {
        mvc.perform(put(target+"draft").session(session).header(HEADER,id).contentType("application/json")
            .content(new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of("layout",layout,"expectedVersion",version))))
            .andExpect(status().is(expected));
    }

    private void actionV2(String path,int version,String extra,int expected) throws Exception {
        mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json")
            .content("{\"expectedVersion\":"+version+extra+"}")).andExpect(status().is(expected));
    }

    private void tracePrinting(org.springframework.jdbc.core.JdbcTemplate raw) throws Exception {
        raw.execute("""
            insert into md_unit(code,name) values ('S44','试件');
            insert into md_product_category(code,name) values ('S44','试验类别');
            insert into md_product(code,name,unit,unit_id,product_category_id)
             select 'S44','主档已改名',u.name,u.id,c.id from md_unit u,md_product_category c where u.code='S44' and c.code='S44';
            insert into md_supplier(code,name) values ('S44','当前供应商');
            insert into md_warehouse(code,name) values ('S44','当前仓库');
            insert into md_production_department(code,name) values ('S44','车间');
            insert into prod_bom(code,product_id) select 'S44',id from md_product where code='S44';
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,product_name_snapshot)
             select 'P44',b.id,b.product_id,w.id,2.125,'历史物料' from prod_bom b,md_warehouse w where b.code='S44' and w.code='S44';
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no,planned_qty)
             select id,1,bom_id,product_id,warehouse_id,'044','历史物料','B44',1,planned_qty from production_plan where bill_no='P44';
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,product_name_snapshot)
             select 'T44',bom_id,product_id,warehouse_id,planned_qty,'历史物料' from production_plan where bill_no='P44';
            insert into production_material_issue(bill_no,task_id) select 'I44',id from production_task where bill_no='T44';
            insert into production_material_issue_line(issue_id,line_no,product_id,warehouse_id,qty,heat_lot_no)
             select i.id,1,t.product_id,t.warehouse_id,2,'000145' from production_material_issue i join production_task t on t.id=i.task_id where i.bill_no='I44';
            insert into production_completion(bill_no,task_id,qty,mold_no) select 'C44',id,1,'000246' from production_task where bill_no='T44';
            insert into production_completion_line(completion_id,line_no,product_id,warehouse_id,qty)
             select c.id,1,t.product_id,t.warehouse_id,1 from production_completion c join production_task t on t.id=c.task_id where c.bill_no='C44';
            insert into production_material_scrap(bill_no,bill_date,source_issue_id,workshop_id,workshop_code_snapshot,workshop_name_snapshot)
             select 'S44',current_date,i.id,d.id,d.code,d.name from production_material_issue i,md_production_department d where i.bill_no='I44' and d.code='S44';
            insert into production_material_scrap_line(scrap_id,line_no,source_issue_line_id,product_id,product_code_snapshot,product_name_snapshot,product_unit_snapshot,source_warehouse_id,source_warehouse_code_snapshot,issue_qty_snapshot,available_scrap_qty_snapshot,scrap_qty)
             select b.id,1,l.id,l.product_id,'044','历史物料','件',l.warehouse_id,'S44',2,2,1 from production_material_scrap b join production_material_issue_line l on l.issue_id=b.source_issue_id where b.bill_no='S44';
            insert into outsourcing_work_order(bill_no,supplier_id,supplier_name_snapshot) select 'W44',id,'旧供应商' from md_supplier where code='S44';
            insert into outsourcing_work_order_line(work_order_id,line_no,product_id,product_code_snapshot,product_name_snapshot,qty,warehouse_id)
             select b.id,1,t.product_id,'044','历史物料',2.125,t.warehouse_id from outsourcing_work_order b,production_task t where b.bill_no='W44' and t.bill_no='T44';
            insert into outsourcing_material_issue(bill_no,supplier_id,supplier_name_snapshot,source_work_order_id,source_work_order_no)
             select 'M44',supplier_id,supplier_name_snapshot,id,bill_no from outsourcing_work_order where bill_no='W44';
            insert into outsourcing_material_issue_line(issue_id,line_no,product_id,product_code_snapshot,product_name_snapshot,qty,warehouse_id)
             select b.id,1,t.product_id,'044','历史物料',2.125,t.warehouse_id from outsourcing_material_issue b,production_task t where b.bill_no='M44' and t.bill_no='T44';
            insert into outsourcing_receipt(bill_no,supplier_id,supplier_name_snapshot,source_work_order_id,source_work_order_no)
             select 'R44',supplier_id,supplier_name_snapshot,id,bill_no from outsourcing_work_order where bill_no='W44';
            insert into outsourcing_receipt_line(receipt_id,line_no,product_id,product_code_snapshot,product_name_snapshot,qty,warehouse_id)
             select b.id,1,t.product_id,'044','历史物料',2.125,t.warehouse_id from outsourcing_receipt b,production_task t where b.bill_no='R44' and t.bill_no='T44';
            insert into outsourcing_return(bill_no,supplier_id,supplier_name_snapshot,source_receipt_id,source_receipt_no)
             select 'B44',supplier_id,supplier_name_snapshot,id,bill_no from outsourcing_receipt where bill_no='R44';
            insert into outsourcing_return_line(return_id,line_no,product_id,product_code_snapshot,product_name_snapshot,qty,warehouse_id)
             select b.id,1,t.product_id,'044','历史物料',2.125,t.warehouse_id from outsourcing_return b,production_task t where b.bill_no='B44' and t.bill_no='T44';
            insert into outsourcing_scrap(bill_no,supplier_id,supplier_name_snapshot,source_receipt_id,source_receipt_no)
             select 'D44',supplier_id,supplier_name_snapshot,id,bill_no from outsourcing_receipt where bill_no='R44';
            insert into outsourcing_scrap_line(scrap_id,line_no,product_id,product_code_snapshot,product_name_snapshot,qty,warehouse_id)
             select b.id,1,t.product_id,'044','历史物料',2.125,t.warehouse_id from outsourcing_scrap b,production_task t where b.bill_no='D44' and t.bill_no='T44';
            """);
        for (var item : Map.of("production-plan","P44","production-task","T44","material-scrap","S44",
                "outsourcing-work-order","W44","outsourcing-material-issue","M44","outsourcing-receipt","R44",
                "outsourcing-return","B44","outsourcing-scrap","D44").entrySet()) {
            String path="/api/documents/"+item.getKey()+"/"+item.getValue()+"/";
            mvc.perform(get(path+"print-data").session(session)).andExpect(status().isConflict());
            mvc.perform(get(path+"print-data").session(session).header(HEADER,id).param("displayMode","PARTNER"))
                .andExpect(status().isBadRequest());
            mvc.perform(get(path+"print-data").session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.header.billNo").value(item.getValue()))
                .andExpect(jsonPath("$.lines[0].productName").value("历史物料"))
                .andExpect(jsonPath("$.lines[0].spec").value("历史未留存"))
                .andExpect(jsonPath("$.lines[0].qty").value(item.getKey().equals("material-scrap") ? "1.0000" : "2.1250"))
                .andExpect(jsonPath("$.template.templateCode").value("BUILTIN_STANDARD"));
        }
        String issue="/api/documents/material-issue/I44/";
        String completion="/api/documents/product-in/C44/";
        mvc.perform(get(issue+"print-data").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.lines[0].heatLotNo").value("000145"));
        mvc.perform(get(completion+"print-data").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.header.moldNo").value("000246"));
        raw.update("update production_material_issue_line set heat_lot_no='=145' where heat_lot_no='000145'");
        raw.update("update production_completion set mold_no='=246' where bill_no='C44'");
        for (String path : List.of(issue,completion))
            mvc.perform(get(path+"export.csv").session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString(path.equals(issue) ? "'=145" : "'=246")));
    }

    @Test void printRoleScope() throws Exception {
        String list="/api/documents/print-templates";
        String config="/api/documents/sales-order/print-template";
        mvc.perform(get(list)).andExpect(status().isUnauthorized());
        String roles="/api/system/print-template-roles";
        String options="/api/system/print-template-role-options";
        mvc.perform(get(roles)).andExpect(status().isUnauthorized());
        String capabilities="/api/documents/print-capabilities";
        mvc.perform(get(capabilities)).andExpect(status().isUnauthorized());
        var raw=openProbe("PRINTROLE");
        mvc.perform(get(capabilities).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(24))
            .andExpect(jsonPath("$[*].documentType").value(org.hamcrest.Matchers.containsInAnyOrder(
                "sales-quote","sales-order","delivery-notice","sales-out","sales-return",
                "purchase-requisition","purchase-order","purchase-in","purchase-return",
                "other-stock-in","other-stock-out","stock-transfer","stock-count-loss",
                "material-issue","material-return","product-in","production-plan","production-task","material-scrap",
                "outsourcing-work-order","outsourcing-material-issue","outsourcing-receipt","outsourcing-return","outsourcing-scrap")))
            .andExpect(jsonPath("$[0].headerFields").isNotEmpty()).andExpect(jsonPath("$[0].lineColumns").isNotEmpty())
            .andExpect(jsonPath("$[0].summaryFields").isNotEmpty())
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("purchase-plan"))));
        for (String type:List.of("stock-count","stock-count-gain","bom")) {
            mvc.perform(get("/api/documents/"+type+"/print-template").session(session).header(HEADER,id)).andExpect(status().isBadRequest());
            mvc.perform(get("/api/documents/"+type+"/X/print-data").session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/documents/sales-order/MISSING/print-data").session(session).header(HEADER,id)).andExpect(status().isNotFound());
        raw.update("insert into md_customer(code,name) values ('PRINT-C','当前客户')");
        raw.update("insert into sales_order(bill_no,customer_id,bill_date) select 'PRINT-S',id,current_date from md_customer where code='PRINT-C'");
        String sales="/api/documents/sales-order/PRINT-S/print-data";
        mvc.perform(get(sales).session(session)).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
        for (String expected:List.of(" ",UUID.randomUUID().toString()))
            mvc.perform(get(sales).session(session).header(HEADER,expected)).andExpect(status().isConflict())
                .andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(get(sales).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.header.billNo").value("PRINT-S"));
        for (String type : List.of("sales-order","purchase-order","sales-out","purchase-in","material-issue","product-in")) {
            mvc.perform(get("/api/documents/"+type+"/print-sample-data").param("templateCode","STANDARD")
                .session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.template.footerNote").value("本单据由 BLD ERP 生成，请按公司制度完成签字、盖章与归档。"))
                .andExpect(jsonPath("$.layout.footer.footerNote").value("本单据由 BLD ERP 生成，请按公司制度完成签字、盖章与归档。"));
        }
        tracePrinting(raw);
        printGovernance(sales,raw);
        printV2(raw);
        mvc.perform(get(sales).param("displayMode","INVALID").session(session).header(HEADER,id))
            .andExpect(status().isBadRequest());
        for (String type:List.of("cash-transfer","purchase-plan"))
            mvc.perform(get("/api/documents/"+type+"/X/print-data").session(session).header(HEADER,id))
                .andExpect(status().isBadRequest());
        for (String mode:List.of("PARTNER","BOTH"))
            mvc.perform(get("/api/documents/stock-transfer/MISSING/print-data").param("displayMode",mode)
                .session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        raw.update("insert into stock_count_loss(bill_no,bill_date,status) values ('LOSS',current_date,'VOID')");
        mvc.perform(get("/api/documents/stock-count-loss/LOSS/print-data").session(session).header(HEADER,id)).andExpect(status().isConflict());
        raw.update("update stock_count_loss set status='DRAFT' where bill_no='LOSS'");
        String accountName=platform.queryForObject("select name from sys_account_set where id=?::uuid",String.class,id);
        mvc.perform(get("/api/documents/stock-count-loss/LOSS/print-data").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.template.companyName").value(accountName));
        mvc.perform(get("/api/documents/stock-count-loss/LOSS/print.html").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(content().string(org.hamcrest.Matchers.containsString(accountName)))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("博莱德机械测试账套"))));
        for (String company:List.of(accountName,"自定义打印抬头")) {
            if (!company.equals(accountName))
                mvc.perform(put("/api/documents/stock-count-loss/print-template").session(session).header(HEADER,id)
                    .contentType("application/json").content(new com.fasterxml.jackson.databind.ObjectMapper()
                        .writeValueAsString(Map.of("companyName",company)))).andExpect(status().isOk());
            byte[] bytes=mvc.perform(get("/api/documents/stock-count-loss/LOSS/print.pdf").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
            assertThat(new String(bytes,java.nio.charset.StandardCharsets.ISO_8859_1)).contains(
                HexFormat.of().withUpperCase().formatHex(company.getBytes(java.nio.charset.StandardCharsets.UTF_16BE)));
        }
        for (String type:List.of("purchase-requisition","material-return")) {
            String path="/api/documents/"+type+"/print-template";
            mvc.perform(put(path).session(session).header(HEADER,id).contentType("application/json").content("{}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.companyName").value(""));
            mvc.perform(get(path).session(session).header(HEADER,id)).andExpect(status().isOk()).andExpect(jsonPath("$.companyName").value(""));
        }
        mvc.perform(get("/api/documents/material-return/print-template").session(session))
            .andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(put("/api/documents/purchase-plan/print-template").session(session).header(HEADER,id)
            .contentType("application/json").content("{}")).andExpect(status().isGone());
        String account=id;
        String grant="update sys_user_account_set set role_id=(select id from sys_role where code=?) where account_set_id=?::uuid";
        String permission="system.print_template.manage";
        String toggle="update sys_permission set enabled=? where permission_code=? and role_id=(select id from sys_role where code='ADMIN')";
        var adminEnabled=platform.queryForObject("select enabled from sys_permission where permission_code=? and role_id=(select id from sys_role where code='ADMIN')",Boolean.class,permission);
        platform.update("insert into sys_role(code,name) values ('PRINT_QA','打印管理'),('SALES','销售')");
        try {
            platform.update("insert into sys_permission(role_id,permission_code,enabled) select id,?,true from sys_role where code='PRINT_QA'",permission);
            platform.update(grant,"PRINT_QA",id);
            for (String type : List.of("production-plan","production-task","material-scrap","outsourcing-work-order",
                    "outsourcing-material-issue","outsourcing-receipt","outsourcing-return","outsourcing-scrap"))
                mvc.perform(get("/api/documents/"+type+"/X/print-data").session(session).header(HEADER,id))
                    .andExpect(status().isForbidden());
            mvc.perform(get("/api/documents/sales-order/print-sample-data").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("PRINT-S"))));
            mvc.perform(get(sales).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(post("/api/documents/sales-order/print-templates/clone").session(session).header(HEADER,id)
                .contentType("application/json").content("{\"templateCode\":\"PRIVATE_DRAFT\"}")).andExpect(status().isOk());
            platform.update("insert into sys_role(code,name,enabled) values ('PRINT_DISABLED','停用',false)");
            for (String endpoint:List.of(roles,options,list)) {
                mvc.perform(get(endpoint).session(session)).andExpect(status().is(endpoint.equals(list) ? 409 : 200));
                mvc.perform(get(endpoint).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict());
            }
            mvc.perform(get(roles).session(session).header(HEADER,id))
                .andExpect(jsonPath("$").value(org.hamcrest.Matchers.not(org.hamcrest.Matchers.hasItem("PRINT_DISABLED"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$").value(org.hamcrest.Matchers.hasItem("SALES")));
            var enabledRoles=platform.queryForList("select code,name from sys_role where enabled order by code");
            mvc.perform(get(options).session(session).header(HEADER,id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").value(org.hamcrest.Matchers.equalTo(enabledRoles)));
            for (String role:List.of("ADMIN","SALES")) {
                var body="""
                    {"templateCode":"QA%s","templateName":"测试","roleCode":"%s","isDefault":true}
                    """.formatted(role,role);
                mvc.perform(put(config).session(session).header(HEADER,id).contentType("application/json").content(body))
                    .andExpect(status().isOk());
            }
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.containsString("QAADMIN")))
                .andExpect(content().string(org.hamcrest.Matchers.containsString("QASALES")));
            platform.update(grant,"SALES",id);
            for (String action:List.of("rename","archive"))
                actionV2("/api/documents/sales-order/print-templates/S42/"+action,1,"",403);
            mvc.perform(get("/api/documents/sales-order/print-templates/S42/revisions").session(session).header(HEADER,id))
                .andExpect(status().isForbidden());
            mvc.perform(get(capabilities).session(session).header(HEADER,id)).andExpect(jsonPath("$[0].canRead").value(false))
                .andExpect(jsonPath("$[0].canManage").value(false));
            mvc.perform(get(config).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get("/api/documents/sales-order/MISSING/print-data").session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(put(config).session(session).header(HEADER,id).contentType("application/json").content("{}"))
                .andExpect(status().isForbidden());
            platform.update("insert into sys_permission(role_id,permission_code,enabled) select id,'sales.order.read',true from sys_role where code='SALES'");
            mvc.perform(get(roles).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(options).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("QAADMIN"))));
            mvc.perform(get(config).session(session).header(HEADER,id)).andExpect(jsonPath("$.templateCode").value("QASALES"));
            mvc.perform(get(sales).session(session).header(HEADER,id)).andExpect(jsonPath("$.template.templateCode").value("QASALES"));
            mvc.perform(get(sales).param("stage","draft").session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(config).param("roleCode","ADMIN").session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(content().string(
                org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("PRIVATE_DRAFT"))));
            platform.update(grant,"ADMIN",id);
            platform.update(toggle,false,permission);
            mvc.perform(get(roles).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("QASALES"))));
            platform.update("update sys_user_account_set set enabled=false where account_set_id=?::uuid",id);
            mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().is4xxClientError());
        } finally {
            platform.update(toggle,adminEnabled,permission);
            platform.update(grant,"ADMIN",account);
            platform.update("update sys_user_account_set set enabled=true where account_set_id=?::uuid",account);
            platform.update("delete from sys_permission where role_id in (select id from sys_role where code in ('PRINT_QA','SALES'))");
            platform.update("delete from sys_role where code in ('PRINT_QA','SALES','PRINT_DISABLED')");
        }
        openProbe("PRINTOTHER");
        mvc.perform(get(list).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("QASALES"))));
    }

    private org.springframework.test.web.servlet.ResultActions rename(String code, String target, long version,
            String name, String header) throws Exception {
        var request = patch("/api/system/account-sets/"+code+"/name").session(session)
            .contentType("application/json").content(new com.fasterxml.jackson.databind.ObjectMapper()
                .writeValueAsString(Map.of("expectedAccountSetId",target,"expectedVersion",version,"name",name)));
        if (header != null) request.header(HEADER,header);
        return mvc.perform(request);
    }

    @Test void renameContract() throws Exception {
        String identity = """
            SELECT code,database_name,a.database_id,route_version,c.runtime_username
            FROM sys_account_set a JOIN sys_account_set_db_credential c ON c.account_set_id=a.id
            WHERE a.id=?::uuid
            """;
        var route = platform.queryForMap(identity,id);
        long v=platform.queryForObject("SELECT version FROM sys_account_set WHERE id=?::uuid",Long.class,id);
        String old=platform.queryForObject("SELECT name FROM sys_account_set WHERE id=?::uuid",String.class,id);
        String wrong=UUID.randomUUID().toString();
        rename("FIRST",id,v,"x",null).andExpect(status().isConflict());
        rename("FIRST",id,v,"x",wrong).andExpect(status().isConflict());
        rename("FIRST",wrong,v,"x",id).andExpect(status().isConflict());
        rename("FIRST",id,v,"   ",id).andExpect(status().isBadRequest());
        rename("FIRST",id,v,"名".repeat(201),id).andExpect(status().isBadRequest());
        mvc.perform(get("/api/system/navigation").session(session))
            .andExpect(status().isOk()).andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("快捷应用"))));
        String path="/api/system/account-sets";
        try {
            rename("FIRST",id,v,"  新名称 ",id).andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value((int)v+1)).andExpect(jsonPath("$.name").value("新名称"));
            rename("FIRST",id,v,"x",id).andExpect(status().isConflict());
            rename("FIRST",id,v+1," 新名称 ",id).andExpect(status().isOk()).andExpect(jsonPath("$.version").value((int)v+1));
            mvc.perform(get(path+"/manage").session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.accountSets[?(@.code=='FIRST')].version").value(org.hamcrest.Matchers.hasItem((int)v+1)));
            mvc.perform(get(path).session(session)).andExpect(jsonPath("$.current.name").value("新名称"))
                .andExpect(jsonPath("$.accountSets[?(@.code=='FIRST')].name").value(org.hamcrest.Matchers.hasItem("新名称")));
            mvc.perform(get("/api/system/session").session(session)).andExpect(jsonPath("$.tenant.name").value("新名称"));
            var choices=mvc.perform(get(path)).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
            boolean seen=false;
            for (var item : new com.fasterxml.jackson.databind.ObjectMapper().readTree(choices).get("accountSets")) {
                assertThat(item.size()).isEqualTo(2);
                if (item.path("code").asText().equals("FIRST")) {
                    seen=true;
                    assertThat(item.path("name").asText()).isEqualTo("新名称");
                }
            }
            assertThat(seen).isTrue();
            assertThat(platform.queryForMap(identity,id)).isEqualTo(route);
            assertThat(platform.queryForList("""
                SELECT before_state->>'displayName' AS old,after_state->>'displayName' AS new
                FROM sys_platform_operation_log WHERE action_code='UPDATE_ACCOUNT_SET_NAME' AND target_id=?::uuid
                """,id)).containsExactly(Map.of("old",old,"new","新名称"));
            org.mockito.Mockito.doThrow(new IllegalStateException("audit unavailable"))
                .when(audit).logPlatform(org.mockito.ArgumentMatchers.any());
            rename("FIRST",id,v+1,"拒绝",id).andExpect(status().is5xxServerError());
            assertThat(platform.queryForMap("SELECT name,version FROM sys_account_set WHERE id=?::uuid",id))
                .containsEntry("name","新名称").containsEntry("version",v+1);
        } finally { platform.update("UPDATE sys_account_set SET name=? WHERE id=?::uuid",old,id); }
    }

    @Test void renameTargetGuards() throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,"RNTEST");
        String other=target.get("id").toString();
        long v=((Number)target.get("version")).longValue();
        String grant="UPDATE sys_user_account_set SET enabled=? WHERE account_set_id=?::uuid";
        platform.update(grant,false,other);
        try { rename("RNTEST",other,v,"x",id).andExpect(status().isForbidden()); }
        finally { platform.update(grant,true,other); }
        var job=UUID.randomUUID();
        platform.update("INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,phase) VALUES (?,?,?::uuid,'BACKUP','PENDING')",
            job,job.toString(),other);
        try {
            rename("RNTEST",other,v,"x",id).andExpect(status().isConflict());
            platform.update("UPDATE sys_account_set_job SET status='RUNNING' WHERE id=?",job);
            rename("RNTEST",other,v,"x",id).andExpect(status().isConflict());
        } finally { platform.update("DELETE FROM sys_account_set_job WHERE id=?",job); }
        platform.update("UPDATE sys_account_set SET status='FAILED',enabled=false WHERE id=?::uuid",other);
        rename("RNTEST",other,v,"x",id).andExpect(status().isConflict());
        platform.update("UPDATE sys_account_set SET status='DISABLED' WHERE id=?::uuid",other);
        rename("RNTEST",other,v,"x",id).andExpect(status().isOk());
        var roles="UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE account_set_id=?::uuid AND user_id=(SELECT id FROM sys_user WHERE username=?)";
        platform.update(roles,"WAREHOUSE",id,owner);
        try {
            rename("RNTEST",other,v+1,"y",id).andExpect(status().isForbidden());
            mvc.perform(post("/api/system/account-sets/current/repair-locked-initialization").session(session)
                .header(HEADER,id).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        } finally { platform.update(roles,"ADMIN",id,owner); }
    }

    @Test void wrongAndAbsentAccount() throws Exception {
        var path="/api/sales-outs/X/audit";
        mvc.perform(post(path).session(session).header(HEADER,UUID.randomUUID())).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(post(path).session(session)).andExpect(status().isConflict());
    }

    @Test void sanitizedErrors() throws Exception {
        mvc.perform(get("/api/missing-path").session(session)).andExpect(status().isNotFound())
            .andExpect(content().json("{\"status\":404,\"message\":\"资源不存在\"}",true));
        mvc.perform(get("/api/test-failure").session(session)).andExpect(status().isInternalServerError())
            .andExpect(content().json("{\"status\":500,\"message\":\"服务暂时不可用\"}",true));
    }

    @Test void backupRequiresExplicitTarget() throws Exception {
        mvc.perform(post("/api/system/account-sets/current/backups").session(session).header(HEADER,id)
            .contentType("application/json").content("{}")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/system/session").session(session)).andExpect(status().isOk())
            .andExpect(jsonPath("$.platformRoleCode").value("ADMIN")).andExpect(jsonPath("$.isPlatformAdmin").value(true));
    }

    @Test void platformAuthorization() throws Exception {
        var sql="UPDATE sys_user_role SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE user_id=(SELECT id FROM sys_user WHERE username=?)";
        try {
            platform.update(sql,"WAREHOUSE",owner);
            rename("FIRST",id,0,"x",id).andExpect(status().isForbidden());
            mvc.perform(get("/api/system/backup-location").session(session)).andExpect(status().isForbidden());
        } finally { platform.update(sql,"ADMIN",owner); }
        var raw = openProbe("PLATFORM");
        raw.update("update tenant_runtime_state set initialized=false");
        var target = "{\"expectedAccountSetId\":\"" + id + "\"}";
        var clear = "{\"clearBusinessData\":true," + target.substring(1);
        var reset = "/api/system/account-sets/current/initialize";
        var activate = "/api/system/account-sets/current/inventory-activation";
        var role = "update sys_user_account_set set role_id=(select id from sys_role where code=?) "
            + "where account_set_id=?::uuid and user_id=(select id from sys_user where username=?)";
        try {
            platform.update(sql,"MEMBER",owner);
            for (String tenantRole : List.of("ADMIN","WAREHOUSE")) {
                platform.update(role,tenantRole,id,owner);
                mvc.perform(get("/api/system/session").session(session)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.platformRoleCode").value("MEMBER"))
                    .andExpect(jsonPath("$.user.roleCode").value(tenantRole));
                purchasePost(reset,target,403);
                purchasePost(reset,clear,403);
                purchasePost(activate,target,403);
                assertThat(raw.queryForObject("select initialized from tenant_runtime_state",Boolean.class)).isFalse();
            }
        } finally {
            platform.update(role,"ADMIN",id,owner);
            platform.update(sql,"ADMIN",owner);
        }
        purchasePost(reset,clear,200);
        assertThat(raw.queryForObject("select initialized from tenant_runtime_state",Boolean.class)).isTrue();
        try {
            platform.update(sql,"MEMBER",owner);
            purchasePost(activate,target,403);
            assertThat(raw.queryForObject("select inventory_opening_locked from tenant_runtime_state",Boolean.class)).isFalse();
        } finally { platform.update(sql,"ADMIN",owner); }
        purchasePost(activate,target,200);
        assertThat(raw.queryForObject("select inventory_opening_locked from tenant_runtime_state",Boolean.class)).isTrue();
    }

    @Test void catalogAndLifecycleLogs() throws Exception {
        var catalog=mvc.perform(get("/api/system/role-permissions").session(session)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(catalog).contains("finance.cash_transfer.audit","document.date.backdate","允许选择本日之前单据日期").doesNotContain("应收应付");
        var logs=mvc.perform(get("/api/system/operation-logs?scope=platform").session(session)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(logs).contains("CREATE_ACCOUNT_SET","FIRST",owner);
    }

    @Test void disableEnableClearsLocksAndConflicts() throws Exception {
        var row=NativeFixture.create(lifecycle,platform,owner,"XREV");
        try {
            TenantContext.setTenant(row);
            tenant.update("""
                INSERT INTO doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at)
                VALUES ('salesOut','X',gen_random_uuid(),'x','x',now()+interval '1 hour')
                """);
        } finally { TenantContext.clear(); }
        var path="/api/system/account-sets/XREV/enabled";
        var job=UUID.randomUUID();
        platform.update("""
            INSERT INTO sys_account_set_job(id,request_id,account_set_id,job_type,phase)
            VALUES (?,?,?::uuid,'BACKUP','PENDING')
            """,job,job.toString(),row.get("id"));
        try {
            mvc.perform(patch(path).session(session).contentType("application/json").content("{\"enabled\":false}"))
                .andExpect(status().isConflict());
        } finally { platform.update("DELETE FROM sys_account_set_job WHERE id=?",job); }
        mvc.perform(patch("/api/system/account-sets/MISSING/enabled").session(session)
            .contentType("application/json").content("{\"enabled\":true}")).andExpect(status().isNotFound());
        for (boolean enabled : new boolean[]{false,true}) {
            mvc.perform(patch(path).session(session).contentType("application/json").content("{\"enabled\":"+enabled+"}")).andExpect(status().isOk());
        }
        mvc.perform(patch(path).session(session).contentType("application/json").content("{\"enabled\":true}"))
            .andExpect(status().isConflict());
        try {
            TenantContext.setTenant(platform.queryForMap(AccountSetView.SELECT+" FROM sys_account_set a WHERE code='XREV'"));
            assertThat(tenant.queryForObject("SELECT count(*) FROM doc_edit_lock",Integer.class)).isZero();
        } finally { TenantContext.clear(); }
    }

    @Test void costRequiresAccount() throws Exception {
        mvc.perform(get("/api/master-data/tube-sheet-costing/cards").session(session))
            .andExpect(status().isConflict());
    }

    @Test void productGrantsAndStreamDeadline() {
        assertThat(platform.queryForObject("""
            SELECT count(*) FROM sys_permission p JOIN sys_role r ON p.role_id=r.id
            JOIN sys_permission_catalog c USING(permission_code)
            WHERE r.builtin_kind='ADMIN' AND p.enabled AND c.enabled AND permission_code LIKE 'master.product.%'
            """,Integer.class)).isEqualTo(4);
        var request=new org.springframework.mock.web.MockHttpServletRequest("GET","/api/collaboration/stream");
        var handler=context.getBean(com.bld.erp.shared.api.ResponseStatusExceptionHandler.class);
        assertThat(handler.asyncTimeout(request).getStatusCode().value()).isEqualTo(200);
        assertThat(handler.asyncTimeout(request).getBody()).isNull();
        var stream=new org.springframework.mock.web.MockHttpServletResponse();
        stream.setContentType("text/event-stream;charset=UTF-8");
        stream.setCommitted(true);
        assertThat(handler.unexpected(new org.springframework.http.converter.HttpMessageNotWritableException("断开的流"),stream)).isNull();
        request.setRequestURI("/api/unrelated");
        assertThat(handler.asyncTimeout(request).getStatusCode().value()).isEqualTo(503);
    }
}
