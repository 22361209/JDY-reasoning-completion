package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import java.util.zip.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class SalesCatalogAndInquiryTest extends HttpSecurityFixture {
    static final String C="/api/sales/catalog", P="/api/sales/prospects", I="/api/sales/inquiries";
    final ObjectMapper json=new ObjectMapper();
    JdbcTemplate db;
    UUID product,actor;
    byte[] png;
    String databaseId,code;

    @BeforeEach void open() throws Exception {
        code="CAT"+UUID.randomUUID().toString().substring(0,8).toUpperCase(Locale.ROOT);
        var account=NativeFixture.create(lifecycle,platform,owner,code);
        id=account.get("id").toString();
        databaseId=account.get("databaseId").toString();
        db=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        db.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(code);
        actor=platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        product=db.queryForObject("SELECT id FROM md_product WHERE code='CP-001'",UUID.class);
        var image=new ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(32,16,1),"png",image);
        png=image.toByteArray();
    }

    private byte[] call(MockHttpServletRequestBuilder req,int expected) throws Exception {
        var res=mvc.perform(req.header(HEADER,id).session(session)).andReturn().getResponse();
        if (res.getStatus()!=expected) fail("HTTP "+res.getStatus()+" expected "+expected+" "+res.getContentAsString());
        return res.getContentAsByteArray();
    }
    private JsonNode send(MockHttpServletRequestBuilder req,Object payload,int expected) throws Exception {
        return json.readTree(call(req.contentType("application/json").content(json.writeValueAsBytes(payload)),expected));
    }
    private void permission(String key,boolean enabled) {
        platform.update("""
            UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN')
            AND permission_code LIKE ?
            """,enabled,key);
    }
    private ObjectNode preview(ObjectNode body) throws Exception {
        var result=send(post(I+"/preview"),body,200);
        return body.put("previewToken",result.required("previewToken").asText());
    }

    @Test void upgradePreservesLegacyWeightButRejectsNewViolations() throws Exception {
        // Only reset this test's disposable tenant, after disabling its route from FIRST.
        mvc.perform(patch("/api/system/account-sets/"+code+"/enabled").session(loginAccount("FIRST"))
            .contentType("application/json").content("{\"enabled\":false}")).andExpect(status().isOk());
        assertThat(db.queryForObject("SELECT account_set_id::text FROM tenant_runtime_state",String.class)).isEqualTo(id);
        var old=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource())
            .locations("classpath:db/tenant/migration").target("16").cleanDisabled(false).load();
        old.clean();
        assertThat(old.migrate().migrationsExecuted).isEqualTo(16);
        assertThat(db.update("UPDATE md_product SET net_weight=2,gross_weight=1 WHERE code='CP-001'")).isOne();
        var upgrade=org.flywaydb.core.Flyway.configure().dataSource(db.getDataSource())
            .locations("classpath:db/tenant/migration").target("17").load();
        assertThat(upgrade.migrate().migrationsExecuted).isOne();
        assertThat(db.queryForObject("""
            SELECT net_weight_kg=2 AND gross_weight_kg=1 FROM md_product WHERE code='CP-001'
            """,Boolean.class)).isTrue();
        assertThatThrownBy(()->db.update("""
            INSERT INTO md_product(code,name,unit,product_category_id,unit_id,net_weight_kg,gross_weight_kg)
            SELECT 'WRONG',name,unit,product_category_id,unit_id,2,1 FROM md_product WHERE code='CP-001'
            """)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class)
            .hasMessageContaining("md_product_weight_order");
        assertThatThrownBy(()->db.update("UPDATE md_product SET net_weight_kg=2,gross_weight_kg=1 WHERE code='CP-001'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class).hasMessageContaining("md_product_weight_order");
        assertThat(db.update("UPDATE md_product SET enabled=false WHERE code='CP-001'")).isOne();
        assertThat(db.update("UPDATE md_product SET gross_weight_kg=2 WHERE code='CP-001'")).isOne();
    }

    @Test void existingCustomerBlocksCreateRenameAndPromotion() throws Exception {
        db.update("INSERT INTO md_customer(code,name,short_name) VALUES('FORMAL','Alpha GmbH','Ａlpha Co')");
        var clash=Map.of("shortName"," alpha  co ","countryRegion","DE","contactInfo","Ann","expectedVersion",0);
        assertThat(send(post(P),clash,409).path("message").asText()).contains("正式客户");
        send(post(P),Map.of("shortName","ALPHA GMBH","countryRegion","DE","contactInfo","Ann"),409);
        var prospect=send(post(P),Map.of("shortName","Other","countryRegion","DE","contactInfo","Ann"),200);
        String pid=prospect.required("id").asText();
        send(put(P+"/"+pid),clash,409);
        var meta=preview(json.createObjectNode().put("text","CP-001").put("customerType","PROSPECT").put("prospectId",pid));
        meta.put("requestId",UUID.randomUUID().toString());
        call(post(I+"/export-receipt").contentType("application/json").content(meta.toString()),200);
        db.update("INSERT INTO md_customer(code,name,short_name) VALUES('LATE','New customer',' OTHER ')");
        send(post(P+"/"+pid+"/promote"),Map.of("expectedVersion",0),409);
        assertThat(db.queryForObject("""
            SELECT count(*) FROM sales_prospect p JOIN sales_inquiry_record i ON i.prospect_id=p.id
            WHERE p.id=?::uuid AND p.status='ACTIVE' AND p.version=0 AND p.short_name='Other'
              AND i.customer_type='PROSPECT' AND i.customer_id IS NULL AND p.promoted_customer_id IS NULL
            """,Integer.class,pid)).isOne();
        assertThat(db.queryForObject("SELECT count(*) FROM md_customer WHERE name='Other'",Integer.class)).isZero();
    }

    @Test void largeRawWorkbookBypassesMultipartLimit() throws Exception {
        String config=Files.readString(Path.of("../infra/nginx.prod.conf"));
        assertThat(config).contains("client_max_body_size 15m;");
        String route=config.substring(config.indexOf("location ~ ^/api/sales/inquiries/(preview|check_preview|export-receipt|export-drawings)$ {"),config.indexOf("location /api/ {"));
        assertThat(config).doesNotContain("location /api/sales/inquiries/ {").containsOnlyOnce("client_max_body_size 256m;");
        assertThat(route).doesNotContain("add_header").contains("client_max_body_size 256m;","proxy_request_buffering off;",
            "proxy_http_version 1.1;","if ($request_origin != $expected_origin) { return 403; }");
        assertThat(config.substring(config.indexOf("location /api/ {"))).doesNotContain("client_max_body_size 256m;");
        assertThat(context.getEnvironment().getProperty("spring.servlet.multipart.max-file-size")).isEqualTo("10MB");
        var small=new ByteArrayOutputStream();
        try (var book=new XSSFWorkbook()) {
            var sheet=book.createSheet("large");
            sheet.createRow(0).createCell(0).setCellValue("OE");
            sheet.createRow(1).createCell(0).setCellValue("CP-001");
            book.write(small);
        }
        var bytes=new ByteArrayOutputStream(18*1024*1024);
        try (var out=new ZipOutputStream(bytes);
             var in=new ZipInputStream(new ByteArrayInputStream(small.toByteArray()))) {
            for (ZipEntry e;(e=in.getNextEntry())!=null;) {
                out.putNextEntry(new ZipEntry(e.getName()));
                in.transferTo(out);
                out.closeEntry();
            }
            out.setLevel(Deflater.NO_COMPRESSION);
            out.putNextEntry(new ZipEntry("xl/media/image1.png"));
            out.write(png);
            byte[] block=new byte[65536];
            for (int i=0;i<17*16;i++) out.write(block);
            out.closeEntry();
        }
        assertThat(bytes.size()).isGreaterThan(16*1024*1024);
        var result=json.readTree(upload("/preview",bytes.toByteArray(),json.createObjectNode(),200));
        assertThat(result.at("/rows/0/productId").asText()).isEqualTo(product.toString());
    }

    @Test void workbookSelectionAndPayloadLimits() throws Exception {
        var bytes=new ByteArrayOutputStream();
        try (var book=new XSSFWorkbook()) {
            book.createSheet("封面");
            book.createSheet("零件").createRow(0).createCell(0).setCellValue("CP-001");
            book.write(bytes);
        }
        var meta=json.createObjectNode();
        var cover=json.readTree(upload("/preview",bytes.toByteArray(),meta,200));
        assertThat(cover.required("rows").size()).isZero();
        assertThat(cover.at("/sheets/1").asText()).isEqualTo("零件");
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(bytes.toByteArray()))) {
            book.getSheetAt(0).createRow(0).createCell(0).setCellValue("长".repeat(513));
            bytes.reset();
            book.write(bytes);
        }
        upload("/preview",bytes.toByteArray(),meta,400);
        var names=json.readTree(upload("/preview?sheetsOnly=true",bytes.toByteArray(),meta,200));
        assertThat(names.required("sheets")).isEqualTo(cover.required("sheets"));
        assertThat(names.has("rows")).isFalse();
        var data=json.readTree(upload("/preview",bytes.toByteArray(),meta.put("sheet","零件"),200));
        assertThat(data.at("/rows/0/productId").asText()).isEqualTo(product.toString());
        call(post(I+"/preview").contentType("application/octet-stream").with(request->{
            var oversized=new org.springframework.mock.web.MockHttpServletRequest(request.getServletContext(),request.getMethod(),request.getRequestURI()) {
                @Override public long getContentLengthLong() { return 256L*1024*1024+1; }
            };
            oversized.setSession(request.getSession());
            oversized.addHeader(HEADER,id);
            oversized.setContentType("application/octet-stream");
            return oversized;
        }),413);
        db.update("""
            WITH products AS (
              INSERT INTO md_product(code,name,unit,unit_id,product_category_id)
              SELECT 'BIG-'||i,p.name,p.unit,p.unit_id,p.product_category_id FROM md_product p,generate_series(1,52) i
              WHERE p.id=? RETURNING id
            ), drawings AS (
              INSERT INTO quality_drawing(id,product_id,version,status)
              SELECT gen_random_uuid(),id,1,'PUBLISHED' FROM products RETURNING id
            )
            INSERT INTO quality_file(id,version,drawing_id,kind,ordinal,mime,bytes,sha256)
            SELECT gen_random_uuid(),1,id,'ORIGINAL',0,'image/png',10485760,repeat('a',64) FROM drawings
            """,product);
        var req=preview(json.createObjectNode().put("text",String.join("\n",
            db.queryForList("SELECT code FROM md_product WHERE code LIKE 'BIG-%'",String.class))));
        send(post(I+"/export-drawings"),req,413);
    }

    @Test void tokenExpiryBindingAndConcurrentRetries() throws Exception {
        var req=json.createObjectNode().put("text","CP-001").put("mode","TAX_INCLUDED")
            .put("publicTaxNote","甲").put("requestId",UUID.randomUUID().toString());
        req.putObject("includedPrices").put("1","1e99999999");
        send(post(I+"/preview"),req,400);
        req.putObject("includedPrices").put("1","0.00125");
        req.putObject("priceProducts").put("1",UUID.randomUUID().toString());
        send(post(I+"/preview"),req,409);
        req.putObject("priceProducts").put("1",product.toString());
        preview(req);
        send(post(I+"/check_preview"),req.deepCopy().put("publicTaxNote","乙"),409);
        var expired=req.deepCopy().put("previewToken","1000000000"+req.get("previewToken").asText().substring(10));
        assertThat(send(post(I+"/check_preview"),expired,409).path("message").asText()).contains("过期");
        var missing=req.deepCopy();
        missing.remove("requestId");
        assertThat(send(post(I+"/export-receipt"),missing,400).path("message").asText()).contains("请求号");
        assertThat(db.queryForObject("SELECT count(*) FROM sales_inquiry_record",Integer.class)).isZero();
        race(I+"/export-receipt",req.toString());
        call(post(I+"/export-receipt").contentType("application/json").content(req.toString()),200);
        assertThat(db.queryForObject("SELECT count(*) FROM sales_inquiry_record",Integer.class)).isOne();
        var different=preview(req.deepCopy().put("publicTaxNote","乙"));
        assertThat(different.required("requestId")).isEqualTo(req.required("requestId"));
        assertThat(different.required("previewToken")).isNotEqualTo(req.required("previewToken"));
        assertThat(send(post(I+"/export-receipt"),different,409).path("message").asText()).contains("数据已变化");
        assertThat(db.queryForObject("SELECT preview_token FROM sales_inquiry_record",String.class))
            .isEqualTo(req.required("previewToken").asText());
        var prospect=send(post(P),Map.of("shortName","Race","countryRegion","FR","contactInfo","Alice"),200);
        race(P+"/"+prospect.get("id").asText()+"/promote","{\"expectedVersion\":0}");
        assertThat(db.queryForObject("SELECT count(*) FROM md_customer WHERE name='Race'",Integer.class)).isOne();
    }

    private void race(String path,String body) throws Exception {
        var start=new java.util.concurrent.CyclicBarrier(2);
        try (var threads=java.util.concurrent.Executors.newFixedThreadPool(2)) {
            java.util.concurrent.Callable<org.springframework.mock.web.MockHttpServletResponse> call=()->{
                start.await(10,java.util.concurrent.TimeUnit.SECONDS);
                return mvc.perform(post(path).session(session).header(HEADER,id).contentType("application/json").content(body))
                    .andReturn().getResponse();
            };
            var a=threads.submit(call);
            var b=threads.submit(call);
            var results=List.of(a.get(),b.get());
            if (path.equals(I+"/export-receipt")) {
                assertThat(results).extracting(r->r.getStatus()).containsExactly(200,200);
                var saved=db.queryForObject("SELECT id::text FROM sales_inquiry_record",String.class);
                assertThat(results).extracting(r->r.getHeader("X-Inquiry-Id")).containsExactly(saved,saved);
            } else {
                assertThat(results).extracting(r->r.getStatus()).contains(200).allMatch(status->status==200 || status==409);
            }
        }
    }

    @Test void materialReferencesAreSharedSignedAndBounded() throws Exception {
        var customer=db.queryForObject("SELECT id FROM md_customer WHERE enabled LIMIT 1",UUID.class);
        String insert="""
            WITH mappings AS (
              INSERT INTO md_product_partner_code(product_id,partner_type,customer_id,partner_product_code)
              SELECT ?,'CUSTOMER',?,'CONTRACT-'||i FROM generate_series(?,?) AS i RETURNING id
            )
            INSERT INTO md_product_partner_price(mapping_id,currency_code,unit_price,tax_included,tax_rate,created_by,updated_by)
            SELECT id,'CNY',65,true,10,?,? FROM mappings
            """;
        db.update(insert,product,customer,1,50,actor,actor);
        var req=json.createObjectNode().put("text","CP-001\n".repeat(20000))
            .put("customerType","CUSTOMER").put("customerId",customer.toString());
        var result=send(post(I+"/preview"),req,200);
        assertThat(result.required("materialRefs").size()).isOne();
        var ref=result.required("materialRefs").required(product.toString());
        assertThat(ref.required("customerContracts").size()).isEqualTo(50);
        assertThat(result.required("rows").size()).isEqualTo(20000);
        assertThat(result.findValues("customerContracts")).hasSize(1);
        assertThat(result.findValues("available")).hasSize(1);
        assertThat(result.at("/rows/19999/candidates/0/productId").asText()).isEqualTo(product.toString());
        var token=result.required("previewToken").asText();
        req.put("previewToken",token);
        assertThat(send(post(I+"/check_preview"),req,200).required("previewToken").asText()).isEqualTo(token);
        db.update(insert,product,customer,51,51,actor,actor);
        send(post(I+"/check_preview"),req,409);
        db.update(insert,product,customer,52,10001,actor,actor);
        req.put("text","CP-001");
        assertThat(send(post(I+"/preview"),req,400).path("message").asText()).contains("10000");
    }

    @Test void catalogMasterSwitchBatchAndCompleteExport() throws Exception {
        assertThat(db.queryForObject("SELECT catalog_visible FROM md_product WHERE id=?",Boolean.class,product)).isTrue();
        assertThat(db.queryForObject("SELECT catalog_visible FROM md_product WHERE code='PJ-014'",Boolean.class)).isFalse();
        String batch="/api/master-data/product/batch-attributes";
        var target=Map.of("id",product,"version",0);
        var payload=Map.of("requestId",UUID.randomUUID(),"rows",List.of(target,Map.of("id",UUID.randomUUID(),"version",0)),
            "changes",Map.of("catalogVisible",false,"brand","437"));
        permission("master.product.write",false);
        try { send(post(batch),payload,403); }
        finally { permission("master.product.write",true); }
        send(post(batch),Map.of("requestId",UUID.randomUUID(),"rows",List.of(Map.of("id",product,"version",0.5)),
            "changes",Map.of("catalogVisible",false)),400);
        var result=send(post(batch),payload,200);
        assertThat(result.path("succeeded").asInt()).isOne();
        assertThat(result.path("skipped").size()).isOne();
        assertThat(send(post(batch),payload,200)).isEqualTo(result);
        send(post(batch),Map.of("requestId",payload.get("requestId"),"rows",List.of(target),
            "changes",Map.of("brand","changed")),409);
        var fresh=new HashMap<String,Object>(payload);
        fresh.put("requestId",UUID.randomUUID());
        assertThat(send(post(batch),fresh,200).path("succeeded").asInt()).isZero();
        assertThat(db.queryForObject("SELECT audit_status='AUDITED' AND version=1 AND brand='437' FROM md_product WHERE id=?",
            Boolean.class,product)).isTrue();
        assertThat(json.readTree(call(get(C).param("q","CP001"),200)).size()).isZero();
        assertThat(json.readTree(call(get(I+"/products").param("q","CP-001"),200)).size()).isOne();
        call(get(C+"/"+product+"/image"),404);
        send(patch("/api/master-data/product/CP-001"),Map.of("expectedId",product,"version",1,"changes",Map.of("catalogVisible",true)),200);
        db.update("INSERT INTO md_product_oe(product_id,oe_no,number_kind) VALUES(?,'ABC-987 654','BRAND')",product);
        assertThat(json.readTree(call(get(C).param("q","abc98-76 54"),200)).size()).isOne();
        db.update("""
            INSERT INTO md_product(code,name,unit,unit_id,product_category_id,catalog_visible,audit_status)
            SELECT 'XL437-'||i,name,unit,unit_id,product_category_id,true,'AUDITED' FROM md_product,generate_series(1,1001) i WHERE id=?
            """,product);
        var last=json.readTree(call(get(C).param("q","XL437").param("size","20").param("page","51"),200));
        assertThat(last.size()).isOne();
        assertThat(last.required(0).required("total").asInt()).isEqualTo(1001);
        try (var wb=new XSSFWorkbook(new ByteArrayInputStream(call(get(C+"/export").param("q","XL437")
                .param("english","true").param("size","20").param("page","2"),200)))) {
            var sheet=wb.getSheetAt(0);
            assertThat(sheet.getSheetName()).isEqualTo("Product Catalog");
            assertThat(sheet.getRow(1).getCell(0).getStringCellValue()).isEqualTo("Item Code");
            assertThat(sheet.getPhysicalNumberOfRows()).isEqualTo(1004);
        }
    }

    @Test void draftsAndDisabledProductsCannotReachCustomers() throws Exception {
        var file=Map.of("name","a.png","type","image/png","size",png.length,
            "data","data:image/png;base64,"+Base64.getEncoder().encodeToString(png));
        for (boolean enabled:List.of(true,false)) {
            var code=enabled?"HIDDEN-DRAFT":"HIDDEN-DISABLED";
            var hidden=db.queryForObject("""
                INSERT INTO md_product(code,name,unit,unit_id,product_category_id,catalog_visible,audit_status,enabled,image_file_names,image_file_data)
                SELECT ?,name,unit,unit_id,product_category_id,true,?,?,'a.png',? FROM md_product WHERE id=? RETURNING id
                """,UUID.class,code,enabled?"DRAFT":"AUDITED",enabled,json.writeValueAsString(List.of(file)),product);
            assertThat(json.readTree(call(get(C).param("q",code),200)).size()).isZero();
            call(get(C+"/"+hidden+"/image"),404);
        }
        for (String english:List.of("true","false")) {
            var res=mvc.perform(get(C+"/export").header(HEADER,id).session(session).param("q","HIDDEN").param("english",english))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","private, no-store")).andReturn().getResponse();
            assertThat(res.getHeader("Content-Disposition")).contains("filename*=UTF-8''catalog.xlsx");
            try (var wb=new XSSFWorkbook(new ByteArrayInputStream(res.getContentAsByteArray()))) {
                assertThat(wb.getSheetAt(0).getPhysicalNumberOfRows()).isEqualTo(3);
                assertThat(wb.getAllPictures()).isEmpty();
            }
        }
    }

    @Test void templateManagementAndPriceBoundary() throws Exception {
        String manage=C+"/templates/manage";
        var draft=json.createObjectNode().put("name","437 Test").put("language"," en ").put("heading","BLD")
            .put("logo","").put("contact","").put("enabled",true).put("includePrice",true);
        draft.putArray("columns").add("price").add("bld");
        draft.put("requestId",UUID.randomUUID().toString());
        send(post(manage),draft.deepCopy().put("heading","中文抬头"),400);
        var id=send(post(manage),draft,200).required("id").asText();
        assertThat(send(post(manage),draft,200).required("id").asText()).isEqualTo(id);
        assertThat(json.readTree(call(get(manage).param("size","1"),200)).required(0).has("logo")).isFalse();
        assertThat(json.readTree(call(get(manage+"/"+id),200)).has("logo")).isTrue();
        draft.put("heading","Other");
        send(post(manage),draft,409);
        draft.put("requestId",UUID.randomUUID().toString()).put("id",id).put("version",0.5);
        send(post(manage),draft,400);
        draft.put("version","0");
        send(post(manage),draft,400);
        draft.put("id",id).put("version",0).put("primary",true);
        send(post(manage),draft,200);
        send(post(manage),draft,200);
        draft.put("requestId",UUID.randomUUID().toString());
        send(post(manage),draft,409);
        permission("sales.catalogPrice.read",false);
        try {
            call(get(C+"/export").param("english","true").param("templateId",id),403);
            assertThat(json.readTree(call(get(C+"/templates"),200)).toString()).doesNotContain(id);
        } finally { permission("sales.catalogPrice.read",true); }
        call(get(C+"/export").param("templateId",id),400);
        db.update("""
            INSERT INTO export_template(name,language,heading,columns_json)
            SELECT 'CAP-'||i,'zh','BLD','["bld"]' FROM generate_series(1,47) i
            """);
        var extra=draft.deepCopy().put("requestId",UUID.randomUUID().toString()).put("name","Too many").put("primary",false);
        extra.remove(List.of("id","version"));
        send(post(manage),extra,400);
        assertThat(json.readTree(call(get(C+"/templates"),200)).size()).isEqualTo(50);
        permission("system.print_template.manage",false);
        try { call(get(manage),403); }
        finally { permission("system.print_template.manage",true); }
    }

    @Test void catalogAndFeedbackWithScopedLookups() throws Exception {
        for (String path:List.of(C,C+"/export",C+"/"+product+"/image",P,I,I+"/customers",I+"/products"))
            mvc.perform(get(path).session(session)).andExpect(status().isConflict())
                .andExpect(header().string("X-Account-Conflict","true"));
        var lookup=json.readTree(call(get(I+"/products").param("q","cp-001"),200));
        assertThat(lookup.size()).isEqualTo(1);
        assertThat(lookup.get(0).size()).isEqualTo(4);
        assertThat(lookup.at("/0/id").asText()).isEqualTo(product.toString());
        assertThat(lookup.at("/0/version").isNumber()).isTrue();
        assertThat(json.readTree(call(get(I+"/customers").param("q","KH-001"),200)).at("/0/code").asText()).isEqualTo("KH-001");
        db.update("INSERT INTO md_product_vehicle(product_id,name_zh,name_en) VALUES(?,'样车','Example')",product);
        db.update("INSERT INTO md_product_oe(product_id,oe_no) VALUES(?,'97123456')",product);
        var file=Map.of("name","a.png","type","image/png","size",png.length,
            "data","data:image/png;base64,"+Base64.getEncoder().encodeToString(png));
        db.update("UPDATE md_product SET image_file_names='a.png',image_file_data=? WHERE id=?",
            json.writeValueAsString(List.of(file)),product);
        assertThat(call(get(C+"/"+product+"/image"),200)).isEqualTo(png);
        var profile=Map.of("expectedVersion",0,"brandSeries","TEST","itemNameEn","arm",
            "catalogVisibleZh",true,"catalogVisibleEn",true);
        send(put(C+"/"+product),Map.of("expectedVersion",0,"brandSeries","a".repeat(121)),400);
        send(put(C+"/"+product),profile,200);
        send(put(C+"/"+product),profile,409);
        var path=C+"/"+product+"/packaging";
        permission("master.product.write",false);
        try { send(put(path),Map.of(),403); }
        finally { permission("master.product.write",true); }
        var box=json.createObjectNode().put("expectedVersion",0).put("packQty",12)
            .put("netWeightKg","9999999999.00000002").put("grossWeightKg","9999999999.00000001");
        send(put(path),box,400);
        send(put(path),box.deepCopy().put("grossWeightKg","1e99999999"),400);
        send(put(path),box.deepCopy().put("grossWeightKg","0.000000001"),400);
        send(put(path),box.put("grossWeightKg","9999999999.00000003"),200);
        send(put(path),box,409);
        assertThat(db.queryForObject("SELECT net_weight_kg::text FROM md_product WHERE id=? AND pack_qty=12",String.class,product))
            .isEqualTo("9999999999.00000002");
        var add=Map.of("productId",product,"expectedVersion",1,"number","RK-789012","kind","BRAND");
        send(post(I+"/feedback"),Map.of("productId",product,"expectedVersion",1,"number","Moog: ---","kind","BRAND"),400);
        send(post(I+"/feedback"),add,200);
        send(post(I+"/feedback"),add,409);
        assertThat(db.queryForObject("SELECT is_primary FROM md_product_oe WHERE product_id=? AND number_kind='BRAND'",Boolean.class,product)).isFalse();
        assertThat(db.queryForObject("SELECT oe_no FROM md_product WHERE id=?",String.class,product)).isNull();
        var row=json.readTree(call(get(C).param("item","ARM").param("model","example"),200)).required(0);
        assertThat(row.required("oeNo1").asText()).contains("97123456");
        assertThat(row.required("oeNo2").asText()).contains("RK-789012");
        try (var wb=new XSSFWorkbook(new ByteArrayInputStream(call(get(C+"/export").param("model","Example"),200)))) {
            assertThat(wb.getAllPictures()).hasSize(1);
        }
        send(post(I+"/feedback"),Map.of("productId",product,"expectedVersion",2,"kind","OE","number","A-9155599"),200);
        send(post(I+"/feedback"),Map.of("productId",product,"expectedVersion",3,"kind","OE","number","a9155599"),409);
        db.update("INSERT INTO md_product_oe(product_id,oe_no) SELECT id,'A9155599' FROM md_product WHERE code='PJ-014'");
        var match=send(post(I+"/preview"),Map.of("text","A9155599"),200);
        assertThat(match.at("/rows/0/status").asText()).isEqualTo("CONFLICT");
        db.update("UPDATE md_product SET enabled=false WHERE code='PJ-014'");
        assertThat(send(post(I+"/preview"),Map.of("text","PJ-014"),200).at("/rows/0/status").asText())
            .isEqualTo("DISABLED_BLOCKED");
        var mixed=send(post(I+"/preview"),Map.of("text","CP-001 / NEW-00789;NEW-00790"),200);
        assertThat(mixed.at("/rows/0/unmatchedNumbers").toString()).isEqualTo("[\"NEW-00789\",\"NEW-00790\"]");
        var todo=Map.of("number","NEW-00789","requestId",UUID.randomUUID(),"assigneeId",actor);
        var issued=send(post(I+"/tasks"),todo,200);
        assertThat(send(post(I+"/tasks"),todo,200)).isEqualTo(issued);
        assertThat(db.queryForObject("SELECT count(*) FROM collab_task WHERE remark LIKE '%NEW-00789%'",Integer.class)).isOne();
        assertThat(db.queryForObject("SELECT count(*) FROM sys_operation_log WHERE target_type='md_product'",Integer.class))
            .isGreaterThanOrEqualTo(2);
    }

    @Test void promoteAndInherit() throws Exception {
        var prospect=Map.of("shortName","NewCo","countryRegion","FR","contactInfo","Pierre");
        var created=send(post(P),prospect,200);
        assertThat(created.get("code").asText()).isEqualTo("POT-0001");
        send(post(P),Map.of("shortName"," newco  ","countryRegion","DE","contactInfo","A"),409);
        assertThat(db.queryForObject("SELECT count(*) FROM md_customer WHERE name='NewCo'",Integer.class)).isZero();
        var pid=created.get("id").asText();
        send(post(P),Map.of("shortName","Other","countryRegion","FR","contactInfo"," P I E R R E "),409);
        send(post(P),Map.of("shortName","x".repeat(121),"countryRegion","FR","contactInfo","Jean"),400);
        send(post("/api/master-data/customer"),Map.of("code","C-DUP","name","newco"),409);
        String customers="/api/master-data/customer";
        var contactCustomer=send(post(customers),Map.of("name","Unrelated","code","C-OK","phone","1234"),201);
        for (String field:List.of("contact","phone")) {
            String same="Ｐ i e r r e";
            assertThat(send(post(customers),Map.of("name","Different","code","C-X",field,same),409)
                .path("message").asText()).contains("联系方式");
            assertThat(send(patch(customers+"/C-OK"),Map.of("expectedId",contactCustomer.required("id").asText(),
                "version",0,"changes",Map.of(field,same)),409)
                .path("message").asText()).contains("联系方式");
        }
        assertThat(db.queryForObject("SELECT phone FROM md_customer WHERE code='C-OK'",String.class)).isEqualTo("1234");
        db.update("UPDATE sales_prospect SET owner_user_id=gen_random_uuid() WHERE id=?::uuid",pid);
        assertThat(send(post(P+"/"+pid+"/promote"),Map.of("expectedVersion",0),400).path("message").asText()).contains("负责人");
        db.update("UPDATE sales_prospect SET owner_user_id=? WHERE id=?::uuid",actor,pid);
        var body=json.createObjectNode().put("text","CP-001").put("customerType","PROSPECT").put("prospectId",pid);
        preview(body);
        for (int i=0;i<2;i++) {
            body.put("requestId",UUID.randomUUID().toString());
            call(post(I+"/export-receipt").contentType("application/json").content(body.toString()),200);
        }
        var promoted=send(post(P+"/"+pid+"/promote"),Map.of("expectedVersion",0),200);
        assertThat(send(post(P+"/"+pid+"/promote"),Map.of("expectedVersion",0),200)).isEqualTo(promoted);
        assertThat(db.queryForObject("""
            SELECT count(*) FROM sales_inquiry_record i JOIN sales_prospect p ON p.promoted_customer_id=i.customer_id
            WHERE p.status='PROMOTED' AND i.customer_type='CUSTOMER' AND i.prospect_id IS NULL AND i.customer_id=?::uuid
            """,Integer.class,promoted.get("customerId").asText())).isEqualTo(2);
        send(post(I+"/export-receipt"),body,409);
        assertThat(db.queryForObject("SELECT count(*) FROM md_customer WHERE name='NewCo'",Integer.class)).isOne();
    }

    private byte[] upload(String route,byte[] excel,ObjectNode meta,int status) throws Exception {
        return call(post(I+route).contentType("application/octet-stream").header("X-Inquiry-Request",
            Base64.getUrlEncoder().encodeToString(json.writeValueAsBytes(meta))).content(excel),status);
    }

    @Test void preservedWorkbookAndSnapshot() throws Exception {
        var bytes=new ByteArrayOutputStream();
        try (var book=new XSSFWorkbook()) {
            var sheet=book.createSheet("customer");
            sheet.createRow(0).createCell(0).setCellValue("OE");
            var row=sheet.createRow(1);
            row.createCell(0).setCellValue("CP-001");
            row.createCell(1).setCellFormula("_xlfn.IMAGE(A2)");
            var anchor=book.getCreationHelper().createClientAnchor();
            anchor.setCol1(2);
            anchor.setCol2(4);
            anchor.setRow1(1);
            anchor.setRow2(2);
            sheet.createDrawingPatriarch().createPicture(anchor,book.addPicture(png,6));
            book.write(bytes);
        }
        var excel=bytes.toByteArray();
        send(put(C+"/"+product+"/price"),Map.of("expectedVersion",0,"standardCatalogPrice","110.00"),200);
        var req=json.createObjectNode().put("mode","USD").put("exchangeRate",5).put("publicTaxNote","人民币机密");
        for (String mode:List.of("USD","TAX_EXCLUDED","UNPRICED")) {
            req.put("mode",mode).put("requestId",UUID.randomUUID().toString());
            if (!mode.equals("USD")) req.remove("exchangeRate");
            var result=json.readTree(upload("/preview",excel,req,200));
            assertThat(result.at("/rows/0/input/warnings/0").asText()).contains("EXTERNAL_IMAGE_LINK");
            req.put("previewToken",result.get("previewToken").asText());
            upload("/check_preview",excel,req,200);
            try (var book=new XSSFWorkbook(new ByteArrayInputStream(upload("/export-receipt",excel,req,200)))) {
                assertThat(book.getAllPictures().getFirst().getData()).isEqualTo(png);
                var sheet=book.getSheetAt(0);
                var row=sheet.getRow(1);
                assertThat(sheet.getDrawingPatriarch().getShapes()).hasSize(1);
                assertThat(row.toString()).doesNotContain("人民币机密","110.00","targetIncludedPrice");
                assertThat(row.getCell(row.getLastCellNum()-1).getStringCellValue())
                    .isEqualTo(mode.equals("USD")?"20.00":mode.equals("TAX_EXCLUDED")?"100":"CP-001");
            }
        }
        send(put(C+"/"+product+"/price"),Map.of("expectedVersion",1,"standardCatalogPrice",120),200);
        upload("/export-receipt",excel,req,409);
        var different=json.createObjectNode().put("mode","TAX_INCLUDED").put("text","CP-001\nCP-001");
        different.putObject("includedPrices").put("1",10).put("2",12);
        different.putObject("priceProducts").put("1",product.toString()).put("2",product.toString());
        preview(different);
        send(post(I+"/check_preview"),different,409);
        send(post(I+"/check_preview"),different.put("confirmDifferentPrices",true),200);
        assertThat(db.queryForObject("SELECT count(*) FROM sales_inquiry_record",Integer.class)).isEqualTo(3);
    }

    @Test void permissionsAndDrawings() throws Exception {
        db.update("""
            INSERT INTO md_cost_card(product_id,shape,basis,locked_kg,locked_price_kg,target_tax,updated_by)
            VALUES(?,'MANUAL_FALLBACK','NOMINAL',2,25,10,?)
            """,product,actor);
        db.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,status)
            SELECT 'CAT',id,current_date,'AUDITED' FROM md_customer WHERE enabled LIMIT 1
            """);
        db.update("""
            INSERT INTO sales_out_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount)
            SELECT h.id,1,?,w.id,1,92,92 FROM sales_out h,md_warehouse w WHERE h.bill_no='CAT' LIMIT 1
            """,product);
        var customer=db.queryForObject("SELECT customer_id::text FROM sales_out WHERE bill_no='CAT'",String.class);
        send(put(C+"/"+product+"/price"),Map.of("expectedVersion",0,"standardCatalogPrice","80.00"),200);
        db.update("""
            WITH mapping AS (
              INSERT INTO md_product_partner_code(product_id,partner_type,customer_id,partner_product_code)
              VALUES(?,'CUSTOMER',?::uuid,'C-289') RETURNING id
            )
            INSERT INTO md_product_partner_price(mapping_id,currency_code,unit_price,tax_included,tax_rate,created_by,updated_by)
            SELECT id,'CNY',65,true,10,?,? FROM mapping
            """,product,customer,actor,actor);
        var meta=json.createObjectNode().put("text","CP-001").put("customerType","CUSTOMER").put("customerId",customer);
        var full=send(post(I+"/preview"),meta,200);
        var row=full.required("materialRefs").required(product.toString());
        assertThat(row.required("targetIncludedPrice").asInt()).isEqualTo(50);
        assertThat(row.at("/customerContracts/0/price").asInt()).isEqualTo(65);
        assertThat(row.at("/customerHistory/price").asInt()).isEqualTo(92);
        assertThat(row.required("standardCatalogPrice").asInt()).isEqualTo(80);
        assertThat(row.required("available").decimalValue()).isNotNegative();
        assertThat(row.toString()).doesNotContain("suppliers","lockedPriceKg");
        // Seed the published artifact independently of the separate upload/render worker.
        UUID drawing=UUID.randomUUID(), file=UUID.randomUUID();
        db.update("INSERT INTO quality_drawing(id,product_id,version,status) VALUES(?,?,1,'PUBLISHED')",drawing,product);
        db.update("""
            INSERT INTO quality_file(id,version,drawing_id,kind,ordinal,mime,bytes,sha256)
            VALUES(?,1,?,'ORIGINAL',0,'image/png',?,encode(sha256(?),'hex'))
            """,file,drawing,png.length,png);
        var dir=com.bld.erp.system.tenant.PrivateImageRoot.root().resolve(id).resolve(databaseId).resolve(file.toString());
        Files.createDirectories(dir);
        try {
            Files.write(dir.resolve("1"),png,StandardOpenOption.CREATE_NEW);
            meta.put("previewToken",full.required("previewToken").asText());
            var zip=call(post(I+"/export-drawings").contentType("application/json").content(meta.toString()),200);
            try (var in=new ZipInputStream(new ByteArrayInputStream(zip))) {
                var entryName = in.getNextEntry().getName();
                assertThat(entryName).startsWith("CP-001_").endsWith(".png")
                    .doesNotContain("..", product.toString());
                assertThat(in.readAllBytes()).isEqualTo(png);
            }
            Files.write(dir.resolve("1"),new byte[png.length]);
            send(post(I+"/export-drawings"),meta,400);
        } finally {
            Files.deleteIfExists(dir.resolve("1"));
            Files.delete(dir);
            Files.delete(dir.getParent());
            Files.delete(dir.getParent().getParent());
        }
        var rights=List.of("master.supplierMaterialPrice.%","master.customerMaterialPrice.read","sales.catalogPrice.read",
            "quality.drawing.view","sales.catalog.manage","master.data.manage","master.product.write");
        try {
            rights.forEach(k->permission(k,false));
            var limited=send(post(I+"/preview"),meta,200);
            assertThat(limited.toString()).doesNotContain("targetIncludedPrice","standardCatalogPrice","customerHistory","customerContracts");
            assertThat(json.readTree(call(get(C),200)).toString()).doesNotContain("standardCatalogPrice");
            send(post(I+"/export-drawings"),meta,403);
            assertThat(json.readTree(call(get(I+"/customers"),200)).get(0).size()).isEqualTo(3);
            call(get(I+"/products"),403);
            send(post(I+"/feedback"),Map.of(),403);
            send(put(C+"/"+product+"/packaging"),Map.of(),403);
            permission("sales.inquiry.use",false);
            call(get(I+"/customers"),403);
            send(post(I+"/preview"),meta,403);
            permission("master.supplierMaterialPrice.%",true);
            send(post(I+"/preview"),meta,403);
        } finally {
            rights.forEach(k->permission(k,true));
            permission("sales.inquiry.use",true);
        }
    }
}
