package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import java.io.ByteArrayInputStream;
import java.util.*;
import java.util.concurrent.*;
import java.nio.file.*;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ShipmentPhotoHttpTest extends HttpSecurityFixture {
    static final String API="/api/sales/shipment-photos";
    final ObjectMapper json=new ObjectMapper();
    JdbcTemplate raw;
    String customer;
    String task;
    int version;

    private void setupTenant(boolean old) throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"PH"+UUID.randomUUID().toString().substring(0,8));
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(account.get("code").toString());
        raw.update("UPDATE md_customer SET enabled=true,audit_status='AUDITED'");
        customer=raw.queryForObject("SELECT id::text FROM md_customer ORDER BY code LIMIT 1",String.class);
        if (old) raw.update("INSERT INTO sales_out(bill_no,bill_date,customer_id,status) VALUES('PAST',current_date,?::uuid,'AUDITED')",customer);
        var create=command().put("customerId",customer).put("batch","SO342").put("partNo","CA-01").put("product","控制臂");
        var result=purchasePost(API,create.toString(),200);
        assertThat(purchasePost(API,create.toString(),200)).isEqualTo(result);
        task=API+"/"+result.path("id").asText();
        version=1;
    }

    private ObjectNode command() {
        return json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",version);
    }

    private ObjectNode upload(int slot) {
        var cmd=command().put("slotId",slot);
        cmd.putObject("upload").put("name","photo.png").put("mime","image/png")
            .put("data","iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        return cmd;
    }

    private void change(String action,ObjectNode cmd) throws Exception {
        var result=purchasePost(task+"/"+action,cmd.toString(),200);
        assertThat(result.path("version").asInt()).isEqualTo(++version);
    }

    private void download(String format,int expected) throws Exception {
        String mime=format.equals("PDF")?"application/pdf":"application/zip";
        var response=mvc.perform(get(task+"/export/"+format+"?version="+version).session(session).header(HEADER,id))
            .andExpect(status().is(expected)).andReturn().getResponse();
        if (expected!=200) {
            assertThat(response.getHeader("Content-Disposition")).isNull();
            return;
        }
        assertThat(response.getHeader("Content-Disposition")).contains("attachment; filename=","filename*=UTF-8''");
        assertThat(response.getContentType()).startsWith(mime);
        assertThat(response.getHeader("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(response.getHeader("Cache-Control")).isEqualTo("private, no-store");
        var bytes=response.getContentAsByteArray();
        if (format.equals("ZIP")) {
            try (var zip=new ZipInputStream(new ByteArrayInputStream(bytes))) {
                assertThat(zip.getNextEntry().getName()).isEqualTo("SO342/CA-01/01_产品正面.png");
                assertThat(zip.readAllBytes()).startsWith((byte)137,(byte)80,(byte)78,(byte)71);
            }
        } else {
            String reviewed = raw.queryForObject("""
                SELECT to_char(r.created_at AT TIME ZONE 'America/New_York','YYYY-MM-DD HH24:MI:SS')
                  FROM shipment_photo_receipt r JOIN shipment_photo_slot s USING(task_id,ordinal,revision)
                 WHERE r.action='APPROVE' AND s.ordinal=1
                """,String.class);
            String expectedHex = HexFormat.of().formatHex(("审核时间："+reviewed).getBytes(java.nio.charset.StandardCharsets.UTF_16BE));
            assertThat(new String(bytes,java.nio.charset.StandardCharsets.ISO_8859_1))
                .contains("<"+expectedHex+">")
                .startsWith("%PDF-1.4").contains("/Subtype /Image","/Count 12","xref").endsWith("%%EOF\n");
        }
    }

    @Test void releaseRequiresAllReviewsAndExportsOnlyCurrentRetakes() throws Exception {
        setupTenant(false);
        purchasePost(task+"/DISABLE",command().put("slotId",1).put("stage","ORDER").put("reason","免拍").toString(),409);
        purchasePost(task+"/RELEASE",command().toString(),409);
        download("PDF",409);
        var originalCommand=upload(1);
        change("upload",originalCommand);
        purchasePost(task+"/upload",originalCommand.toString(),200);
        purchasePost(task+"/upload",command().put("slotId",1).toString(),409);
        change("REJECT",command().put("slotId",1).put("reason","反光"));
        mvc.perform(get(task).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.slots[0].reason").value("反光"));
        for (int i=1;i<=12;i++) {
            change("upload",upload(i));
            if (i==12) purchasePost(task+"/RELEASE",command().toString(),409);
            change("APPROVE",command().put("slotId",i));
        }
        change("RELEASE",command());
        purchasePost(task+"/upload",upload(1).toString(),409);
        purchasePost(task+"/upload",originalCommand.toString(),200);
        for (String action:List.of("APPROVE","REJECT","DISABLE","ENABLE","RELEASE"))
            purchasePost(task+"/"+action,command().put("slotId",1).put("reason","已完成").put("stage","PACKING").toString(),409);
        assertThatThrownBy(() -> raw.update("""
            INSERT INTO shipment_photo_file(task_id,ordinal,revision,file_id,mime,bytes,sha256,photographer)
            SELECT task_id,1,3,gen_random_uuid(),mime,bytes,sha256,photographer FROM shipment_photo_file
            WHERE ordinal=1 AND revision=2
            """)).hasMessageContaining("released shipment is immutable");
        assertThatThrownBy(() -> raw.update("""
            INSERT INTO shipment_photo_slot(task_id,ordinal) SELECT id,13 FROM shipment_photo_task
            """)).hasMessageContaining("released shipment is immutable");
        mvc.perform(get(task+"/gate").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.released").value(true));
        raw.update("UPDATE sys_business_params SET default_time_zone='America/New_York' WHERE id=1");
        download("PDF",200);
        download("ZIP",200);
        var image=task+"/photos/1/2";
        mvc.perform(get(image).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(header().string("Content-Disposition","inline"))
            .andExpect(header().string("Cache-Control","private, no-store"))
            .andExpect(header().string("X-Content-Type-Options","nosniff"));
        var file=raw.queryForObject("SELECT file_id::text FROM shipment_photo_file WHERE ordinal=1 AND revision=2",String.class);
        var database=raw.queryForObject("SELECT database_id::text FROM tenant_runtime_state",String.class);
        var path=Path.of(System.getenv("BLD_PRIVATE_ROOT"),id,database,file,"1");
        var original=Files.readAllBytes(path);
        try {
            Files.delete(path);
            mvc.perform(get(image).session(session).header(HEADER,id)).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.message").value("私图读写失败，请稍后重试"));
            download("ZIP",503);
        } finally { Files.write(path,original,StandardOpenOption.CREATE_NEW); }
        purchasePost("/api/system/account-sets/current/initialize",
            json.createObjectNode().put("clearBusinessData",true).put("expectedAccountSetId",id).toString(),409);
    }

    @Test void allWaivedAndReversedSalesCannotBypassGate() throws Exception {
        setupTenant(true);
        for (int i=1;i<=12;i++) change("DISABLE",command().put("stage","PACKING").put("reason","免拍").put("slotId",i));
        mvc.perform(get(task+"/gate").session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("BLOCKED")).andExpect(jsonPath("$.released").value(false))
            .andExpect(jsonPath("$.blockers[0].status").value("ALL_DISABLED"));
        purchasePost(task+"/RELEASE",command().toString(),409);
        assertThatThrownBy(() -> raw.update("UPDATE shipment_photo_task SET status='RELEASED', version=version+1"))
            .hasMessageContaining("incomplete shipment");
        assertThatThrownBy(() -> raw.update("INSERT INTO shipment_photo_slot(task_id,ordinal) SELECT id,13 FROM shipment_photo_task"))
            .hasMessageContaining("protected shipment slot");
        assertThatThrownBy(() -> raw.update("UPDATE shipment_photo_slot SET ordinal=13 WHERE ordinal=1"))
            .hasMessageContaining("invalid shipment slot");
        assertThatThrownBy(() -> raw.update("""
            INSERT INTO shipment_photo_receipt(request_id,task_id,version,action,stage,actor,operator_name,reason,fingerprint,result)
            SELECT gen_random_uuid(),task_id,version+1,action,stage,actor,operator_name,reason,fingerprint,result
            FROM shipment_photo_receipt ORDER BY version DESC LIMIT 1
            """)).hasMessageContaining("invalid shipment receipt");
        change("ENABLE",command().put("stage","PACKING").put("slotId",1));
        change("upload",upload(1));
        assertThatThrownBy(() -> raw.update("UPDATE shipment_photo_slot SET revision=0,status='MISSING' WHERE ordinal=1"))
            .hasMessageContaining("invalid shipment slot");
        raw.update("""
            INSERT INTO sales_out(bill_no,bill_date,customer_id,status,red_source_bill_id)
            SELECT 'RED',current_date,customer_id,'AUDITED',id FROM sales_out WHERE bill_no='PAST'
            """);
        var create=command().put("expectedVersion",0).put("customerId",customer).put("batch","S2")
            .put("partNo","CA-02").put("product","控制臂");
        String next=API+"/"+purchasePost(API,create.toString(),200).path("id").asText();
        mvc.perform(get(next).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.isNewCustomer").value(true));
        assertThatThrownBy(() -> raw.update("""
            INSERT INTO shipment_photo_slot(task_id,ordinal,enabled)
            SELECT id,13,false FROM shipment_photo_task WHERE is_new_customer
            """)).hasMessageContaining("protected shipment slot");
    }

    @Test void permissionAndAccountIsolation() throws Exception {
        String first=id;
        setupTenant(false);
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code LIKE 'sales.shipment_photo.%'");
            mvc.perform(get(task).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            purchasePost(task+"/RELEASE",command().toString(),403);
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code LIKE 'sales.shipment_photo.%'");
        }
        mvc.perform(get(task).session(session).header(HEADER,first)).andExpect(status().isConflict())
            .andExpect(header().string("X-Account-Conflict","true"));
        session=loginAccount("FIRST");
        mvc.perform(get(task).session(session).header(HEADER,first)).andExpect(status().isNotFound());
    }

    @Test void auditedWaiverConcurrentWritersAndBoundedDownloads() throws Exception {
        setupTenant(true);
        var cmd=command().put("slotId",2).put("stage","PACKING");
        purchasePost(task+"/DISABLE",cmd.toString(),400);
        cmd.put("reason","客户确认免拍");
        change("DISABLE",cmd);
        purchasePost(task+"/DISABLE",cmd.toString(),200);
        purchasePost(task+"/DISABLE",cmd.put("reason","改参").toString(),409);
        assertThat(raw.queryForObject("SELECT count(*) FROM shipment_photo_receipt WHERE stage='PACKING' AND reason='客户确认免拍'",Integer.class)).isOne();
        var competing=command().put("slotId",3).put("stage","PACKING").put("reason","免拍");
        try (var pool=Executors.newFixedThreadPool(2)) {
            Callable<Integer> action=()->mvc.perform(post(task+"/DISABLE").session(session).header(HEADER,id)
                .contentType("application/json").content(competing.deepCopy().put("requestId",UUID.randomUUID().toString()).toString()))
                .andReturn().getResponse().getStatus();
            var a=pool.submit(action);
            var b=pool.submit(action);
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
        }
        version++;
        for (int i=4;i<=12;i++) change("DISABLE",command().put("stage","PACKING").put("reason","免拍").put("slotId",i));
        change("upload",upload(1));
        change("APPROVE",command().put("slotId",1));
        change("RELEASE",command());
        String url=task+"/export/PDF?version="+version;
        var running=new CountDownLatch(2);
        var resume=new CountDownLatch(1);
        // Hold real PDF transfers at the response stream, without touching the semaphore.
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

}
