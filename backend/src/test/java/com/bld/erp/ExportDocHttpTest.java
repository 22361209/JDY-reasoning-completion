package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.io.ByteArrayInputStream;
import java.util.*;
import java.util.concurrent.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ExportDocHttpTest extends HttpSecurityFixture {
    static final String API="/api/sales/export-docs/";
    final ObjectMapper json=new ObjectMapper();
    JdbcTemplate raw;
    String customer;
    JsonNode rows;

    private void setupTenant() throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"EXP"+UUID.randomUUID().toString().substring(0,8));
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(account.get("code").toString());
        raw.update("UPDATE md_customer SET enabled=true,audit_status='AUDITED'");
        raw.update("UPDATE md_product SET net_weight_kg=1,gross_weight_kg=1.2,pack_qty=10,outer_box_spec='400×300×200'");
        customer=raw.queryForObject("SELECT id::text FROM md_customer ORDER BY code LIMIT 1",String.class);
        raw.update("INSERT INTO sales_order(bill_no,bill_date,customer_id,status,currency) SELECT 'EXP-'||n,current_date,?::uuid,'AUDITED','USD' FROM generate_series(1,2) n",customer);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount,customer_material_code)
            SELECT o.id,1,p.id,25,2.5,62.5,'PART-001' FROM sales_order o CROSS JOIN
            (SELECT id FROM md_product ORDER BY code LIMIT 1) p WHERE o.bill_no LIKE 'EXP-%'
            """);
        rows=json.readTree(mvc.perform(get(API+"references").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).path("lines");
        assertThat(rows.size()).isEqualTo(2);
    }

    private ObjectNode command(int version,JsonNode data) {
        return json.createObjectNode().put("requestId",UUID.randomUUID().toString())
            .put("expectedVersion",String.valueOf(version)).set("data",data);
    }

    private ObjectNode branch(String code) throws Exception {
        var data=json.createObjectNode().put("code",code).put("name","West Parts").put("customer",customer)
            .put("origin","Ningbo").put("destination","LA").put("notify","West").put("consignee","Buyer").put("address","Street 8");
        return (ObjectNode)purchasePost(API+"consignees",command(0,data).toString(),200);
    }

    private ObjectNode data(JsonNode b,int n) {
        var data=json.createObjectNode().put("branchId",b.path("id").asText()).put("branchVersion","1")
            .put("mode","dynamic").put("width","100").put("maxBoxes","12").put("mix",true).put("container","20GP");
        data.putObject("bank").put("owner","SELF_USD").put("title","West Factory").put("number","00123456789")
            .put("name","Ocean Bank").put("swift","ABCDEF00");
        var line=data.putArray("lines").addObject().put("qty","25");
        for (String key:List.of("id","orderVersion","productVersion")) line.put(key,rows.get(n).path(key).asText());
        return data;
    }

    private int save(ObjectNode data) throws Exception {
        return mvc.perform(post(API+"save").session(session).header(HEADER,id).contentType("application/json")
            .content(command(1,data).toString())).andReturn().getResponse().getStatus();
    }

    @Test void saveLockAndDownload() throws Exception {
        String first=id;
        setupTenant();
        var b=branch("NY");
        assertThat(branch("LA").path("id")).isNotEqualTo(b.path("id"));
        var body=command(0,data(b,0));
        var saved=purchasePost(API+"save",body.toString(),200);
        assertThat(purchasePost(API+"save",body.toString(),200)).isEqualTo(saved);
        ((ObjectNode)body.path("data")).put("width","111");
        purchasePost(API+"save",body.toString(),409);
        var actual=(ObjectNode)saved.path("data").deepCopy();
        actual.put("mode","actual").putArray("measurements").addObject().put("count","3").put("length","110")
            .put("width","110").put("height","100").put("gross","40");
        var changed=actual.deepCopy();
        ((ObjectNode)changed.path("bank")).put("owner","AGENT");
        purchasePost(API+"save",command(1,changed).toString(),409);
        var invalid=actual.deepCopy();
        ((ObjectNode)invalid.at("/measurements/0")).put("height","1e200000");
        purchasePost(API+"save",command(1,invalid).toString(),400);
        ((ObjectNode)invalid.at("/measurements/0")).put("height","100.12345678").put("width","109.98765432");
        purchasePost(API+"save",command(1,invalid).toString(),400);
        try (var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->save(actual));
            var other=pool.submit(()->save(actual));
            assertThat(List.of(a.get(),other.get())).containsExactlyInAnyOrder(200,409);
        }
        var locked=purchasePost(API+"lock",command(2,actual).toString(),200);
        String key=locked.path("id").asText();
        assertThat(locked.path("amount").asText()).isEqualTo("62.50");
        ((ObjectNode)actual.path("bank")).put("number","999");
        purchasePost(API+"save",command(3,actual).toString(),409);
        b.put("name","New title");
        purchasePost(API+"consignees",command(1,b).toString(),200);
        purchasePost(API+"consignees",command(1,b).toString(),409);
        var bytes=mvc.perform(get(API+key+"/xlsx").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(header().string("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .andReturn().getResponse().getContentAsByteArray();
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(bytes))) {
            assertThat(book.getNumberOfSheets()).isEqualTo(2);
            for (var sheet:book) {
                assertThat(sheet.getRow(5).getCell(1).getStringCellValue()).isEqualTo("West Parts");
                assertThat(sheet.getRow(3).getCell(1).getStringCellValue()).isEqualTo("00123456789");
                var qty=sheet.getRow(sheet.getLastRowNum()).getCell(4);
                assertThat(qty.getCellFormula()).startsWith("SUM(");
                assertThat(qty.getNumericCellValue()).isEqualTo(25);
            }
            assertThat(book.getSheet("CI").getRow(10).getCell(6).getNumericCellValue()).isEqualTo(62.5);
            assertThat(book.getSheet("PL").getRow(9).getCell(1).getStringCellValue()).isEqualTo("1-2");
            assertThat(book.getSheet("PL").getRow(10).getCell(1).getStringCellValue()).isEqualTo("3");
        }
        mvc.perform(get(API+key).session(session).header(HEADER,first)).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
        session=loginAccount("FIRST");
        id=first;
        mvc.perform(get(API+key).session(session).header(HEADER,id)).andExpect(status().isNotFound());
    }

    @Test void rejectsMixedAccountsAndMissingGrants() throws Exception {
        setupTenant();
        var branch=branch("USA");
        var a=data(branch,0);
        var b=data(branch,1);
        ((ObjectNode)b.path("bank")).put("owner","AGENT");
        purchasePost(API+"save",command(0,a).toString(),200);
        purchasePost(API+"save",command(0,b).toString(),200);
        ((ArrayNode)a.path("lines")).add(b.at("/lines/0"));
        purchasePost(API+"save",command(0,a).toString(),400);
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code IN ('sales.export_doc.manage','sales.export_doc.export')");
            purchasePost(API+"save",command(0,a).toString(),403);
            mvc.perform(get(API+UUID.randomUUID()+"/xlsx").session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code IN ('sales.export_doc.manage','sales.export_doc.export')");
        }
    }

    private JsonNode draft(ObjectNode data) throws Exception {
        return purchasePost(API+"save",command(0,data).toString(),200).path("data");
    }

    private String issue(ObjectNode data) throws Exception {
        return purchasePost(API+"lock",command(1,draft(data)).toString(),200).path("id").asText();
    }

    @Test void splitShipmentUsesIndependentQuota() throws Exception {
        setupTenant();
        var b=branch("SEA");
        var first=data(b,0);
        UUID line=UUID.fromString(rows.get(0).path("id").asText());
        raw.update("UPDATE sales_order_line SET qty=100,amount=250 WHERE id=?",line);
        ((ObjectNode)first.at("/lines/0")).put("qty","60");
        String doc=issue(first);
        raw.update("UPDATE sales_order_line SET shipped_qty=60 WHERE id=?",line);
        var remaining=json.readTree(mvc.perform(get(API+"references").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()).at("/lines/0");
        assertThat(remaining.path("qty").asInt()).isEqualTo(40);
        assertThat(remaining.path("bank")).isEqualTo(first.path("bank"));
        var second=data(b,0);
        ((ObjectNode)second.at("/lines/0")).put("qty","41");
        purchasePost(API+"save",command(0,second).toString(),409);
        ((ObjectNode)second.at("/lines/0")).put("qty","40");
        second.set("bank",remaining.path("bank"));
        issue(second);
        assertThatThrownBy(()->raw.update("INSERT INTO sales_export_doc_line VALUES(?::uuid,2,9,gen_random_uuid(),1)",doc))
            .hasRootCauseInstanceOf(java.sql.SQLException.class)
            .rootCause().satisfies(e->assertThat(((java.sql.SQLException)e).getSQLState()).isEqualTo("23514"));
    }

    @Test void twoDraftsRaceForLastQuota() throws Exception {
        setupTenant();
        var item=data(branch("SFO"),0);
        var start=new CyclicBarrier(2);
        try (var pool=Executors.newFixedThreadPool(2)) {
            var results=new ArrayList<Future<Integer>>();
            var drafts=List.of(draft(item),draft(item));
            for (var saved:drafts) results.add(pool.submit(()->{
                start.await(10,TimeUnit.SECONDS);
                return mvc.perform(post(API+"lock").session(session).header(HEADER,id).contentType("application/json")
                    .content(command(1,saved).toString())).andReturn().getResponse().getStatus();
            }));
            assertThat(List.of(results.getFirst().get(20,TimeUnit.SECONDS),results.getLast().get(20,TimeUnit.SECONDS)))
                .containsExactlyInAnyOrder(200,409);
        }
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_export_doc WHERE status='LOCKED'",Integer.class)).isOne();
        purchasePost(API+"save",command(0,item).toString(),409);
        raw.update("UPDATE sales_order SET close_status='CLOSED' WHERE bill_no='EXP-2'");
        var invalid=data(branch("PDX"),1);
        purchasePost(API+"save",command(0,invalid).toString(),409);
    }

    @Test void twoExportsThrottleAndRelease() throws Exception {
        setupTenant();
        var url=API+issue(data(branch("BOS"),0))+"/xlsx";
        var running=new CountDownLatch(2);
        var resume=new CountDownLatch(1);
        // Hold real workbook transfers at the response stream, without touching the semaphore.
        jakarta.servlet.Filter slow=(request,response,chain)->chain.doFilter(request,
            new jakarta.servlet.http.HttpServletResponseWrapper((jakarta.servlet.http.HttpServletResponse)response) {
                @Override public jakarta.servlet.ServletOutputStream getOutputStream() throws java.io.IOException {
                    running.countDown();
                    try {
                        if (!resume.await(15,TimeUnit.SECONDS)) throw new java.io.IOException("transfer timeout");
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                        throw new java.io.IOException(e);
                    }
                    return super.getOutputStream();
                }
            });
        var slowMvc=org.springframework.test.web.servlet.setup.MockMvcBuilders.webAppContextSetup(context)
            .addFilters(slow).build();
        try (var pool=Executors.newFixedThreadPool(2)) {
            Callable<Integer> transfer=()->slowMvc.perform(get(url).session(session).header(HEADER,id))
                .andReturn().getResponse().getStatus();
            var a=pool.submit(transfer);
            var b=pool.submit(transfer);
            try {
                assertThat(running.await(10,TimeUnit.SECONDS)).isTrue();
                mvc.perform(get(url).session(session).header(HEADER,id)).andExpect(status().isTooManyRequests());
            } finally { resume.countDown(); }
            assertThat(List.of(a.get(),b.get())).containsExactly(200,200);
        }
        mvc.perform(get(url).session(session).header(HEADER,id)).andExpect(status().isOk());
    }

    @Test void lockedWorkbookUsesSnapshotAndSafeHeaders() throws Exception {
        setupTenant();
        raw.update("""
            UPDATE sales_order_line SET product_code_snapshot=?,product_name_snapshot=?,customer_material_code=?
            WHERE id=?::uuid
            ""","\tPART","\rProduct","\nBuyer",rows.get(0).path("id").asText());
        var url=API+issue(data(branch("CHI"),0))+"/xlsx";
        raw.update("UPDATE md_product SET name='Changed',pack_qty=1,version=version+1");
        raw.update("UPDATE md_customer SET name='Changed',version=version+1 WHERE id=?::uuid",customer);
        raw.update("UPDATE sales_order_line SET product_code_snapshot='Changed',unit_price=99");
        var response=mvc.perform(get(url).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(header().string("Cache-Control","private, no-store"))
            .andExpect(header().string("X-Content-Type-Options","nosniff"))
            .andReturn().getResponse();
        assertThat(response.getHeader("Content-Disposition")).matches(
            "attachment; filename=\"(CI-PL-CI-[A-F0-9]{12}\\.xlsx)\"; filename\\*=UTF-8''\\1");
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(response.getContentAsByteArray()))) {
            var ci=book.getSheet("CI");
            assertThat(ci.getRow(5).getCell(1).getStringCellValue()).isEqualTo("West Parts");
            for (int i=0;i<3;i++) assertThat(ci.getRow(9).getCell(i).getStringCellValue()).startsWith("'");
            assertThat(ci.getRow(9).getCell(0).getStringCellValue()).isEqualTo("'\tPART");
            assertThat(ci.getRow(10).getCell(6).getCellFormula()).isEqualTo("SUM(G10:G10)");
            assertThat(ci.getRow(10).getCell(6).getNumericCellValue()).isEqualTo(62.50);
            assertThat(book.getSheet("PL").getRow(9).getCell(1).getStringCellValue()).isEqualTo("1-2");
        }
    }

}
