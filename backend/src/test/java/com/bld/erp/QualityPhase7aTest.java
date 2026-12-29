package com.bld.erp;

import com.bld.erp.collaboration.EventPump;
import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayOutputStream;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class QualityPhase7aTest extends HttpSecurityFixture {
    static final String API="/api/quality/";
    final ObjectMapper json=new ObjectMapper();
    JdbcTemplate raw;
    Map<String,Object> account;

    void start() throws Exception {
        String code="Q"+UUID.randomUUID().toString().substring(0,8);
        account=NativeFixture.create(lifecycle,platform,owner,code);
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(code);
    }
    ObjectNode cmd(int revision) {
        return json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",revision);
    }
    JsonNode send(String path,ObjectNode body,int status) throws Exception {
        return purchasePost(API+path,body.toString(),status);
    }
    JsonNode read(String path) throws Exception {
        return json.readTree(mvc.perform(get(API+path).header(HEADER,id).session(session)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
    }
    String image(String format) throws Exception {
        var output=new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(16,12,1),format,output);
        return Base64.getEncoder().encodeToString(output.toByteArray());
    }
    String stock() {
        return raw.queryForObject("""
            SELECT md5(coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY to_jsonb(b))::text FROM inv_stock_balance b),'') ||
                coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t))::text FROM inv_stock_txn t),''))
            """,String.class);
    }
    ObjectNode reading(int rev,int round,String value) {
        return cmd(rev).put("id","X").put("sample",1).put("round",round).put("value",value);
    }
    int race(String path) throws Exception {
        return mvc.perform(post(API+path).header(HEADER,id).session(session).contentType("application/json")
            .content(reading(1,1,"42.026").toString())).andReturn().getResponse().getStatus();
    }
    long staging(Path root) throws Exception {
        try(var entries=Files.list(root)) {
            return entries.filter(Files::isDirectory).filter(p->p.getFileName().toString().startsWith(".render-")).count();
        }
    }
    JsonNode busyReplay(ObjectNode upload) throws Exception {
        var root=Path.of(System.getenv("BLD_PRIVATE_ROOT"));
        // A lock held outside the process queue must also time out without consuming this key.
        try(var channel=java.nio.channels.FileChannel.open(root.resolve(".render.lock"),
                StandardOpenOption.CREATE,StandardOpenOption.WRITE);
            var lock=channel.lock()) {
            send("drawings",upload,503);
            assertThat(staging(root)).isZero();
        }
        var admitted=new CountDownLatch(1);
        var resume=new CountDownLatch(1);
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var original=pool.submit(()->{
                // Pause only the first thread after it has acquired both real locks. The duplicate
                // uses the normal lock deadline and the original runs the real decoder on release.
                var images=Class.forName("com.bld.erp.quality.PrivateImages");
                try(var barrier=org.mockito.Mockito.mockStatic(images,call->{
                    var result=call.callRealMethod();
                    if(result instanceof java.nio.channels.FileLock) {
                        admitted.countDown();
                        assertThat(resume.await(30,TimeUnit.SECONDS)).isTrue();
                    }
                    return result;
                })) {
                    return send("drawings",upload,200);
                }
            });
            Path work;
            try {
                assertThat(admitted.await(10,TimeUnit.SECONDS)).isTrue();
                assertThat(send("drawings",upload,503).path("message").asText()).contains("转图繁忙");
                assertThat(original.isDone()).isFalse();
                assertThat(raw.queryForObject("SELECT count(*) FROM quality_drawing",Integer.class)).isZero();
                assertThat(raw.queryForObject("SELECT count(*) FROM quality_receipt WHERE request_id=?::uuid",
                    Integer.class,upload.get("requestId").asText())).isZero();
                assertThat(staging(root)).isOne();
                // Force DirectoryNotEmptyException during close, after the actual commit.
                try (var entries = Files.list(root)) {
                    work = entries.filter(p -> p.getFileName().toString().startsWith(".render-"))
                        .filter(Files::isDirectory).findFirst().orElseThrow();
                }
                Files.createDirectories(work.resolve("cleanup-probe/child"));
            } finally { resume.countDown(); }
            JsonNode published;
            try {
                published=original.get(20,TimeUnit.SECONDS);
            } finally {
                Files.delete(work.resolve("cleanup-probe/child"));
                Files.delete(work.resolve("cleanup-probe"));
                Files.delete(work);
            }
            assertThat(send("drawings",upload,200)).isEqualTo(published);
            assertThat(published.get("version").asInt()).isOne();
            assertThat(staging(root)).isZero();
            return published;
        }
    }

    void blockedRender(ObjectNode upload,JsonNode drawing) throws Exception {
        var root=Path.of(System.getenv("BLD_PRIVATE_ROOT"));
        assertThat(staging(root)).isZero();
        var invalid=upload.deepCopy().put("data","iVBORw0KGgo=").put("expectedRevision",drawing.path("version").asInt());
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var pending=new ArrayList<Future<JsonNode>>();
            try(var channel=java.nio.channels.FileChannel.open(root.resolve(".render.lock"),StandardOpenOption.WRITE);
                var lock=channel.lock()) {
                for(int i=0;i<5;i++) pending.add(pool.submit(()->send("drawings",
                    invalid.deepCopy().put("requestId",UUID.randomUUID().toString()),400)));
                long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
                while(staging(root)<5 && System.nanoTime()<until) Thread.sleep(20);
                assertThat(staging(root)).isEqualTo(5);
                assertThat(read("drawings/"+drawing.path("drawingId").asText())).isEqualTo(drawing);
                assertThat(pending).noneMatch(Future::isDone);
            }
            for(var request:pending) request.get(15,TimeUnit.SECONDS);
        }
        assertThat(staging(root)).isZero();
        assertThat(raw.queryForObject("SELECT count(*) FROM quality_drawing WHERE status='FAILED'",Integer.class)).isEqualTo(5);
        assertThat(raw.queryForObject("SELECT count(*) FROM quality_file",Integer.class)).isEqualTo(4);
        try(var paths=Files.walk(root.resolve(id))) {
            assertThat(paths.filter(Files::isRegularFile).count()).isEqualTo(4);
        }
    }

    JsonNode openActive(JsonNode baseline) throws Exception {
        var active=baseline.get("activeInspection");
        return send("inspections",cmd(active.get("specVersion").asInt()).put("productId",active.get("productId").asText())
            .put("stage",active.get("stage").asText()).put("drawingId",active.get("drawingId").asText())
            .put("specId",active.get("specId").asText()),200);
    }

    void compactReceipts(JsonNode draft) throws Exception {
        var path="inspections/"+draft.get("id").asText()+"/measure";
        var first=reading(0,0,"42.025");
        var result=send(path,first,200);
        for(int i=1;i<10;i++) send(path,reading(i,0,"42.025").put("sample",i+1),200);
        var sizes=raw.queryForList("""
            SELECT pg_column_size(r) FROM quality_receipt r WHERE result->>'inspectionId'=? ORDER BY (result->>'revision')::int
            """,Integer.class,draft.get("id").asText());
        assertThat(sizes).hasSize(10).allMatch(size->size<512);
        assertThat(Collections.max(sizes)-Collections.min(sizes)).isLessThan(16);
        assertThat(send(path,first,200)).isEqualTo(result);
        send(path,first.deepCopy().put("value","42.023"),409);
    }

    @Test void dailyContract() throws Exception {
        start();
        String stock=stock(),product=raw.queryForObject("SELECT id::text FROM md_product LIMIT 1",String.class);
        var upload=cmd(0).put("productId",product).put("mime","image/png").put("name","part.png").put("data",image("png"));
        assertThat(send("drawings",upload.deepCopy().put("data","A".repeat(13_981_020)),413)
            .path("message").asText()).contains("10 MiB");
        send("drawings",upload.deepCopy().put("path","../file"),400);
        send("drawings",upload.deepCopy().put("name","../part.png"),400);
        for(String bad:List.of("<svg></svg>","<html></html>"))
            send("drawings",upload.deepCopy().put("data",Base64.getEncoder().encodeToString(bad.getBytes())),400);
        upload.put("requestId",UUID.randomUUID().toString());
        var drawing=busyReplay(upload);
        assertThat(read("products/"+product).get("activeInspection").isNull()).isTrue();
        String did=drawing.path("drawingId").asText();
        var spec=cmd(0).put("productId",product).put("stage","DAILY").put("drawingId",did);
        spec.putArray("items").addObject().put("id","X").put("name","孔径").put("bubble",1).put("samples",1)
            .put("page",1).put("rotation",90).put("x",0.5).put("y",1).put("kind","QUANTITATIVE")
            .put("nominal","42").put("upper","+0.025").put("lower","+0.005");
        send("specs",spec.deepCopy().put("stage","IQC"),400);
        var badSpec=spec.deepCopy();
        ((ObjectNode)badSpec.get("items").get(0)).put("samples",11);
        send("specs",badSpec,400);
        ((ObjectNode)badSpec.get("items").get(0)).put("samples",1).put("rotation",45);
        send("specs",badSpec,400);
        var published=send("specs",spec,200);
        var open=cmd(1).put("productId",product).put("stage","DAILY").put("drawingId",did).put("specId",published.get("specId").asText());
        var empty=open.deepCopy();
        empty.putArray("selected");
        send("inspections",empty,400);
        var old=send("inspections",open,200);
        String path="inspections/"+old.get("id").asText();
        send(path+"/submit",cmd(0),400);
        send(path+"/measure",reading(0,0,""),400);
        for(String value:List.of("42.005","42.025")) {
            var other=send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),200);
            String url="inspections/"+other.get("id").asText();
            send(url+"/measure",reading(0,0,value),200);
            assertThat(send(url+"/submit",cmd(1),200).get("status").asText()).isEqualTo("PASSED");
        }
        var first=reading(0,0,"42.004");
        var result=send(path+"/measure",first,200);
        assertThat(result.get("passed").asBoolean()).isFalse();
        assertThat(result.has("readings")).isFalse();
        assertThat(send(path+"/measure",first,200)).isEqualTo(result);
        send(path+"/measure",first.deepCopy().put("value","42.005"),409);
        send(path+"/measure",reading(1,0,"42.005"),409);
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var a=pool.submit(()->race(path+"/measure"));
            var b=pool.submit(()->race(path+"/measure"));
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
            var upgrade=pool.submit(()->{
                var v2=send("drawings",upload.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",drawing.get("version").asInt()),200);
                var bridge=read("products/"+product);
                assertThat(bridge.get("activeInspection")).isEqualTo(published);
                assertThat(bridge.get("latestDrawing")).isEqualTo(v2);
                var reopened=(ObjectNode)openActive(bridge).get("snapshot");
                assertThat(reopened.path("purpose").asText()).isEqualTo("首件");
                assertThat(reopened.path("openedAt").asText()).isNotBlank();
                assertThat(reopened.<ObjectNode>without("openedAt")).isEqualTo(((ObjectNode)old.get("snapshot").deepCopy()).without("openedAt"));
                var revised=spec.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",1)
                    .put("drawingId",bridge.get("latestDrawing").get("drawingId").asText());
                ((ObjectNode)revised.get("items").get(0)).put("samples",10);
                return send("specs",revised,200);
            });
            assertThat(read(path).get("snapshot")).isEqualTo(old.get("snapshot"));
            assertThat(upgrade.get().path("specVersion").asInt()).isEqualTo(2);
        }
        send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),409);
        var latest=read("products/"+product);
        var next=openActive(latest);
        assertThat(next.get("snapshot").get("drawingId")).isEqualTo(latest.get("latestDrawing").get("drawingId"));
        compactReceipts(next);
        blockedRender(upload,read("drawings/"+latest.get("latestDrawing").get("drawingId").asText()));
        assertThat(next.get("snapshot").path("specVersion").asInt()).isEqualTo(2);
        assertThat(next.get("snapshot").path("drawingId")).isNotEqualTo(old.get("snapshot").path("drawingId"));
        send(path+"/measure",reading(2,4,"42.025"),400);
        send(path+"/photo",cmd(2).put("name","x.jpg").put("mime","image/jpeg").put("data",image("png")),400);
        var photoBody=cmd(2).put("name","现场.jpg").put("mime","image/jpeg").put("data",image("jpg"));
        var photo=send(path+"/photo",photoBody,200);
        assertThat(photo.has("photos")).isFalse();
        assertThat(send(path+"/photo",photoBody,200)).isEqualTo(photo);
        send(path+"/photo",photoBody.deepCopy().put("name","changed.jpg"),409);
        var cancel=cmd(3);
        cancel.putArray("selected");
        send(path+"/submit",cancel,400);
        var submit=cmd(3);
        var done=send(path+"/submit",submit,200);
        assertThat(send(path+"/submit",submit,200)).isEqualTo(done);
        assertThat(send("inspections",open,200)).isEqualTo(old);
        assertThat(send("specs",spec,200)).isEqualTo(published);
        assertThat(send(path+"/measure",first,200)).isEqualTo(result);
        assertThat(done.path("status").asText()).isEqualTo("FAILED");
        assertThat(done.get("snapshot")).isEqualTo(old.get("snapshot"));
        send(path+"/measure",reading(5,2,"42.005"),409);
        drainEvents();
        String task=raw.queryForObject("SELECT id::text FROM collab_task WHERE summary_code='QUALITY_FAILED' AND assignee_user_id=?",
            String.class,platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner));
        purchasePost("/api/collaboration/tasks/"+task+"/complete","{\"expectedVersion\":0}",200);
        assertThat(read(path)).isEqualTo(done);
        assertThat(stock()).isEqualTo(stock);
        String original=drawing.get("original").asText();
        var urls=List.of("drawings/"+did+"/files/"+original,"drawings/"+did+"/files/"+drawing.path("pages").get(0).get("id").asText(),
            path+"/photos/"+photo.get("photoId").asText());
        for(String url:urls) mvc.perform(get(API+url).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(header().string("Cache-Control","no-store")).andExpect(header().string("X-Content-Type-Options","nosniff"));
        var file=Path.of(System.getenv("BLD_PRIVATE_ROOT"),id,account.get("databaseId").toString(),original,drawing.get("version").asText());
        var moved=Files.move(file,file.resolveSibling("saved"));
        Files.createSymbolicLink(file,moved);
        mvc.perform(get(API+urls.getFirst()).session(session).header(HEADER,id)).andExpect(status().isBadRequest());
        Files.delete(file);
        Files.move(moved,file);
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code IN ('quality.drawing.view','quality.inspection.view')");
            for(String url:urls) mvc.perform(get(API+url).session(session).header(HEADER,id)).andExpect(status().isForbidden());
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code IN ('quality.drawing.view','quality.inspection.view')");
        }
        start();
        for(String url:urls) mvc.perform(get(API+url).session(session).header(HEADER,id)).andExpect(status().isNotFound());
    }
    private String pdf() {
        var pdf=new StringBuilder("%PDF-1.4\n");
        var offsets=new StringBuilder();
        var line="10 10 m 100 60 l S\n";
        int number=0;
        for(var obj:List.of("<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 80] /Resources << >> /Contents 4 0 R >>",
                "<< /Length "+line.length()+" >>\nstream\n"+line+"endstream")) {
            offsets.append(String.format(Locale.ROOT,"%010d 00000 n \n",pdf.length()));
            pdf.append(++number).append(" 0 obj\n").append(obj).append("\nendobj\n");
        }
        int start=pdf.length();
        pdf.append("xref\n0 5\n0000000000 65535 f \n").append(offsets)
           .append("trailer\n<< /Root 1 0 R /Size 5 >>\nstartxref\n").append(start).append("\n%%EOF\n");
        return Base64.getEncoder().encodeToString(pdf.toString().getBytes(java.nio.charset.StandardCharsets.US_ASCII));
    }

    // Real entropy forces a decoded RGB preview past the 8 MiB PAGE limit.
    // Fill the remaining file budget with valid JPEG comment segments.
    private byte[] cameraJpeg() throws Exception {
        var image=new java.awt.image.BufferedImage(2900,2175,java.awt.image.BufferedImage.TYPE_3BYTE_BGR);
        new Random(426).nextBytes(((java.awt.image.DataBufferByte)image.getRaster().getDataBuffer()).getData());
        var writer=javax.imageio.ImageIO.getImageWritersByFormatName("jpeg").next();
        var bytes=new ByteArrayOutputStream();
        try(var output=new javax.imageio.stream.MemoryCacheImageOutputStream(bytes)) {
            writer.setOutput(output);
            var params=writer.getDefaultWriteParam();
            params.setCompressionMode(javax.imageio.ImageWriteParam.MODE_EXPLICIT);
            params.setCompressionQuality(.96f);
            writer.write(null,new javax.imageio.IIOImage(image,null,null),params);
        } finally { writer.dispose(); }
        byte[] encoded=bytes.toByteArray();
        int size=8_914_390;
        var result=new ByteArrayOutputStream(size);
        result.write(encoded,0,2);
        for(int left=size-encoded.length;left>0;) {
            int n=left>65536 ? 65000 : left;
            result.write(0xff);
            result.write(0xfe);
            result.write((n-2)>>>8);
            result.write(n-2);
            result.write(new byte[n-4]);
            left-=n;
        }
        result.write(encoded,2,encoded.length-2);
        assertThat(result.size()).isEqualTo(size);
        return result.toByteArray();
    }

    private void largeDrawing(String product,int version,String format,byte[] source) throws Exception {
        var body=cmd(version).put("productId",product).put("mime","image/"+format)
            .put("name","camera."+format).put("data",Base64.getEncoder().encodeToString(source));
        var drawing=send("drawings",body,200);
        var page=drawing.path("pages").get(0);
        String base=API+"drawings/"+drawing.get("drawingId").asText()+"/files/";
        var original=mvc.perform(get(base+drawing.get("original").asText()).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(header().string("Content-Disposition","attachment"))
            .andReturn().getResponse().getContentAsByteArray();
        assertThat(Arrays.equals(original,source)).isTrue();
        var png=mvc.perform(get(base+page.get("id").asText()).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(content().contentType("image/png"))
            .andReturn().getResponse().getContentAsByteArray();
        assertThat(png.length).isBetween(1,8<<20);
        var preview=javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(png));
        assertThat(preview.getWidth()).isEqualTo(page.get("width").asInt());
        assertThat(preview.getHeight()).isEqualTo(page.get("height").asInt());
        if(format.equals("jpeg")) assertThat(preview.getWidth()).isBetween(1600,2899);
        else assertThat(preview.getWidth()).isEqualTo(4000);
    }

    @Test void privateMediaAndAccountBoundary() throws Exception {
        start();
        for(var request:List.of(get(API+"products"),get(API+"products").header(HEADER,UUID.randomUUID())))
            mvc.perform(request.session(session)).andExpect(status().isConflict())
                .andExpect(header().string("X-Account-Conflict","true"));
        var product=read("products?q=CP-001").get(0).get("id").asText();
        var upload=cmd(0).put("productId",product).put("mime","application/pdf").put("name","part.pdf").put("data",pdf());
        var root=Path.of(System.getenv("BLD_PRIVATE_ROOT"));
        var lock=root.resolve(".render.lock");
        var saved=root.resolve(".saved-"+UUID.randomUUID());
        if(Files.exists(lock)) Files.move(lock,saved);
        try {
            Files.createDirectory(lock);
            assertThat(send("drawings",upload,503).path("message").asText()).contains("私图读写失败");
            assertThat(raw.queryForObject("SELECT count(*) FROM quality_drawing",Integer.class)).isZero();
            assertThat(raw.queryForObject("SELECT count(*) FROM quality_receipt",Integer.class)).isZero();
        } finally {
            Files.deleteIfExists(lock);
            if(Files.exists(saved)) Files.move(saved,lock);
        }
        var drawing=send("drawings",upload,200);
        var page=drawing.get("pages").get(0);
        var bytes=mvc.perform(get(API+"drawings/"+drawing.get("drawingId").asText()+"/files/"+page.get("id").asText())
                .session(session).header(HEADER,id)).andExpect(status().isOk()).andExpect(content().contentType("image/png"))
            .andExpect(header().string("Cache-Control","no-store")).andExpect(header().string("X-Content-Type-Options","nosniff"))
            .andExpect(header().string("Content-Disposition","inline")).andReturn().getResponse().getContentAsByteArray();
        var rendered=javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(bytes));
        assertThat(rendered.getWidth()).isEqualTo(240);
        assertThat(rendered.getHeight()).isEqualTo(160);
        var file=root.resolve(id).resolve(account.get("databaseId").toString()).resolve(page.get("id").asText()).resolve("1");
        for(var entry:List.of(lock,file,file.getParent(),file.getParent().getParent(),root.resolve(id)))
            assertThat(java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(entry)))
                .isEqualTo(Files.isDirectory(entry)?"rwx------":"rw-------");
        var actor=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        for(String type:List.of("BACKUP","RESTORE"))
            assertThatThrownBy(()->lifecycle.maintain(actor,UUID.randomUUID().toString(),UUID.fromString(id),type,""))
                .isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,e->{
                    assertThat(e.getStatusCode().value()).isEqualTo(409);
                    assertThat(e.getReason()).contains("erp-backup.py","SHA-256");
                });
        largeDrawing(product,1,"jpeg",cameraJpeg());
        var png=new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(4000,3000,1),"png",png);
        largeDrawing(product,2,"png",png.toByteArray());
        assertThat(staging(root)).isZero();
    }

    @Test void workbenchHistory() throws Exception {
        start();
        var product=read("products?q=CP-001").get(0).get("id").asText();
        assertThat(read("products/"+product).get("latestDrawing").isNull()).isTrue();
        var drawing=send("drawings",cmd(0).put("productId",product).put("mime","image/png")
            .put("name","drawing.png").put("data",image("png")),200);
        var spec=cmd(0).put("productId",product).put("stage","DAILY").put("drawingId",drawing.get("drawingId").asText());
        spec.putArray("items").addObject().put("id","X").put("name","孔径").put("bubble",1).put("samples",2)
            .put("page",1).put("rotation",0).put("x",0.5).put("y",0.6).put("kind","QUANTITATIVE").put("maxVal","42");
        var published=send("specs",spec,200);
        assertThat(read("products/"+product+"/archive").get(0)).isEqualTo(published);
        var open=cmd(1).put("productId",product).put("stage","DAILY").put("drawingId",drawing.get("drawingId").asText())
            .put("specId",published.get("specId").asText()).put("purpose","首件").put("mold","M-1").put("heat","L-2");
        var draft=send("inspections",open,200);
        String path="inspections/"+draft.get("id").asText();
        var simple=open.deepCopy().put("requestId",UUID.randomUUID().toString());
        simple.remove(List.of("purpose","mold"));
        var spare=send("inspections",simple,200);
        assertThat(spare.at("/snapshot/heat").asText()).isEqualTo("L-2");
        assertThat(spare.at("/snapshot/mold").asText()).isEmpty();
        assertThat(spare.at("/snapshot/product/code").asText()).isEqualTo("CP-001");
        String discarded="inspections/"+spare.path("id").asText()+"/discard";
        send(discarded,cmd(1),409);
        var photo=send(discarded.replace("/discard","/photo"),cmd(0).put("name","现场.jpg").put("mime","image/jpeg").put("data",image("jpg")),200);
        var photoPath=API+discarded.replace("/discard","/photos/")+photo.path("photoId").asText();
        mvc.perform(get(photoPath).session(session).header(HEADER,id)).andExpect(status().isOk());
        send(discarded,cmd(1),200);
        mvc.perform(get(photoPath).session(session).header(HEADER,id)).andExpect(status().isNotFound());
        assertThat(read("inspections").toString()).doesNotContain(spare.path("id").asText());
        var batch=cmd(0);
        batch.putArray("photos").addObject().put("mime","image/jpeg").put("name","scene.jpg").put("data",image("jpg"));
        var readings=batch.putArray("readings");
        readings.add(reading(0,0,"42.00001"));
        send(path+"/submit",batch,400);
        assertThat(read(path)).isEqualTo(draft);
        readings.add(reading(0,1,"41.99"));
        readings.add(reading(0,0,"42").put("sample",2));
        var result=send(path+"/submit",batch,200);
        send(path+"/discard",cmd(1),409);
        assertThat(result.get("status").asText()).isEqualTo("PASSED");
        assertThat(result.get("photos").size()).isOne();
        assertThat(send(path+"/submit",batch,200)).isEqualTo(result);
        var history=read("inspections?product="+product).get(0);
        assertThat(history.get("mold").asText()).isEqualTo("M-1");
        assertThat(history.get("heat").asText()).isEqualTo("L-2");
        assertThat(history.get("id")).isEqualTo(draft.get("id"));
        var foreign=UUID.randomUUID();
        raw.update("""
            INSERT INTO quality_inspection(id,spec_id,snapshot)
            SELECT ?,spec_id,jsonb_set(snapshot,'{openedBy}',to_jsonb(gen_random_uuid())) FROM quality_inspection WHERE id=?::uuid
            """,foreign,draft.get("id").asText());
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='quality.inspection.view'");
            var mine=send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),200);
            var ownPath="inspections/"+mine.get("id").asText();
            assertThat(read(ownPath)).isEqualTo(mine);
            var allowed=read("inspections?product="+product);
            assertThat(allowed.size()).isOne();
            assertThat(allowed.get(0).get("id")).isEqualTo(mine.get("id"));
            for(String denied:List.of(path,"inspections/"+foreign))
                mvc.perform(get(API+denied).session(session).header(HEADER,id)).andExpect(status().isNotFound());
            send("inspections/"+foreign+"/measure",reading(0,0,"41"),404);
            send(ownPath+"/measure",reading(0,0,"41"),200);
            var submit=cmd(1);
            submit.putArray("readings").add(reading(0,0,"41.5").put("sample",2));
            submit.putArray("photos").addObject().put("mime","image/jpeg").put("name","scene.jpg").put("data",image("jpg"));
            var confirmation=send(ownPath+"/submit",submit,200);
            assertThat(confirmation).isEqualTo(json.createObjectNode().put("id",mine.get("id").asText())
                .put("status","PASSED").put("verdict","PASSED").put("revision",3));
            assertThat(send(ownPath+"/submit",submit,200)).isEqualTo(confirmation);
            send(ownPath+"/submit",submit.deepCopy().put("expectedRevision",2),409);
            send(ownPath+"/submit",submit.deepCopy().put("requestId",UUID.randomUUID().toString()),404);
            mvc.perform(get(API+ownPath).session(session).header(HEADER,id)).andExpect(status().isNotFound());
            assertThat(read("inspections?product="+product).size()).isZero();
            assertThat(raw.queryForObject("SELECT count(*) FROM quality_file WHERE inspection_id=?::uuid",
                Integer.class,mine.get("id").asText())).isOne();
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code='quality.inspection.view'");
        }
        forbiddenTransition(UUID.fromString(draft.path("id").asText()),"FAILED",1);
        assertThat(history.path("revision").asInt()).isEqualTo(2);
        assertThat(history.path("canDelete").asBoolean()).isTrue();
        assertThat(read(path).path("deleteRequiresReason").asBoolean()).isTrue();
        var deletion=json.createObjectNode().put("expectedVersion",2);
        send(path+"/discard",deletion,400);
        deletion.put("reason","  重复开单  ");
        send(path+"/discard",deletion,200);
        send(path+"/discard",deletion,404);
        send(path+"/submit",batch,404);
        send(path+"/measure",reading(2,0,"41"),404);
        assertThat(read("inspections").toString()).doesNotContain(draft.path("id").asText());
        for(String hidden:List.of(path,path+"/photos/"+result.path("photos").get(0).asText()))
            mvc.perform(get(API+hidden).session(session).header(HEADER,id)).andExpect(status().isNotFound());
        assertThat(raw.queryForObject("""
            SELECT count(*) FROM quality_receipt r JOIN sys_operation_log l
              ON l.target_id::text=r.payload->>'discardedDraft' AND l.operated_by=r.actor
            WHERE l.target_id=?::uuid AND l.success AND l.action_code='DELETE'
              AND l.before_state->>'status'='PASSED' AND l.after_state->>'voidReason'='重复开单'
              AND r.payload->>'originalStatus'='PASSED' AND r.payload->>'reason'='重复开单'
              AND r.payload->>'deletedAt' IS NOT NULL
            """,Integer.class,draft.path("id").asText())).isOne();
        failedDeletion(open,foreign);
        inspectionLifecycle(open);
    }

    private void forbiddenTransition(UUID report,String status,int step) {
        assertThatThrownBy(()->raw.update("UPDATE quality_inspection SET status=?,revision=revision+? WHERE id=?",status,step,report))
            .isInstanceOf(org.springframework.dao.DataAccessException.class).hasStackTraceContaining("Invalid quality transition");
    }

    private void inspectionLifecycle(ObjectNode open) throws Exception {
        var create=open.deepCopy().put("requestId",UUID.randomUUID().toString()).put("intent","save")
            .put("replaceReadings",true).put("remark","首次抽检");
        create.remove(List.of("purpose","mold","heat"));
        create.putArray("readings").add(reading(0,0,"43"));
        create.putArray("photos").addObject().put("mime","image/jpeg").put("name","first.jpg").put("data",image("jpg"));
        var draft=send("inspections",create,200);
        assertThat(send("inspections",create,200)).isEqualTo(draft);
        assertThat(draft.path("reportNo").asText()).startsWith("JY-");
        assertThat(draft.at("/report/remark").asText()).isEqualTo("首次抽检");
        var id=UUID.fromString(draft.path("id").asText());
        var path="inspections/"+id;
        var tasks="SELECT count(*) FROM collab_task WHERE summary_code='QUALITY_FAILED' AND summary_params->>'link'=? AND status='OPEN'";
        forbiddenTransition(id,"PASSED",1);
        forbiddenTransition(id,"DRAFT",0);
        send(path+"/save",cmd(1).put("remark","a"+(char)0+"b"),400);
        send(path+"/submit",cmd(0),409);
        send(path+"/submit",cmd(1),400);
        var audit=cmd(1);
        audit.putArray("readings").add(reading(0,0,"42").put("sample",2));
        var failed=send(path+"/submit",audit,200);
        assertThat(failed.path("status").asText()).isEqualTo("FAILED");
        assertThat(failed.at("/report/auditor").asText()).isNotBlank();
        assertThat(failed.at("/report/auditedAt").asText()).isNotBlank();
        drainEvents();
        assertThat(raw.queryForObject(tasks,Integer.class,API+path)).isPositive();
        send(path+"/save",cmd(3),409);
        send(path+"/unaudit",cmd(2),409);
        var admin=session;
        try {
            session=loginRecorder();
            send(path+"/unaudit",cmd(3),403);
            send(path+"/void",cmd(3),403);
        } finally {session=admin;}
        var reversed=send(path+"/unaudit",cmd(3),200);
        assertThat(reversed.path("status").asText()).isEqualTo("DRAFT");
        assertThat(raw.queryForObject(tasks,Integer.class,API+path)).isZero();
        send(path+"/submit",audit,409);
        // Legacy lookup receipts without a revision must not replay a draft as an audit.
        assertThat(raw.update("UPDATE quality_receipt SET result=result-'revision' WHERE request_id=?::uuid",
                audit.path("requestId").asText())).isOne();
        send(path+"/submit",audit,409);
        var edit=cmd(4).put("replaceReadings",true);
        edit.putArray("readings").add(reading(0,0,"42")).add(reading(0,0,"44").put("sample",2));
        edit.putArray("keepPhotos");
        edit.putArray("photos").addObject().put("mime","image/jpeg").put("name","new.jpg").put("data",image("jpg"));
        var second=send(path+"/submit",edit,200);
        assertThat(second.path("status").asText()).isEqualTo("FAILED");
        assertThat(second.path("photos").size()).isOne();
        assertThat(second.path("photos")).isNotEqualTo(draft.path("photos"));
        assertThat(raw.queryForObject("SELECT count(*) FROM quality_file WHERE inspection_id=?",Integer.class,id)).isEqualTo(2);
        assertThat(raw.queryForObject("SELECT count(*) FROM quality_measurement WHERE inspection_id=?",Integer.class,id)).isEqualTo(4);
        drainEvents();
        assertThat(raw.queryForObject(tasks,Integer.class,API+path)).isPositive();
        var cancel=cmd(6).put("reason","重复送检");
        var voided=send(path+"/void",cancel,200);
        assertThat(voided.path("status").asText()).isEqualTo("VOIDED");
        assertThat(read("inspections?status=VOIDED&q="+draft.path("reportNo").asText()).get(0).path("id")).isEqualTo(draft.get("id"));
        assertThat(raw.queryForObject(tasks,Integer.class,API+path)).isZero();
        for(String action:List.of("save","submit","unaudit","void"))send(path+"/"+action,cmd(7),409);
        send(path+"/discard",cmd(7),400);
        forbiddenTransition(id,"DRAFT",1);
        var discard=cmd(7).put("reason","重复送检");
        send(path+"/discard",discard,200);
        send(path+"/discard",discard,200);
        send(path+"/discard",discard.deepCopy().put("reason","其他原因"),409);
        send("inspections/"+UUID.randomUUID()+"/discard",discard,409);
        assertThat(raw.queryForObject("""
            SELECT count(DISTINCT action_code) FROM sys_operation_log WHERE target_id=? AND success
            AND action_code IN ('CREATE','SAVE_DRAFT','AUDIT','REVERSE_AUDIT','VOID','DELETE')
            """,Integer.class,id)).isEqualTo(6);
        var spare=send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),200);
        assertThat(send("inspections/"+spare.path("id").asText()+"/void",cmd(0).putNull("reason"),200).path("status").asText()).isEqualTo("VOIDED");

        var code=recorderCode();
        var sparePath="inspections/"+spare.path("id").asText()+"/discard";
        var replay=cmd(1).put("reason","重复送检");
        try {
            session=loginRecorder(code);
            send(path+"/discard",discard,403);
            setRecorderRole(code,"ADMIN","ADMIN");
            session=loginInspector(code);
            send(sparePath,replay,200);
            send(sparePath,replay,200);
            setRecorderRole(code,code,"MEMBER");
            session=loginInspector(code);
            send(sparePath,replay,403);
        } finally {session=admin;}

        send("inspections",create.deepCopy().put("intent",false),400);
        send("inspections",create.deepCopy().set("intent",json.createArrayNode()),400);
        var firstAudit=create.deepCopy().put("intent","submit").put("requestId",UUID.randomUUID().toString());
        firstAudit.withArray("readings").add(reading(0,0,"42").put("sample",2));
        var issued=send("inspections",firstAudit,200);
        assertThat(issued.path("status").asText()).isEqualTo("FAILED");
        assertThat(send("inspections",firstAudit,200)).isEqualTo(issued);
        send("inspections",firstAudit.deepCopy().put("remark","不同请求"),409);
        assertThat(raw.queryForObject("SELECT count(*) FROM collab_event WHERE kind='QUALITY_FAILED' AND source_id=?::uuid",
            Integer.class,issued.path("id").asText())).isOne();
        String reason=new String(Character.toChars(0x20000)).repeat(200);
        String voidPath="inspections/"+issued.path("id").asText()+"/void";
        send(voidPath,cmd(2).put("reason",reason+"字"),400);
        assertThat(send(voidPath,cmd(2).put("reason",reason),200).at("/report/voidReason").asText()).isEqualTo(reason);
    }

    private void drainEvents() {
        TenantContext.setTenant(account);
        try { context.getBean(EventPump.class).drain(); } finally { TenantContext.clear(); }
    }

    private void failedDeletion(ObjectNode open,UUID foreign) throws Exception {
        var draft=send("inspections",open.deepCopy().put("requestId",UUID.randomUUID().toString()),200);
        assertThat(draft.path("ownDraft").asBoolean()).isTrue();
        var inspection=UUID.fromString(draft.get("id").asText());
        var path="inspections/"+inspection;
        var batch=cmd(0);
        batch.putArray("readings").add(reading(0,0,"43")).add(reading(0,0,"42").put("sample",2));
        assertThat(send(path+"/submit",batch,200).path("status").asText()).isEqualTo("FAILED");
        drainEvents();
        var link=API+path;
        var tasks="SELECT count(*) FROM collab_task WHERE summary_code='QUALITY_FAILED' AND summary_params->>'link'=?";
        var count=raw.queryForObject(tasks+" AND status='OPEN'",Integer.class,link);
        assertThat(count).isPositive();
        var events=" WHERE kind='QUALITY_FAILED' AND source_id=?";
        assertThat(raw.update("""
            UPDATE collab_event SET processed_at=NULL,error_code='NO_QUALITY_RECIPIENT',next_retry_at=NULL,version=version+1
            """+events,inspection)).isOne();
        var deletion=json.createObjectNode().put("expectedVersion",1).put("reason","误录读数");
        send(path+"/discard",deletion,409);
        deletion.put("expectedVersion",2);
        // A newly eligible recipient has no existing dedup key to mask an erroneous replay.
        var admin=session;
        try {
            session=loginRecorder();
            assertThat(read(path).path("canDelete").asBoolean()).isFalse();
            send(path+"/discard",deletion,403);
            assertThat(read("inspections/"+foreign).get("ownDraft").asBoolean()).isFalse();
            send("inspections/"+foreign+"/discard",cmd(0),403);
        } finally { session=admin; }
        assertThat(raw.queryForObject(tasks+" AND status='OPEN'",Integer.class,link)).isEqualTo(count);
        send(path+"/discard",deletion,200);
        mvc.perform(get(API+path).session(session).header(HEADER,id)).andExpect(status().isNotFound());
        assertThat(raw.queryForObject(tasks+" AND status='CANCELLED' AND completion_reason='INVALIDATED' AND completed_at IS NOT NULL",
            Integer.class,link)).isEqualTo(count);
        var closed="SELECT processed_at IS NOT NULL AND error_code IS NULL AND next_retry_at IS NULL FROM collab_event"+events;
        assertThat(raw.queryForObject(closed,Boolean.class,inspection)).isTrue();
        raw.update("UPDATE collab_event SET processed_at=NULL,error_code='NO_QUALITY_RECIPIENT',version=version+1"+events,inspection);
        purchasePost("/api/collaboration/events/replay","{}",200);
        drainEvents();
        assertThat(raw.queryForObject(closed,Boolean.class,inspection)).isTrue();
        assertThat(raw.queryForObject(tasks,Integer.class,link)).isEqualTo(count);
        assertThat(raw.queryForObject(tasks+" AND status='OPEN'",Integer.class,link)).isZero();
    }

    private void setRecorderRole(String code,String role,String kind) {
        assertThat(platform.update("""
            UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?),role_code=?
            WHERE user_id=(SELECT id FROM sys_user WHERE username=?) AND account_set_id=?::uuid
            """,role,kind,code,id)).isOne();
    }

    private String recorderCode() {
        return "QC"+UUID.randomUUID().toString().substring(0,8).toUpperCase(Locale.ROOT);
    }

    private org.springframework.mock.web.MockHttpSession loginRecorder() throws Exception {
        return loginRecorder(recorderCode());
    }

    private org.springframework.mock.web.MockHttpSession loginRecorder(String code) throws Exception {
        var role=platform.queryForObject("INSERT INTO sys_role(code,name) VALUES(?,?) RETURNING id",UUID.class,code,code);
        platform.update("""
            INSERT INTO sys_permission(id,role_id,permission_code,enabled)
            SELECT gen_random_uuid(),?,permission_code,true FROM sys_permission_catalog
            WHERE permission_code IN ('quality.inspection.record','quality.inspection.view')
            """,role);
        var user=platform.queryForObject("""
            INSERT INTO sys_user(username,display_name,password_hash)
            SELECT ?,'普通检验员',password_hash FROM sys_user WHERE username=? RETURNING id
            """,UUID.class,code,owner);
        platform.update("INSERT INTO sys_user_role(user_id,role_id) VALUES(?,?)",user,role);
        platform.update("INSERT INTO sys_user_account_set(user_id,account_set_id,role_id,role_code) VALUES(?,?::uuid,?,'MEMBER')",user,id,role);
        return loginInspector(code);
    }

    private org.springframework.mock.web.MockHttpSession loginInspector(String code) throws Exception {
        var login=Map.of("username",code,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode",account.get("code"));
        return (org.springframework.mock.web.MockHttpSession)mvc.perform(post("/api/system/login")
            .contentType("application/json").content(json.writeValueAsString(login)))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
    }
}
