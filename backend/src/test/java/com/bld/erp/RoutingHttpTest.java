package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

class RoutingHttpTest extends HttpSecurityFixture {
    private static final String API="/api/production/routings";
    private final ObjectMapper json=new ObjectMapper();
    private final String draft="""
        {"code":"GY-001","name":"焊接电泳","isTemplate":true,"status":"ENABLED","version":0,
         "steps":[{"seq":10,"stepName":"焊接","execMode":"IN_HOUSE","workshop":"西厂","nextDestination":"送电泳厂"},
                  {"seq":20,"stepName":"电泳","execMode":"OUTSOURCE","nextDestination":"入库"}]}
        """;

    private JsonNode call(MockHttpServletRequestBuilder request, int expected) throws Exception {
        var response=mvc.perform(request.session(session).header(HEADER,id).contentType("application/json"))
            .andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(expected);
        return json.readTree(response.getContentAsByteArray());
    }

    private JdbcTemplate db;
    private String product;
    private String accountCode;
    private List<String> products;

    private void initialize() throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"GY"+UUID.randomUUID().toString().substring(0,8));
        id=account.get("id").toString();
        db=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        db.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        db.update("INSERT INTO md_production_department(code,name,audit_status) VALUES ('GY-W','西厂','AUDITED')");
        accountCode=account.get("code").toString();
        session=loginAccount(accountCode);
        products=db.queryForList("""
            UPDATE md_product SET enabled=true,audit_status='AUDITED'
            WHERE code IN ('CP-001','PJ-014') RETURNING id::text
            """,String.class);
        assertThat(products).hasSize(2);
        product=db.queryForObject("SELECT id::text FROM md_product WHERE code='CP-001'",String.class);
    }

    private String create(String body) throws Exception {
        var result=call(post(API).content(body),200);
        assertThat(result.required("version").asLong()).isZero();
        assertThat(result.required("code").asText()).isEqualTo(json.readTree(body).path("code").asText());
        return API+"/"+result.required("id").asText();
    }

    private String key(String path) { return path.substring(API.length()+1); }

    private void bind(String path, int version, String part, String old, Integer previous, int expected) throws Exception {
        var command=json.createObjectNode().put("version",version).put("unbind",path.equals(old));
        var row=command.putArray("products").addObject().put("productId",part);
        if (old!=null) row.put("routingId",key(old)).put("routingVersion",previous);
        call(put(path+"/bindings").content(command.toString()),expected);
    }

    @Test void templateBindingAndOptimisticWrites() throws Exception {
        initialize();
        String path=create(draft);
        assertThat(call(get(API),200).at("/0/stepSummary").asText()).isEqualTo("焊接 → 电泳");
        call(post(API).content(draft),409);
        call(put(path).content(draft.replace("\"seq\":20","\"seq\":10")),400);
        assertThat(call(get(path),200).path("steps")).hasSize(2);
        var binding=json.createObjectNode().put("version",0);
        var items=binding.putArray("products");
        products.forEach(p->items.addObject().put("productId",p));
        call(put(path+"/bindings").content(binding.toString()),200);
        call(put(path+"/bindings").content(binding.toString()),409);
        call(delete(path+"?version=1"),409);
        call(put(path).content(draft),409);
        var changed=draft.replace("入库","入成品仓").replace("\"version\":0","\"version\":1");
        call(put(path).content(changed.replace("true","false")),409);
        assertThat(call(put(path).content(changed),200).required("version").asInt()).isEqualTo(2);
        String query=API+"/guidance?productIds="+String.join(",",products);
        var rows=call(get(query),200);
        assertThat(rows).hasSize(4);
        assertThat(rows.get(1).path("nextDestination").asText()).isEqualTo("入成品仓");
        assertThat(rows.get(3).path("nextDestination").asText()).isEqualTo("入成品仓");
        var disable=json.createObjectNode().put("status","DISABLED").put("version",2);
        call(put(path+"/status").content(disable.toString()),200);
        call(put(path+"/status").content(disable.toString()),409);
        assertThat(call(get(query),200)).isEmpty();
        assertThat(call(get(query+"&includeDisabled=true"),200)).hasSize(4);
        binding.put("version",3).put("unbind",true);
        items.removeAll();
        products.forEach(p->items.addObject().put("productId",p).put("routingId",path.substring(API.length()+1)).put("routingVersion",3));
        call(put(path+"/bindings").content(binding.toString()),200);
        call(delete(path+"?version=4"),200);
        assertThat(db.queryForList("""
            SELECT action_code FROM sys_operation_log WHERE module_code='PRODUCTION' AND target_type='prod_routing'
              AND target_id=?::uuid AND success
            """,String.class,key(path))).containsExactlyInAnyOrder("CREATE_ROUTING","BIND_ROUTING","UPDATE_ROUTING",
                "DISABLE_ROUTING","UNBIND_ROUTING","DELETE_ROUTING");
    }

    @Test void productEligibilityAndReferenceGuards() throws Exception {
        initialize();
        String path=create(draft);
        String workshop="/api/master-data/productionDepartment/GY-W";
        assertThat(call(post(workshop+"/reverse"),409).path("message").asText()).contains("工艺路线");
        String workshopId=db.queryForObject("UPDATE md_production_department SET audit_status='DRAFT' WHERE code='GY-W' RETURNING id::text",String.class);
        assertThat(call(patch(workshop).content("{\"expectedId\":\""+workshopId+"\",\"version\":0,\"changes\":{\"name\":\"新西厂\"}}"),409)
            .path("message").asText()).contains("工艺路线");
        call(delete(workshop+"?expectedVersion=0&expectedId="+workshopId),409);
        db.update("UPDATE md_production_department SET audit_status='AUDITED' WHERE code='GY-W'");
        String part=db.queryForObject("""
            INSERT INTO md_product(code,name,unit,unit_id,product_category_id,audit_status,enabled)
            SELECT 'GY-P','新配件',unit,unit_id,product_category_id,'DRAFT',true FROM md_product WHERE id=?::uuid RETURNING id::text
            """,String.class,product);
        bind(path,0,part,null,null,409);
        db.update("UPDATE md_product SET audit_status='AUDITED',enabled=false WHERE id=?::uuid",part);
        bind(path,0,part,null,null,409);
        db.update("UPDATE md_product SET enabled=true WHERE id=?::uuid",part);
        bind(path,0,part,null,null,200);
        String master="/api/master-data/product/GY-P";
        assertThat(call(post(master+"/reverse"),409).path("message").asText()).contains("引用");
        db.update("UPDATE md_product SET audit_status='DRAFT' WHERE id=?::uuid",part);
        assertThat(call(delete(master+"?expectedVersion=0&expectedId="+part),409).path("message").asText()).contains("引用");
        db.update("UPDATE md_product SET enabled=false,audit_status='AUDITED' WHERE id=?::uuid",part);
        assertThat(call(get(API+"/products?q=GY-P"),200)).isEmpty();
        assertThat(call(get(API+"/products?bound="+key(path)),200).at("/0/productId").asText()).isEqualTo(part);
        bind(path,1,part,path,1,200);
        assertThat(call(get(path),200).path("boundCount").asInt()).isZero();
    }

    @Test void singlePartAndRebindingFenceBothVersions() throws Exception {
        initialize();
        String a=create(draft.replace("true","false"));
        String b=create(draft.replace("GY-001","GY-002").replace("ENABLED","DISABLED"));
        String second=products.stream().filter(p->!p.equals(product)).findFirst().orElseThrow();
        bind(b,0,product,null,null,409);
        bind(a,0,product,null,null,200);
        bind(a,1,second,null,null,409);
        call(put(b+"/status").content("{\"status\":\"ENABLED\",\"version\":0}"),200);
        bind(b,0,product,a,1,409);
        bind(b,1,product,a,0,409);
        bind(b,1,product,a,1,200);
        assertThat(call(get(a),200).required("version").asInt()).isEqualTo(2);
        assertThat(call(get(b),200).required("version").asInt()).isEqualTo(2);
        bind(a,1,product,b,2,409);
        bind(a,2,product,b,1,409);
        var exact=call(get(API+"/products?q=CP-001&exact=true"),200);
        assertThat(exact).hasSize(1);
        assertThat(exact.at("/0/routingId").asText()).isEqualTo(key(b));
        assertThat(call(get(API+"/products?q=CP-00&exact=true"),200)).isEmpty();
        assertThat(call(get(API+"/products?q=CP-00"),200)).isNotEmpty();
        assertThat(call(get(API+"/guidance?productCode=CP-001"),200).at("/0/productId").asText()).isEqualTo(product);
        call(get(API+"/guidance").param("productCode"," "),400);
        call(get(API+"/guidance?productCode="+"a".repeat(81)),400);
        call(get(API+"/guidance?productIds="+String.join(",",Collections.nCopies(151,product))),400);
        assertThat(call(get(API+"/guidance?productIds="+String.join(",",Collections.nCopies(150,product))),200)).hasSize(2);
    }

    @Test void workshopCodePrecedesActiveNameAndIsStoredAsName() throws Exception {
        initialize();
        db.update("""
            INSERT INTO md_production_department(code,name,audit_status,enabled) VALUES
                ('GY-D','失败','DRAFT',true),('GY-O','禁用','AUDITED',false),
                ('GY-X','GY-D','AUDITED',true),('GY-Y','GY-O','AUDITED',true),
                ('GY-Z','西厂','AUDITED',true)
            """);
        for (String key:List.of("西厂","无此车间","GY-D","GY-O","禁用","失败"))
            call(post(API).content(draft.replace("西厂",key)),400);
        String path=create(draft.replace("西厂","GY-W"));
        assertThat(call(get(path),200).at("/steps/0/workshop").asText()).isEqualTo("西厂");
        call(put(path).content(draft.replace("西厂","GY-D")),400);
        assertThat(call(get(API+"/workshops?q=GY-O"),200).toString()).doesNotContain("禁用");
        call(get(API+"/workshops?q="+"a".repeat(201)),400);
        db.update("""
            INSERT INTO md_production_department(code,name,audit_status) VALUES
                ('GY-A','GY-B','AUDITED'),('GY-B','丙厂','AUDITED')
            """);
        var collision=draft.replace("GY-001","GY-002").replace("西厂","GY-B");
        var selected=collision.replace("\"workshop\":","\"workshopCode\":\"GY-A\",\"workshop\":");
        call(post(API).content(selected.replace("GY-A","丙厂")),400);
        call(post(API).content(selected.replace("GY-A","").replace("GY-B","GY-D")),400);
        var other=create(selected);
        assertThat(call(get(other),200).at("/steps/0/workshop").asText()).isEqualTo("GY-B");
        call(put(other).content(collision.replace("\"version\":0","\"version\":0,\"remark\":\"只改备注\"")),200);
        assertThat(call(get(other),200).at("/steps/0/workshop").asText()).isEqualTo("GY-B");
        call(put(other).content(selected.replace("GY-A","").replace("\"version\":0","\"version\":1")),200);
        assertThat(call(get(other),200).at("/steps/0/workshop").asText()).isEqualTo("GY-B");
        call(put(other).content(selected.replace("GY-A","GY-B").replace("\"version\":0","\"version\":2")),200);
        assertThat(call(get(other),200).at("/steps/0/workshop").asText()).isEqualTo("丙厂");
    }

    @Test void publishedSopAndAuditedVendorOnly() throws Exception {
        initialize();
        var vendor=db.queryForObject("""
            INSERT INTO md_supplier(code,name,audit_status) VALUES ('GY-V','电泳厂','DRAFT') RETURNING id::text
            """,String.class);
        var outside=draft.replace("\"OUTSOURCE\"","\"OUTSOURCE\",\"vendorId\":\""+vendor+"\"");
        call(post(API).content(outside),409);
        db.update("UPDATE md_supplier SET audit_status='AUDITED',enabled=false WHERE code='GY-V'");
        call(post(API).content(outside),409);
        db.update("UPDATE md_supplier SET enabled=true WHERE code='GY-V'");
        call(post(API).content(outside.replace("\"OUTSOURCE\"","\"OUTSOURCE\",\"workshop\":\"西厂\"")),400);
        call(post(API).content(outside.replace("\"IN_HOUSE\"","\"IN_HOUSE\",\"vendorId\":\""+vendor+"\"")),400);
        String withSop=outside.replace("\"IN_HOUSE\"","\"IN_HOUSE\",\"sopId\":\""+product+"\"");
        call(post(API).content(withSop),409);
        db.update("INSERT INTO welding_sop(product_id,revision) VALUES (?::uuid,1)",product);
        db.update("""
            INSERT INTO welding_sop_revision(product_id,revision,edition,actor,request_id,fingerprint,published,bom_id,bom_revision,content)
            VALUES (?::uuid,1,1,gen_random_uuid(),gen_random_uuid(),repeat('a',64),true,gen_random_uuid(),'1','{}')
            """,product);
        db.update("INSERT INTO welding_sop_version(product_id,edition,revision,status) VALUES (?::uuid,1,1,'DRAFT')",product);
        call(post(API).content(withSop),409);
        db.update("UPDATE welding_sop_version SET status='PUBLISHED' WHERE product_id=?::uuid",product);
        db.update("UPDATE md_product SET enabled=false WHERE id=?::uuid",product);
        call(post(API).content(withSop),409);
        assertThat(call(get(API+"/options"),200).path("sops")).isEmpty();
        db.update("UPDATE md_product SET enabled=true WHERE id=?::uuid",product);
        var choices=call(get(API+"/options?code=GY-V"),200);
        assertThat(choices.at("/vendors/0/code").asText()).isEqualTo("GY-V");
        assertThat(choices.at("/vendors/0/name").asText()).isEqualTo("电泳厂");
        assertThat(choices.at("/categories/0/code").asText()).isNotBlank();
        assertThat(choices.at("/sops/0/code").asText()).isEqualTo("CP-001");
        String path=create(withSop);
        var saved=call(get(path),200);
        assertThat(saved.at("/steps/0/sopCode").asText()).isEqualTo("CP-001");
        assertThat(saved.at("/steps/1/vendorName").asText()).isEqualTo("电泳厂");
        assertThat(call(post("/api/master-data/supplier/GY-V/reverse"),409).path("message").asText()).contains("引用");
    }

    @Test void tenantMutexSerializesConcurrentBindings() throws Exception {
        initialize();
        String path=create(draft);
        try (var pool=Executors.newVirtualThreadPerTaskExecutor();
             var connection=db.getDataSource().getConnection(); var statement=connection.createStatement()) {
            connection.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            Callable<Integer> write=()->mvc.perform(put(path+"/bindings").session(session).header(HEADER,id)
                .contentType("application/json").content(json.writeValueAsString(Map.of("version",0,
                    "products",List.of(Map.of("productId",product)))))).andReturn().getResponse().getStatus();
            var first=pool.submit(write);
            var second=pool.submit(write);
            try {
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
                int waiting=0;
                while (waiting<1 && System.nanoTime()<deadline) {
                    waiting=db.queryForObject("""
                        SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND NOT granted AND classid=71010
                          AND objid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
                        """,Integer.class);
                    if(waiting==0) Thread.sleep(20);
                }
                assertThat(waiting).isPositive();
            } finally { connection.rollback(); }
            assertThat(List.of(first.get(10,TimeUnit.SECONDS),second.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,409);
        }
        assertThat(db.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='BIND_ROUTING' AND success",Integer.class)).isOne();
        assertThat(db.queryForObject("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()",Integer.class)).isZero();
    }

    @Test void taskAndTransferDocumentsCarryProductIdentity() throws Exception {
        initialize();
        db.update("UPDATE md_product SET is_inventory=true,is_produce=true WHERE id=?::uuid",product);
        db.update("INSERT INTO prod_bom(code,product_id) VALUES ('GY-B',?::uuid)",product);
        db.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,status)
            SELECT 'GY-T',b.id,b.product_id,w.id,1,'AUDITED' FROM prod_bom b,md_warehouse w
            WHERE b.code='GY-B' AND w.code='CK-001'
            """);
        var task=call(get("/api/production/tasks/GY-T"),200);
        assertThat(task.at("/parentLines/0/productId").asText()).isEqualTo(product);
        assertThat(task.at("/productInfo/productId").asText()).isEqualTo(product);

        platform.update("""
            UPDATE sys_user_account_set SET employee_code='GYWH' WHERE account_set_id=?::uuid
            AND user_id=(SELECT id FROM sys_user WHERE username=?)
            """,id,owner);
        db.update("INSERT INTO md_employee(code,name,audit_status) VALUES ('GYWH','工艺仓管','AUDITED')");
        db.update("UPDATE md_warehouse SET manager='工艺仓管' WHERE code='CK-001'");
        UUID source=db.queryForObject("SELECT id FROM md_warehouse WHERE code='CK-001'",UUID.class);
        UUID target=db.queryForObject("""
            INSERT INTO md_warehouse(code,name,manager,audit_status) VALUES ('GYDST','目标','工艺仓管','AUDITED') RETURNING id
            """,UUID.class);
        db.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_on_hand,qty_available,qty_reserved,unit_cost)
            VALUES(?::uuid,?,10,10,0,7) ON CONFLICT(product_id,warehouse_id) DO UPDATE SET
              qty_on_hand=10,qty_available=10,qty_reserved=0,unit_cost=7
            """,product,source);
        session=loginAccount(accountCode);
        String base="/api/inventory/in-transit/";
        var body=new HashMap<String,Object>(Map.of("requestId",UUID.randomUUID(),"sourceId",source,"targetId",target,
            "billDate",java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")).toString(),
            "lines",List.of(Map.of("productId",product,"qty",1))));
        String out=purchasePost(base+"bills/OUT/SAVE",json.writeValueAsString(body),200).required("id").asText();
        assertThat(call(get(base+"bills/OUT?id="+out),200).at("/lines/0/productId").asText()).isEqualTo(product);
        purchasePost(base+"bills/OUT/AUDIT",json.writeValueAsString(Map.of("requestId",UUID.randomUUID(),"id",out,
            "expectedVersion",0,"targetId",target)),200);
        var manifest=call(get(base+out+"/manifest"),200);
        assertThat(manifest.at("/0/productId").asText()).isEqualTo(product);
        body.put("requestId",UUID.randomUUID());
        body.put("dispatchId",out);
        body.put("lines",List.of(Map.of("lineId",manifest.at("/0/lineId").asText(),"productId",product,"qty",1)));
        var in=purchasePost(base+"bills/IN/SAVE",json.writeValueAsString(body),200).required("id").asText();
        assertThat(call(get(base+"bills/IN?id="+in),200).at("/lines/0/productId").asText()).isEqualTo(product);
    }

    @Test void accountAndIndependentPermissions() throws Exception {
        assertThat(mvc.perform(get(API).session(session)).andReturn().getResponse().getStatus()).isEqualTo(409);
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.routing.write'");
            call(get(API),200);
            call(post(API).content(draft),403);
            call(get(API+"/options"),403);
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='production.routing.read'");
            call(get(API),403);
            call(get(API+"/guidance?productIds="+UUID.randomUUID()),403);
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code LIKE 'production.routing.%'");
        }
    }
}
