package com.bld.erp;

import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.mock.web.MockHttpSession;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ImportHttpTest extends HttpSecurityFixture {
    @Test void legacyDictionarySheetsAndUniversalConflict() throws Exception {
        String base="/api/master-data/import/";
        assertThat(platform.queryForObject("""
            SELECT count(*) FROM sys_permission_catalog WHERE enabled AND permission_code IN
                ('master.product.read','master.product.write','master.product.audit','master.product.delete')
            """,Integer.class)).isEqualTo(4);
        var target=NativeFixture.create(lifecycle,platform,owner,"R2IMPORT");
        var account=target.get("id").toString();
        var active=loginAccount("R2IMPORT");
        for (String file:List.of("product-category","product-name","conflict")) {
            boolean category=file.equals("product-category"), invalid=file.equals("conflict");
            String type=category?"productCategory":"productName";
            var source=invalid ? mvc.perform(get(base+"templates/"+type).session(active).header(HEADER,account))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray()
                : new org.springframework.core.io.ClassPathResource("master-data-import/"+file+".xlsx").getContentAsByteArray();
            try (var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(source));
                 var out=new java.io.ByteArrayOutputStream()) {
                var sheet=book.getSheet("导入数据");
                assertThat((int)sheet.getRow(1).getLastCellNum()).isEqualTo(category?6:invalid?4:2);
                var row=sheet.createRow(2);
                row.createCell(0).setCellValue(category?"0024":invalid?"通用冲突":"旧表名称");
                if (category) row.createCell(1).setCellValue("旧表类别");
                if (invalid) row.createCell(3).setCellValue("002");
                book.write(out);
                var upload=new org.springframework.mock.web.MockMultipartFile("file",file+".xlsx","application/octet-stream",out.toByteArray());
                var result=mvc.perform(multipart(base+"jobs/"+type+"/preview").file(upload).session(active).header(HEADER,account));
                if (invalid) {
                    var badBody = result.andExpect(status().isCreated())
                        .andExpect(jsonPath("$.status").value("INVALID"))
                        .andExpect(jsonPath("$.canConfirm").value(false))
                        .andExpect(jsonPath("$.errorRows").value(1))
                        .andExpect(jsonPath("$.rows[0].errors[0].message").value(org.hamcrest.Matchers.containsString("适用分类")))
                        .andReturn().getResponse().getContentAsByteArray();
                    String badJob = new com.fasterxml.jackson.databind.ObjectMapper().readTree(badBody).get("id").asText();
                    mvc.perform(get(base + "jobs/" + badJob + "/error-receipt").session(active).header(HEADER, account))
                        .andExpect(status().isOk());
                } else {
                    var body=result.andExpect(status().isCreated()).andExpect(jsonPath("$.canConfirm").value(true))
                        .andReturn().getResponse().getContentAsByteArray();
                    String job=new com.fasterxml.jackson.databind.ObjectMapper().readTree(body).get("id").asText();
                    mvc.perform(post(base+"jobs/"+job+"/confirm").session(active).header(HEADER,account))
                        .andExpect(status().isOk()).andExpect(jsonPath("$.committedRows").value(1));

                    // V24 has no header for the first V25 preset column.
                    row.createCell(category ? 6 : 2).setCellValue("是");
                    out.reset();
                    book.write(out);
                    var extra=new org.springframework.mock.web.MockMultipartFile("file",file+".xlsx","application/octet-stream",out.toByteArray());
                    mvc.perform(multipart(base+"jobs/"+type+"/preview").file(extra).session(active).header(HEADER,account))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("数据行包含无表头的预设列")));
                }
            }
        }
    }

    @Test void scopeGrantDriftFailsClosed() {
        var target=NativeFixture.create(lifecycle,platform,owner,"R2GRANT");
        var name=target.get("databaseName").toString();
        var raw = new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(name),System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        var ops=context.getBean(com.bld.erp.system.tenant.MaintenanceChannel.class);
        Runnable verify=()->org.springframework.test.util.ReflectionTestUtils.invokeMethod(ops,"verifyAccess",name);
        for (String permission:List.of("UPDATE","REFERENCES(name_id)","UPDATE(category_id)","TRUNCATE","TRIGGER")) {
            raw.execute("GRANT "+permission+" ON md_product_name_category TO "+name+"_rt");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("适用分类授权"); }
            finally { raw.execute("REVOKE "+permission+" ON md_product_name_category FROM "+name+"_rt"); }
        }
        for (String permission:List.of("SELECT","INSERT","DELETE")) {
            raw.execute("REVOKE "+permission+" ON md_product_name_category FROM "+name+"_rt");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("适用分类授权"); }
            finally { raw.execute("GRANT "+permission+" ON md_product_name_category TO "+name+"_rt"); }
        }
        for (String permission:List.of("UPDATE","UPDATE(user_id)","DELETE","REFERENCES","REFERENCES(updated_at)","TRIGGER")) {
            raw.execute("GRANT "+permission+" ON sys_user_workbench_pref TO PUBLIC");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("工作台偏好授权"); }
            finally { raw.execute("REVOKE "+permission+" ON sys_user_workbench_pref FROM PUBLIC"); }
        }
        for (String permission:List.of("UPDATE","UPDATE(version)","DELETE","REFERENCES","REFERENCES(request_digest)","TRIGGER")) {
            raw.execute("GRANT "+permission+" ON sys_user_workbench_pref_request TO PUBLIC");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("工作台偏好授权"); }
            finally { raw.execute("REVOKE "+permission+" ON sys_user_workbench_pref_request FROM PUBLIC"); }
        }
        for (String grant:List.of("UPDATE ON catalog_write_receipt", "UPDATE(result) ON catalog_write_receipt",
                "REFERENCES(request_id) ON catalog_write_receipt", "DELETE ON export_template",
                "UPDATE(id) ON prod_routing", "UPDATE(created_by) ON prod_routing", "UPDATE ON prod_routing_step",
                "UPDATE(routing_id) ON prod_product_routing", "REFERENCES ON prod_routing", "REFERENCES(id) ON prod_routing",
                "REFERENCES ON prod_routing_step", "REFERENCES(seq) ON prod_routing_step",
                "REFERENCES ON prod_product_routing", "REFERENCES(product_id) ON prod_product_routing",
                "REFERENCES(id) ON export_template", "REFERENCES ON export_template")) {
            raw.execute("GRANT "+grant+" TO PUBLIC");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining(
                grant.contains(" ON prod_") ? "工艺路线表授权异常" : "核价或协同表权限异常"); }
            finally { raw.execute("REVOKE "+grant+" FROM PUBLIC"); }
        }
        for (String grant:List.of("UPDATE(snapshot) ON quality_inspection","UPDATE(report_no) ON quality_inspection",
                "UPDATE(reading) ON quality_measurement","DELETE ON quality_file","UPDATE(version) ON quality_file",
                "REFERENCES(inspection_id) ON quality_file","REFERENCES(item_id) ON quality_measurement")) {
            raw.execute("GRANT "+grant+" TO PUBLIC");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("质检"); }
            finally { raw.execute("REVOKE "+grant+" FROM PUBLIC"); }
        }
        // Effective privileges inherited from PUBLIC survive repair of the runtime role itself.
        for (String permission:List.of("UPDATE","DELETE","REFERENCES","TRIGGER","UPDATE(payload_sha256)","REFERENCES(status)")) {
            raw.execute("GRANT "+permission+" ON sales_order_attachment_request TO PUBLIC");
            try { assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("附件请求授权"); }
            finally { raw.execute("REVOKE "+permission+" ON sales_order_attachment_request FROM PUBLIC"); }
        }
        for (String table:List.of("inv_transfer_bill","inv_transfer_item")) {
            for (String permission:List.of("UPDATE","DELETE","TRUNCATE","TRIGGER","REFERENCES","UPDATE(id)","REFERENCES(id)",
                    table.equals("inv_transfer_bill")?"UPDATE(maker)":"UPDATE(qty)")) {
                raw.execute("GRANT "+permission+" ON "+table+" TO PUBLIC");
                try {
                    assertThatThrownBy(verify::run).isInstanceOf(IllegalStateException.class).hasMessageContaining("两步调拨单据授权");
                } finally {
                    raw.execute("REVOKE "+permission+" ON "+table+" FROM PUBLIC");
                }
            }
        }
        verify.run();
    }

    private void legacyPartnerData(org.springframework.jdbc.core.JdbcTemplate raw,String toggle) throws Exception {
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,currency,total_amount)
            SELECT c,id,current_date,c,12.34 FROM (SELECT id FROM md_customer LIMIT 1) p
            CROSS JOIN unnest(array['CNY','USD']) c
            """);
        raw.update("""
            INSERT INTO sales_quote(bill_no,customer_id,bill_date,valid_until,total_amount)
            SELECT 'QUOTE',id,current_date,current_date,12.34 FROM md_customer LIMIT 1
            """);
        raw.update("""
            INSERT INTO sales_out(bill_no,customer_id,bill_date,currency,total_amount)
            SELECT 'OLD-USD',id,current_date,'USD',12.34 FROM md_customer LIMIT 1
            """);
        var ownerId=raw.queryForObject("SELECT id FROM md_customer LIMIT 1",UUID.class);
        var items=raw.queryForList("SELECT id FROM md_product ORDER BY id LIMIT 2",UUID.class);
        String insert="INSERT INTO md_product_partner_code(partner_type,customer_id,product_id,partner_product_code,enabled) VALUES('CUSTOMER',?,?,?,?)";
        raw.update(insert,ownerId,items.getFirst(),"　a 0-1/ ",true);
        for (int i=0;i<3;i++) {
            String code=i==2?"　 ":"A 0-1/";
            raw.update(insert,ownerId,items.get(i%2),code,i!=2);
            mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                .andExpect(status().isConflict());
            assertThat(platform.queryForObject("SELECT migration_version FROM sys_account_set WHERE code='BOMUP' AND status='DISABLED'",String.class)).isEqualTo("4");
            assertThat(raw.queryForObject("SELECT count(*) FROM flyway_schema_history WHERE version='5'",Integer.class)).isZero();
            raw.update("DELETE FROM md_product_partner_code WHERE partner_product_code=?",code);
        }
    }

    private List<String> mixedCategories(org.springframework.jdbc.core.JdbcTemplate raw) {
        raw.update("INSERT INTO md_product_category(code,name) VALUES('001','原数字分类')");
        assertThat(raw.update("""
            INSERT INTO md_product_category(code,name,parent_code)
            SELECT 'ZFL','旧子分类',code FROM md_product_category WHERE name='成品总成'
            """)).isOne();
        raw.update("INSERT INTO md_product_category(code,name,parent_code) VALUES('SFL','旧孙分类','ZFL')");
        assertThat(raw.update("""
            INSERT INTO md_product(code,name,unit,unit_id,category,product_category_id,catalog_visible)
            SELECT 'V33-HIDDEN',p.name,p.unit,p.unit_id,c.name,c.id,false FROM md_product p,md_product_category c
            WHERE p.code='CP-001' AND c.code='SFL'
            """)).isOne();
        return categorySnapshot(raw);
    }

    private List<String> categorySnapshot(org.springframework.jdbc.core.JdbcTemplate raw) {
        return raw.queryForList("""
            SELECT 'category:'||id||':'||name AS snapshot FROM md_product_category
            UNION ALL SELECT 'product:'||id||':'||name||':'||product_category_id||':'||catalog_visible FROM md_product
            ORDER BY 1
            """,String.class);
    }

    @Test void importSecurityAndDisabledUpgrade() throws Exception {
        var target = NativeFixture.create(lifecycle,platform,owner,"BOMUP");
        var name = target.get("databaseName").toString();
        var tenantUrl = NativeFixture.tenantUrl(name);
        var targetId = target.get("id").toString();
        String toggle="/api/system/account-sets/BOMUP/enabled";
        mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":false}"))
            .andExpect(status().isOk());
        var raw = new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            tenantUrl,System.getenv("BLD_MAINTENANCE_DB_USERNAME"),
            System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        var identity=raw.queryForMap("SELECT * FROM tenant_runtime_state");
        var runtime=name+"_rt";
        var grants=new org.springframework.core.io.ClassPathResource("db/tenant-grants.sql")
            .getContentAsString(java.nio.charset.StandardCharsets.UTF_8)
            .replace(":\"runtime\"",runtime).replace(":\"db\"",name);
        String catalog="""
            SELECT 'table:'||tablename FROM pg_tables WHERE schemaname='public'
            UNION ALL SELECT 'index:'||indexdef FROM pg_indexes WHERE schemaname='public'
            UNION ALL SELECT 'trigger:'||pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
            UNION ALL SELECT 'grant:'||table_name||':'||privilege_type FROM information_schema.role_table_grants
                WHERE table_schema='public' AND grantee=?
            ORDER BY 1
            """;
        var fresh=raw.queryForList(catalog,String.class,runtime);
        assertThat(fresh.stream().filter(row -> row.startsWith("table:")).count()).isEqualTo(158);
        for (String version:List.of("34","33","32","31","30","29","28","27","26","25","24","23","22","21","20","19","18","17","16","15","14","13","12","11","8","1","2","4","5","6","3")) {
            var old=org.flywaydb.core.Flyway.configure().dataSource(raw.getDataSource())
                .locations("classpath:db/tenant/migration").target(version.equals("3") ? "2" : version).cleanDisabled(false).load();
            old.clean();
            old.migrate();
            if (version.equals("3")) {
                raw.update("""
                    INSERT INTO md_product(code,name,unit,product_category_id,unit_id,audit_status,oe_no)
                    SELECT 'FIT-OLD',name,unit,product_category_id,unit_id,'AUDITED','OLD-1'
                    FROM md_product WHERE code='CP-001'
                    """);
                org.flywaydb.core.Flyway.configure().dataSource(raw.getDataSource())
                    .locations("classpath:db/tenant/migration").target("3").load().migrate();
            }
            raw.update("INSERT INTO tenant_runtime_state(account_set_id,database_id,account_set_code) VALUES (?,?,'BOMUP')",
                identity.get("account_set_id"),identity.get("database_id"));
            if (version.equals("3")) {
                raw.update("""
                    insert into inv_stock_txn(txn_type,product_id,warehouse_id,qty_delta,source_bill_type,source_bill_id,trace_quality,amount)
                    select 'S1',p.id,w.id,1,kind,gen_random_uuid(),'TEST',0
                    from (select id from md_product limit 1) p,(select id from md_warehouse limit 1) w,
                        unnest(array['PURCHASE_IN','PRODUCTION_COMPLETION']) kind
                    """);
            }
            // Apply only grants supported by this historical tenant.
            int baseline=Integer.parseInt(version);
            var before = baseline==33 ? mixedCategories(raw) : List.of();
            if (baseline>=29) {
                raw.update("INSERT INTO inv_transfer_dispatch(bill_no,actor) VALUES('ZT-29',gen_random_uuid())");
                assertThat(raw.update("""
                    INSERT INTO inv_transfer_dispatch_line(dispatch_id,product_id,source_id,target_id,qty,unit_cost,received,state)
                    SELECT d.id,p.id,s.id,t.id,10,c.price,r.received,
                        CASE WHEN r.received=0 THEN 'DISPATCHED_IN_TRANSIT' ELSE 'RECEIVED_WITH_VARIANCE' END
                    FROM inv_transfer_dispatch d,md_product p,md_warehouse s,md_warehouse t,
                        (VALUES(1.23456789),(NULL)) c(price),(VALUES(0),(6)) r(received)
                    WHERE d.bill_no='ZT-29' AND p.code='CP-001' AND s.code='CK-001' AND t.code='CK-002'
                    """)).isEqualTo(4);
                assertThat(raw.update("""
                    INSERT INTO inv_transfer_variance_case(line_id,shortage,variance_pending,lost)
                    SELECT l.id,4,3,1 FROM inv_transfer_dispatch_line l JOIN inv_transfer_dispatch d ON d.id=l.dispatch_id
                    WHERE d.bill_no='ZT-29' AND l.received=6
                    """)).isEqualTo(2);
                // V32 has already backfilled legacy amounts. Insert equivalent current values on this starting schema.
                if (baseline>=32) assertThat(raw.update("""
                    UPDATE inv_transfer_dispatch_line SET
                        dispatch_amount=round(qty*unit_cost,2),
                        remaining_amount=round((CASE WHEN received=0 THEN qty ELSE 3 END)*unit_cost,2),
                        dispatch_unknown_qty=CASE WHEN unit_cost IS NULL THEN qty ELSE 0 END,
                        remaining_unknown_qty=CASE WHEN unit_cost IS NOT NULL THEN 0 WHEN received=0 THEN qty ELSE 3 END
                    WHERE dispatch_id=(SELECT id FROM inv_transfer_dispatch WHERE bill_no='ZT-29')
                    """)).isEqualTo(4);
            }
            if (baseline>=25) {
                assertThat(raw.update("INSERT INTO sales_order(bill_no,customer_id,bill_date) SELECT 'OLD27',id,current_date FROM md_customer LIMIT 1")).isOne();
                if (baseline>=27) {
                    raw.update("UPDATE sales_order SET customer_po_no='PO-27' WHERE bill_no='OLD27'");
                    raw.update("INSERT INTO sales_order(bill_no,customer_id,bill_date,customer_po_no) SELECT 'EMPTY27',id,current_date,'PO-EMPTY' FROM md_customer LIMIT 1");
                }
                assertThat(raw.update("""
                    INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount,customer_order_no)
                    SELECT o.id,n,(SELECT id FROM md_product LIMIT 1),1,1,1,'legacy'
                    FROM sales_order o CROSS JOIN generate_series(1,2) n WHERE o.bill_no='OLD27'
                    """)).isEqualTo(2);
                if (baseline>=28) assertThat(raw.update("UPDATE sales_order_line SET customer_po_no='LINE-28' WHERE customer_order_no='legacy'")).isEqualTo(2);
                if (baseline==26) assertThat(raw.update("UPDATE sys_business_params SET default_time_zone='America/New_York' WHERE id=1")).isOne();
            }
            if (baseline==19) {
                raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'OLD296',id FROM md_product LIMIT 1");
                raw.update("""
                    INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty)
                    SELECT 'OLD296',id,product_id,(SELECT id FROM md_warehouse LIMIT 1),7 FROM prod_bom WHERE code='OLD296'
                    """);
                raw.update("""
                    INSERT INTO production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,issued_qty)
                    SELECT id,1,product_id,1,7,0 FROM production_task WHERE bill_no='OLD296'
                    """);
            }
            if (baseline==17) assertThat(raw.update("update md_warehouse set allow_negative_stock=true where code='CK-001'")).isOne();
            if (baseline==34) raw.execute("""
                INSERT INTO quality_drawing(id,product_id,version,status)
                SELECT gen_random_uuid(),id,1,'PUBLISHED' FROM md_product LIMIT 1;
                INSERT INTO quality_spec(id,product_id,drawing_id,stage,version,definition)
                SELECT gen_random_uuid(),product_id,id,'DAILY',1,'{}' FROM quality_drawing;
                INSERT INTO quality_inspection(id,spec_id,snapshot,status,revision)
                SELECT gen_random_uuid(),id,'{"heat":"legacy"}',s,2 FROM quality_spec CROSS JOIN unnest(array['PASSED','FAILED']) s;
                INSERT INTO quality_measurement SELECT id,'X',1,0,'43',status='PASSED' FROM quality_inspection;
                INSERT INTO quality_file(id,inspection_id,version,kind,ordinal,mime,bytes,sha256)
                SELECT gen_random_uuid(),id,1,'PHOTO',1,'image/jpeg',120,repeat('a',64) FROM quality_inspection;
                """);
            raw.execute(grants.lines()
                .map(line -> baseline>=35?line:line.replace("UPDATE(status,revision,report)","UPDATE(status,revision)"))
                .filter(line -> baseline>=30 || !line.contains("sys_user_workbench_pref"))
                .filter(line -> baseline>=31 || !line.contains("export_template") && !line.contains("catalog_write_receipt"))
                .filter(line -> baseline>=33 || !line.contains("prod_routing"))
                .filter(line -> baseline>=32 || !line.contains("inv_transfer_bill") && !line.contains("inv_transfer_item"))
                .filter(line -> baseline>=29 || !line.contains("sales_order_attachment") && !line.contains("document_print_event"))
                .filter(line -> baseline>=25 || !line.contains("md_product_name_category"))
                .filter(line -> baseline>=24 || !line.contains("shipment_photo_"))
                .filter(line -> baseline>=23 || !line.contains("sales_export_"))
                .filter(line -> baseline>=22 || !line.contains("sales_kit"))
                .filter(line -> baseline>=21 || !line.contains("welding_sop"))
                .filter(line -> baseline>=20 || !line.contains("production_task_parent_"))
                .filter(line -> baseline>=19 || !line.contains("inv_transfer_") && !line.contains("production_relay_"))
                .filter(line -> baseline>=18 || !line.contains("sys_business_params"))
                .filter(line -> baseline>=17 || !line.contains("sales_catalog_profile") && !line.contains("sales_inquiry_record"))
                .filter(line -> baseline>=16 || !line.contains("sales_packing_report"))
                .filter(line -> baseline>=15 || !line.contains("quality_"))
                .filter(line -> baseline>=13 || !line.contains("collab_task") && !line.contains("urgent_watch") && !line.contains("collab_event"))
                .filter(line -> baseline>=12 || !line.contains("md_cost_"))
                .filter(line -> baseline>=11 || !line.contains("reset_opening_postings") && !line.contains("sys_print_template_revision"))
                .collect(java.util.stream.Collectors.joining("\n")));
            raw.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM "+runtime);
            if (baseline>=8) {
                raw.execute("ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM "+runtime);
                platform.update("UPDATE sys_account_set SET migration_version=? WHERE code='BOMUP'",version);
                mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                    .andExpect(status().isOk());
                assertThat(raw.queryForList(catalog,String.class,runtime)).isEqualTo(fresh);
                if (baseline==34) assertThat(raw.queryForObject("""
                    SELECT count(DISTINCT h.status)=2 AND count(DISTINCT h.report_no)=2 AND count(*)=2
                    FROM quality_inspection h JOIN quality_measurement m ON m.inspection_id=h.id
                    JOIN quality_file f ON f.inspection_id=h.id
                    WHERE h.report='{}' AND h.snapshot->>'heat'='legacy' AND h.status IN ('PASSED','FAILED')
                    AND h.revision=2 AND m.edition=0 AND m.passed=(h.status='PASSED') AND m.reading='43'
                    AND f.version=1 AND f.ordinal=1 AND f.kind='PHOTO' AND f.sha256=repeat('a',64)
                    """,Boolean.class)).isTrue();
                if (baseline==33) {
                    assertThat(categorySnapshot(raw)).isEqualTo(before);
                    assertThat(raw.queryForObject("""
                        SELECT count(*)=count(DISTINCT code::numeric) AND bool_and(code ~ '^[0-9]+$')
                        FROM md_product_category
                        """,Boolean.class)).isTrue();
                    assertThat(raw.queryForObject("""
                        SELECT count(*)=1 FROM md_product_category root
                        JOIN md_product_category child ON child.parent_code=root.code
                        JOIN md_product_category leaf ON leaf.parent_code=child.code
                        JOIN md_product p ON p.product_category_id=leaf.id
                        JOIN md_product_category reserved ON reserved.code='001'
                        WHERE root.name='成品总成' AND root.code='002' AND child.name='旧子分类' AND leaf.name='旧孙分类'
                        AND reserved.name='原数字分类' AND NOT reserved.default_catalog_visible
                        AND root.default_catalog_visible AND child.default_catalog_visible AND leaf.default_catalog_visible
                        AND p.code='V33-HIDDEN' AND NOT p.catalog_visible
                        AND root.id IN (SELECT catalog_default_categories())
                        AND child.id IN (SELECT catalog_default_categories())
                        AND leaf.id IN (SELECT catalog_default_categories())
                        AND reserved.id NOT IN (SELECT catalog_default_categories())
                        """,Boolean.class)).isTrue();
                }
                if (baseline>=29) {
                    assertThat(raw.queryForObject("""
                        SELECT count(*)=4 AND count(dispatch_amount)=2 AND count(remaining_amount)=2 AND
                           bool_and(NOT short_confirmed AND settled=0 AND in_transit=CASE WHEN received=0 THEN 10 ELSE 0 END
                           AND CASE WHEN unit_cost IS NULL THEN dispatch_amount IS NULL AND remaining_amount IS NULL
                              AND dispatch_unknown_qty=10 AND remaining_unknown_qty=CASE WHEN received=0 THEN 10 ELSE 3 END
                           ELSE dispatch_amount=12.35 AND remaining_amount=CASE WHEN received=0 THEN 12.35 ELSE 3.70 END
                              AND dispatch_unknown_qty=0 AND remaining_unknown_qty=0 END)
                        FROM inv_transfer_dispatch_line l JOIN inv_transfer_dispatch d ON l.dispatch_id=d.id
                        WHERE d.bill_no='ZT-29'
                        """,Boolean.class)).isTrue();
                    assertThat(raw.queryForObject("""
                        SELECT count(DISTINCT t)=2 AND bool_and(has_table_privilege(?,t,'SELECT')
                            AND has_table_privilege(?,t,'INSERT') AND NOT has_table_privilege(?,t,'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                            AND NOT has_column_privilege(?,t,attname,'REFERENCES')
                            AND has_column_privilege(?,t,attname,'UPDATE')=(t='inv_transfer_bill' AND attname IN
                              ('bill_date','source_id','target_id','remark','status','version','revision','editor','lease','expires_at')))
                        FROM unnest(array['inv_transfer_bill','inv_transfer_item']) t
                        JOIN pg_attribute ON attrelid=t::regclass AND attnum>0 AND NOT attisdropped
                        """,Boolean.class,runtime,runtime,runtime,runtime,runtime)).isTrue();
                }
                assertThat(raw.queryForObject("""
                    SELECT has_column_privilege(?, 'sales_order_attachment_request','status','UPDATE')
                       AND NOT has_column_privilege(?, 'sales_order_attachment_request','payload_sha256','UPDATE')
                       AND NOT has_table_privilege(?, 'sales_order_attachment_request','DELETE')
                    """,Boolean.class,runtime,runtime,runtime)).isTrue();
                assertThat(raw.queryForObject("SELECT count(*) FROM sys_user_workbench_pref",Integer.class)).isZero();
                assertThat(raw.queryForObject("SELECT count(*) FROM sys_user_workbench_pref_request",Integer.class)).isZero();
                if (baseline>=25) {
                    assertThat(raw.queryForObject("SELECT default_time_zone FROM sys_business_params WHERE id=1",String.class))
                        .isEqualTo(baseline==26 ? "America/New_York" : "Asia/Shanghai");
                    assertThat(raw.queryForList("""
                        SELECT l.customer_po_no FROM sales_order_line l JOIN sales_order o ON o.id=l.order_id
                        WHERE o.bill_no='OLD27' AND l.customer_order_no='legacy'
                        """,String.class)).containsExactly(baseline>=28 ? "LINE-28" : baseline==27 ? "PO-27" : null, baseline>=28 ? "LINE-28" : baseline==27 ? "PO-27" : null);
                    if (baseline<27) assertThat(raw.update("UPDATE sales_order SET customer_po_no='PO-27' WHERE bill_no='OLD27' AND customer_po_no IS NULL")).isOne();
                    assertThat(raw.queryForObject("SELECT customer_po_no FROM sales_order WHERE bill_no='OLD27'",String.class)).isEqualTo("PO-27");
                }
                if (baseline==24) {
                    assertThat(raw.queryForObject("SELECT bool_and(is_universal) FROM md_product_name",Boolean.class)).isTrue();
                    assertThat(raw.queryForObject("SELECT count(*) FROM md_product_name_category",Integer.class)).isZero();
                    assertThat(raw.queryForObject("""
                        SELECT bool_and(num_nonnulls(default_is_purchase,default_is_sale,default_is_inventory,
                            default_is_produce,default_is_subcontract,default_unit_code,default_warehouse_code)=0)
                        FROM md_product_category
                        """,Boolean.class)).isTrue();
                    assertThat(raw.queryForList("""
                        SELECT privilege_type FROM information_schema.role_table_grants
                        WHERE grantee=? AND table_name='md_product_name_category'
                        """,String.class,runtime)).containsExactlyInAnyOrder("SELECT","INSERT","DELETE");
                }
                if (baseline==19) {
                    assertThat(raw.queryForObject("""
                        SELECT count(*) FROM production_task_parent_balance b JOIN production_task t ON b.task_id=t.id
                        JOIN production_task_material_snapshot m ON m.parent_line_id=b.id
                        WHERE b.id=b.task_id AND b.line_no=1 AND NOT b.managed AND t.bill_no='OLD296'
                          AND b.planned_qty=7 AND m.required_qty=7
                        """,Integer.class)).isOne();
                    assertThat(raw.update("UPDATE production_task SET version=version+1 WHERE bill_no='OLD296'")).isOne();
                    assertThat(raw.queryForObject("SELECT has_table_privilege(?,'production_task_parent_line','DELETE')",
                        Boolean.class,runtime)).isFalse();
                }
                assertThat(raw.queryForObject("select count(*) from md_warehouse where allow_negative_stock",Integer.class)).isZero();
                assertThat(raw.queryForObject("""
                    SELECT has_table_privilege(?,'sys_business_params','SELECT')
                       AND has_table_privilege(?,'sys_business_params','UPDATE')
                       AND NOT has_table_privilege(?,'sys_business_params','INSERT,DELETE,TRUNCATE,REFERENCES,TRIGGER')
                    """,Boolean.class,runtime,runtime,runtime)).isTrue();
                assertThat(raw.queryForObject("""
                    SELECT has_sequence_privilege(?,'inv_transfer_no','USAGE') AND has_sequence_privilege(?,'inv_transfer_no','SELECT') AND
                           has_sequence_privilege(?,'sales_prospect_no','USAGE') AND
                           has_sequence_privilege(?,'sales_prospect_no','SELECT')
                    """,Boolean.class,runtime,runtime,runtime,runtime)).isTrue();
                assertThat(platform.queryForObject("SELECT migration_version FROM sys_account_set WHERE code='BOMUP' AND status='READY'",
                    String.class)).isEqualTo("35");
                mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":false}"))
                    .andExpect(status().isOk());
                continue;
            }
            if (version.equals("3") || version.equals("4") || version.equals("5") || version.equals("6")) {
                raw.update("DELETE FROM md_product_oe WHERE product_id=(SELECT id FROM md_product WHERE code='CP-001')");
                raw.update("UPDATE md_product SET oe_no='００ab-12 / 3.4' WHERE code='CP-001'");
                raw.update("INSERT INTO md_product_oe(product_id,oe_no,is_primary) SELECT id,oe_no,true FROM md_product WHERE code='CP-001'");
            }
            else raw.update("UPDATE md_product SET oe_no='００ab-12 / 3.4' WHERE code='CP-001'");
            platform.update("UPDATE sys_account_set SET migration_version=? WHERE code='BOMUP'",version);
            lifecycle.afterSingletonsInstantiated();
            assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='7'",Integer.class)).isZero();
            if (version.equals("4")) legacyPartnerData(raw,toggle);
            if (version.equals("6")) {
                raw.update("insert into prod_bom(code,product_id) select 'PR-BOM',id from md_product where code='CP-001'");
                raw.update("""
                    insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty)
                    select 'PP-UP',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w
                    where b.code='PR-BOM' and w.code='CK-001'
                    """);
                raw.update("""
                    insert into purchase_requisition(bill_no,source_plan_id,source_plan_no)
                    select n,id,bill_no from production_plan cross join unnest(array['R1','R2']) n
                    """);
                raw.update("""
                    insert into purchase_requisition_line(requisition_id,line_no,source_plan_id,source_plan_no,product_id,qty)
                    select r.id,1,p.id,p.bill_no,p.product_id,1 from purchase_requisition r join production_plan p on p.id=r.source_plan_id
                    where r.bill_no='R1'
                    """);
                mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                    .andExpect(status().isConflict());
                assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='7'",Integer.class)).isZero();
                assertThat(raw.queryForObject("select count(*) from information_schema.columns where table_name='purchase_requisition' and column_name='source_type'",Integer.class)).isZero();
                raw.update("delete from purchase_requisition where bill_no='R2'");
            }
            String collision=version.equals("6")?"purchase_requisition source_type":version.equals("5")?"md_import_batch partner_price_plan":version.equals("4")?"md_product_partner_code is_default":"md_import_batch fitment_plan";
            raw.execute("ALTER TABLE "+collision.replace(" "," ADD COLUMN ")+" int");
            mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                .andExpect(status().isConflict());
            assertThat(platform.queryForObject("select status from sys_account_set where code='BOMUP'",String.class)).isEqualTo("DISABLED");
            raw.execute("ALTER TABLE "+collision.replace(" "," DROP COLUMN "));
            var barrier = new java.util.concurrent.CyclicBarrier(2);
            try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
                java.util.concurrent.Callable<Integer> enable = () -> {
                    barrier.await(10,java.util.concurrent.TimeUnit.SECONDS);
                    return mvc.perform(patch(toggle).session(session).contentType("application/json").content("{\"enabled\":true}"))
                        .andReturn().getResponse().getStatus();
                };
                var a=executor.submit(enable);
                var b=executor.submit(enable);
                assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
            }
            assertThat(platform.queryForObject("select migration_version from sys_account_set where code='BOMUP' and enabled and status='READY'",String.class)).isEqualTo("35");
            assertThat(raw.queryForObject("select count(*) from flyway_schema_history where version='2' and success",Integer.class)).isOne();
            assertThat(raw.queryForObject("SELECT oe_no FROM md_product_oe WHERE is_primary AND oe_no_norm='00AB1234'",String.class)).isEqualTo("００ab-12 / 3.4");
            if (version.equals("6")) {
                assertThat(raw.queryForObject("select source_type from purchase_requisition where bill_no='R1'",String.class)).isEqualTo("PRODUCTION_PLAN");
                assertThat(raw.queryForObject("select has_table_privilege(?, 'purchase_order_line','UPDATE') and not has_table_privilege(?,'sys_operation_log','TRUNCATE')",Boolean.class,runtime,runtime)).isTrue();
            }
            for (String table:List.of("md_import_batch","md_product_oe","md_vehicle_model","md_product_vehicle","md_product_partner_code","md_product_partner_price","md_partner_price_audit")) {
                for (String perm:List.of("SELECT","INSERT","UPDATE","DELETE","TRUNCATE","REFERENCES","TRIGGER")) {
                    assertThat(raw.queryForObject("SELECT has_table_privilege(?,?,?)",Boolean.class,runtime,table,perm))
                        .isEqualTo(List.of("SELECT","INSERT","UPDATE","DELETE").contains(perm) || table.equals("md_import_batch") && perm.equals("TRUNCATE"));
                }
            }
            if (version.equals("4")) {
                assertThatThrownBy(()->raw.update("""
                    INSERT INTO sales_out(bill_no,customer_id,bill_date,currency,red_source_bill_id)
                    SELECT 'RED',customer_id,current_date,currency,id FROM sales_out WHERE bill_no='OLD-USD'
                    """)).hasMessageContaining("来源单缺少历史汇率证据");
                assertThat(raw.queryForObject("SELECT partner_code_norm FROM md_product_partner_code WHERE enabled AND NOT is_default",String.class)).isEqualTo("A 0-1/");
                assertThat(raw.queryForObject("SELECT count(*) FROM sales_order WHERE currency='CNY' AND fx_status='KNOWN' AND base_amount=12.34 AND exchange_rate=1",Integer.class)).isOne();
                assertThat(raw.queryForObject("SELECT count(*) FROM sales_order WHERE currency='USD' AND fx_status='LEGACY_UNKNOWN' AND base_amount IS NULL AND exchange_rate IS NULL",Integer.class)).isOne();
                assertThat(raw.queryForObject("SELECT count(*) FROM sales_quote WHERE currency_code IS NULL AND fx_status='LEGACY_UNKNOWN' AND base_amount IS NULL",Integer.class)).isOne();
            }
            if (!version.equals("3")) mvc.perform(patch(toggle).session(session).contentType("application/json")
                .content("{\"enabled\":false}")).andExpect(status().isOk());
        }
        assertThat(raw.queryForObject("select pg_get_constraintdef(oid) from pg_constraint where conname='ck_md_import_batch_type'",String.class)).contains("productVehicle","productOe","bomUpgrade","'bom'");
        raw.update("update md_product set is_produce=true,default_warehouse_id=w.id,default_warehouse_code=w.code from md_warehouse w where w.code='CK-001'");
        var body=new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
            "username",owner,"password",System.getenv("BLD_BOOTSTRAP_PASSWORD"),"accountSetCode","BOMUP"));
        var other=(MockHttpSession)mvc.perform(post("/api/system/login").contentType("application/json").content(body))
            .andExpect(status().isOk()).andReturn().getRequest().getSession(false);
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn where trace_quality='TEST'",Integer.class)).isEqualTo(2);
        assertThat(raw.update("""
            INSERT INTO sys_print_template_revision(template_id,revision_no,schema_version,status,published_by,published_at,layout_json)
            SELECT id,1,1,'PUBLISHED','fixture',now(),'{}' FROM sys_print_template LIMIT 1
            """)).isOne();
        raw.update("""
            INSERT INTO md_cost_grade(code,name,density,updated_by) VALUES ('X','钢',7.85,gen_random_uuid())
            """);
        raw.execute("""
            INSERT INTO prod_routing(code,name,is_template,status,created_by,updated_by)
            VALUES ('GY-033','焊接路线',true,'ENABLED',gen_random_uuid(),gen_random_uuid());
            INSERT INTO prod_routing_step(routing_id,seq,step_name,exec_mode,workshop,next_destination,work_instruction)
            SELECT id,10,'焊接','IN_HOUSE','西厂','送电泳厂','检焊点' FROM prod_routing WHERE code='GY-033';
            INSERT INTO prod_routing_step(routing_id,seq,step_name,exec_mode,vendor_id,next_destination)
            SELECT id,20,'电泳','OUTSOURCE',(SELECT id FROM md_supplier ORDER BY code LIMIT 1),'入库' FROM prod_routing WHERE code='GY-033';
            INSERT INTO prod_product_routing(product_id,routing_id,updated_by)
            SELECT p.id,r.id,r.updated_by FROM md_product p,prod_routing r WHERE p.code IN ('CP-001','PJ-014') AND r.code='GY-033';
            """);
        var templates = raw.queryForList("SELECT * FROM export_template ORDER BY language");
        assertThat(templates).hasSize(2);
        mvc.perform(post("/api/system/account-sets/current/initialize").session(other).header(HEADER,targetId)
            .contentType("application/json").content(new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(
                Map.of("expectedAccountSetId",targetId,"clearBusinessData",true)))).andExpect(status().isOk());
        mvc.perform(get("/api/master-data/tube-sheet-costing/grades/basic").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].code").value("X"));
        assertThat(raw.queryForObject("select count(*) from inv_stock_txn",Integer.class)).isZero();
        assertThat(raw.queryForObject("""
            SELECT count(*) FROM prod_product_routing b JOIN prod_routing r ON b.routing_id=r.id
            JOIN prod_routing_step s ON s.routing_id=r.id WHERE r.code='GY-033'
            """,Integer.class)).isEqualTo(4);
        assertThat(raw.queryForList("SELECT * FROM export_template ORDER BY language")).isEqualTo(templates);
        assertThat(raw.queryForObject("select count(*) from sys_print_template_revision",Integer.class)).isZero();
        assertThat(raw.queryForObject("select count(*) from sys_print_template",Integer.class)).isZero();
        assertThat(raw.queryForList("""
            SELECT conrelid::regclass::text FROM pg_constraint
            WHERE confrelid='md_product'::regclass AND confdeltype='c'
            """,String.class)).containsExactlyInAnyOrder("md_product_vehicle","md_product_oe","sales_catalog_profile");
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE oe_no='OLD-1'",Integer.class)).isOne();
        raw.update("INSERT INTO sales_catalog_profile(product_id) SELECT id FROM md_product WHERE code='FIT-OLD'");
        String legacy="/api/master-data/product/FIT-OLD";
        mvc.perform(post(legacy+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        var legacyVersion=raw.queryForObject("SELECT version FROM md_product WHERE code='FIT-OLD'",Long.class);
        var legacyId=raw.queryForObject("SELECT id::text FROM md_product WHERE code='FIT-OLD'",String.class);
        mvc.perform(delete(legacy).session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        mvc.perform(delete(legacy).param("expectedId",legacyId).param("expectedVersion",Long.toString(legacyVersion+1)).session(other).header(HEADER,targetId))
            .andExpect(status().isConflict());
        mvc.perform(delete(legacy).param("expectedId",legacyId).param("expectedVersion",legacyVersion.toString()).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE oe_no='OLD-1'",Integer.class)).isZero();
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_catalog_profile",Integer.class)).isZero();
        var fitProductId=raw.queryForObject("select id from md_product where code='CP-001'",UUID.class);
        String fit="/api/master-data/fitment/products/"+fitProductId;
        mvc.perform(get(fit)).andExpect(status().isUnauthorized());
        mvc.perform(get(fit).session(other)).andExpect(status().isConflict()).andExpect(header().string("X-Account-Conflict","true"));
        mvc.perform(get(fit).session(other).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(get(fit).session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$.oes[0].oeNo").value("００ab-12 / 3.4"));
        assertThat(platform.queryForObject("select count(*) from sys_permission_catalog where permission_code like 'master.fitment.%' and enabled",Integer.class)).isEqualTo(2);
        raw.update("update md_product set enabled=true where code='CP-001'");
        {
            String api="/api/master-data/customer-material-prices";
            mvc.perform(get(api+"/mappings").session(other)).andExpect(status().isConflict());
            mvc.perform(get(api+"/mappings").session(other).header(HEADER,id)).andExpect(status().isConflict());
            var product=raw.queryForObject("select id from md_product where code='CP-001'",UUID.class);
            var customer=raw.queryForObject("select id from md_customer where enabled limit 1",UUID.class);
            raw.update("UPDATE md_customer SET audit_status='AUDITED' WHERE id=?",customer);
            raw.update("UPDATE md_product SET audit_status='AUDITED' WHERE id=?",product);
            var mapping=mvc.perform(post(api+"/mappings").session(other).header(HEADER,targetId).contentType("application/json")
                .content("""
                    {"partnerId":"%s","productId":"%s","partnerProductCode":"S1-01"}
                    """.formatted(customer,product))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString().replace("\"","");
            String price="""
                {"unitPrice":"1.123456","taxRate":13,"taxIncluded":true,"reason":"首价","requestId":"%s"}
                """.formatted(UUID.randomUUID());
            String path=api+"/mappings/"+mapping+"/prices/USD";
            for(int i=0;i<2;i++) mvc.perform(put(path).session(other).header(HEADER,targetId).contentType("application/json").content(price))
                .andExpect(status().isOk());
            mvc.perform(put(path.replace("customer","supplier")).session(other).header(HEADER,targetId).contentType("application/json").content(price))
                .andExpect(status().isNotFound());
            mvc.perform(get(api+"/audit?mappingId="+mapping).session(other).header(HEADER,targetId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1));
            mvc.perform(patch(api+"/mappings/"+mapping).session(other).header(HEADER,targetId).contentType("application/json")
                .content("{\"productId\":null,\"expectedVersion\":0}")).andExpect(status().isBadRequest());
            for(String sql:List.of("UPDATE md_partner_price_audit SET reason='x'","DELETE FROM md_partner_price_audit"))
                org.assertj.core.api.Assertions.assertThatThrownBy(()->raw.update(sql)).hasMessageContaining("只允许追加");
        }
        String data="""
            {"expectedVersion":0,"vehicles":[{"nameZh":"凯美瑞","nameEn":"Camry","createModel":true}],
             "oes":[{"oeNo":"00-A"},{"oeNo":"00-B","sortNo":1}]}
            """;
        mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json").content(data))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1))
            .andExpect(jsonPath("$.oes[0].primary").value(true));
        mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json").content(data))
            .andExpect(status().isConflict());
        String patchUrl="/api/master-data/product/CP-001";
        String promote="{\"expectedId\":\""+fitProductId+"\",\"version\":1,\"changes\":{\"oeNo\":\"００Ｂ\"}}";
        String grant="UPDATE sys_permission SET enabled=? WHERE permission_code='master.fitment.manage' AND role_id=(SELECT id FROM sys_role WHERE code='ADMIN')";
        try {
            platform.update(grant,false);
            mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json").content(data))
                .andExpect(status().isForbidden());
            mvc.perform(patch(patchUrl).session(other).header(HEADER,targetId).contentType("application/json").content(promote))
                .andExpect(status().isForbidden());
            mvc.perform(post("/api/master-data/product").session(other).header(HEADER,targetId).contentType("application/json")
                .content("{\"oeNo\":null}")).andExpect(status().isForbidden());
        } finally { platform.update(grant,true); }
        mvc.perform(patch(patchUrl).session(other).header(HEADER,targetId).contentType("application/json").content(promote))
            .andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE code='CP-001' AND version=2",String.class)).isEqualTo("００Ｂ");
        assertThat(raw.queryForObject("SELECT count(*) FROM sys_operation_log WHERE action_code='UPDATE_FITMENT' AND operated_by IS NOT NULL AND account_set_id=?::uuid",Integer.class,targetId)).isEqualTo(2);
        raw.update("UPDATE md_product SET enabled=false WHERE code='CP-001'");
        mvc.perform(put(fit).session(other).header(HEADER,targetId).contentType("application/json")
            .content("{\"expectedVersion\":2,\"oes\":[]}")).andExpect(status().isConflict());
        raw.update("UPDATE md_product SET enabled=true WHERE code='CP-001'");
        String models="/api/master-data/fitment/models";
        String targetModel=mvc.perform(post(models).session(other).header(HEADER,targetId).contentType("application/json")
            .content("{\"nameZh\":\"新车型\",\"nameEn\":\"New Car\",\"aliases\":[\"alias\"]}"))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        var merge=mapper.createObjectNode();
        merge.put("target",mapper.readTree(targetModel).get("id").asText());
        merge.put("source",raw.queryForObject("select id::text from md_vehicle_model where name_en='Camry'",String.class));
        merge.put("sourceVersion",0).put("targetVersion",0);
        raw.update("""
            INSERT INTO md_product_vehicle(product_id,model_id,name_zh,name_en)
            SELECT p.id,m.id,m.name_zh,m.name_en FROM md_product p,md_vehicle_model m
            WHERE p.code='CP-001' AND m.name_en='New Car'
            """);
        var plan=mvc.perform(post(models+"/merge-preview").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(mapper.readTree(plan).path("duplicates").asInt()).isEqualTo(1);
        merge.put("confirmation",mapper.readTree(plan).get("confirmation").asText());
        raw.update("UPDATE md_product SET enabled=false WHERE code='CP-001'");
        mvc.perform(post(models+"/merge").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isConflict());
        raw.update("UPDATE md_product SET enabled=true,version=version+1 WHERE code='CP-001'");
        mvc.perform(post(models+"/merge").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isConflict());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle",Integer.class)).isEqualTo(2);
        assertThat(raw.queryForObject("SELECT count(*) FROM md_vehicle_model WHERE enabled AND version=0",Integer.class)).isEqualTo(2);
        plan=mvc.perform(post(models+"/merge-preview").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        merge.put("confirmation",mapper.readTree(plan).get("confirmation").asText());
        mvc.perform(post(models+"/merge").session(other).header(HEADER,targetId).contentType("application/json")
            .content(merge.toString())).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT name_en FROM md_product_vehicle WHERE is_primary",String.class)).isEqualTo("New Car");
        mvc.perform(get(models).param("q","camry").session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$[0].nameEn").value("New Car"));
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle",Integer.class)).isEqualTo(1);
        assertThat(raw.queryForObject("SELECT version FROM md_product WHERE code='CP-001'",Long.class)).isEqualTo(4L);
        mvc.perform(get("/api/master-data/fitment/details").param("ids",fit.substring(fit.lastIndexOf('/')+1))
            .session(other).header(HEADER,targetId)).andExpect(status().isOk());
        mvc.perform(get("/api/master-data/fitment/products").param("q","alias").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].code").value("CP-001"));
        String list="/api/lists/product-master-list";
        for (String term : java.util.List.of("新车型","new car","alias","00B","00 B","Camry")) {
            mvc.perform(get(list).param("keyword",term).session(other).header(HEADER,targetId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.rows[?(@.code=='CP-001')].oeNo").value(
                    org.hamcrest.Matchers.hasItem("００Ｂ")));
        }
        mvc.perform(get(list).param("keyword","---///").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(0));
        var csv=mvc.perform(get(list+"/export.csv").param("keyword","alias").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(csv).contains("CP-001").doesNotContain("vehicleSummary","oeSummary","新车型");
        mvc.perform(get(list).param("keyword","CP-001").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.rows[0].closeStatusLabel").value("未关闭"))
            .andExpect(jsonPath("$.rows[0].frozenStatusLabel").value("未冻结"))
            .andExpect(jsonPath("$.rows[0].voidStatus").value("未作废"))
            .andExpect(jsonPath("$.rows[0].vehicleSummary").value("新车型"));
        String products="/api/master-data/fitment/products";
        mvc.perform(get(products).param("terms","cp-001").param("q","alias\0").session(other).header(HEADER,targetId))
            .andExpect(status().isBadRequest());
        for (String symbol : List.of("_","%","\\")) {
            String phrase="A"+symbol+"B";
            for (String alias : List.of("AB","AxB",phrase)) {
                raw.update("UPDATE md_vehicle_model SET aliases=array_append(aliases,?) WHERE name_en='New Car'",alias);
                try {
                    for (String url : List.of(products,list,list+"/export.csv")) {
                        var response=mvc.perform(get(url).param("terms","cp-001",phrase.toLowerCase(java.util.Locale.ROOT))
                            .session(other).header(HEADER,targetId)).andExpect(status().isOk()).andReturn().getResponse();
                        assertThat(response.getContentAsString().contains("CP-001")).as("%s %s %s",url,phrase,alias)
                            .isEqualTo(alias.equals(phrase));
                    }
                } finally {
                    raw.update("UPDATE md_vehicle_model SET aliases=array_remove(aliases,?) WHERE name_en='New Car'",alias);
                }
            }
        }
        verifyFitmentSearch(other,targetId,grant,list);
        var permission=org.mockito.Mockito.mock(com.bld.erp.system.security.CurrentPermissionService.class);
        org.mockito.Mockito.when(permission.hasPermission("master.fitment.read")).thenReturn(true);
        var fixtures=raw.queryForList("""
            INSERT INTO md_product(code,name,unit,product_category_id,unit_id)
            SELECT 'FIT-SQL-'||n,p.name,p.unit,p.product_category_id,p.unit_id
            FROM md_product p CROSS JOIN generate_series(1,199) n WHERE p.code='CP-001' RETURNING id::text
            """,String.class);
        raw.update("""
            INSERT INTO md_product_vehicle(product_id,name_zh,is_primary)
            SELECT unnest(?::uuid[]),'新车型',true
            """,(Object)fixtures.toArray(String[]::new));
        for (int size : new int[]{1,20,200}) {
            var jdbc=org.mockito.Mockito.spy(new com.bld.erp.system.tenant.TenantJdbc(raw.getDataSource()));
            var ids=new java.util.ArrayList<String>();
            ids.add(fit.substring(fit.lastIndexOf('/')+1));
            ids.addAll(fixtures.subList(0,size-1));
            var dataSet=new com.bld.erp.masterdata.application.FitmentReads(jdbc,permission).summaries(ids,false);
            assertThat(dataSet).hasSize(size);
            assertThat(dataSet.get(ids.getFirst())).containsEntry("vehicleSummary","新车型");
            org.mockito.Mockito.verify(jdbc,org.mockito.Mockito.times(2)).queryForList(
                org.mockito.ArgumentMatchers.contains("ANY(?::uuid[]) GROUP BY product_id"),org.mockito.ArgumentMatchers.any(Object[].class));
        }
        raw.update("UPDATE md_product SET enabled=true WHERE code LIKE 'FIT-SQL-%'");
        String api="/api/master-data/import/";
        class Harness {
            final Map<List<String>,org.springframework.mock.web.MockMultipartFile> files=new HashMap<>();
            org.springframework.mock.web.MockMultipartFile book(String type,String... lines) throws Exception {
                try (var stream=getClass().getResourceAsStream("/master-data-import/"+type+".xlsx");
                     var workbook=new org.apache.poi.xssf.usermodel.XSSFWorkbook(stream);
                     var out=new java.io.ByteArrayOutputStream()) {
                    var sheet=workbook.getSheet("导入数据");
                    int i=2;
                    for (var line:lines) {
                        var row=sheet.createRow(i++);
                        int j=0;
                        for (var value:line.split("\\|",-1)) {
                            var cell=row.createCell(j++);
                            if (value.equals("#formula")) cell.setCellFormula("1+1");
                            else if (value.equals("#number")) cell.setCellValue(123);
                            else cell.setCellValue(value);
                        }
                    }
                    workbook.write(out);
                    return new org.springframework.mock.web.MockMultipartFile("file","test.xlsx","application/octet-stream",out.toByteArray());
                }
            }
            String preview(String type,String mode,boolean ok,String... lines) throws Exception {
                var key=List.of(type,String.join("\n",lines));
                if (!files.containsKey(key)) files.put(key,book(type,lines));
                var response=mvc.perform(multipart(api+"jobs/"+type+"/preview").file(files.get(key))
                    .param("mode",mode).session(other).header(HEADER,targetId))
                    .andExpect(status().isCreated()).andExpect(jsonPath("$.canConfirm").value(ok)).andReturn().getResponse();
                return api+"jobs/"+new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray()).get("id").asText();
            }
        }
        var h=new Harness();
        String oe="productOe",car="productVehicle",a="FIT-SQL-1",b="FIT-SQL-2";
        raw.update("UPDATE md_product SET code=? WHERE code=?",a.toLowerCase(Locale.ROOT),b);
        h.preview(oe,"ADD",false,a+"|AMBIGUOUS");
        raw.update("UPDATE md_product SET code=? WHERE code=?",b,a.toLowerCase(Locale.ROOT));
        var add=h.preview(oe,"ADD",true," fit-Sql-1 |001-a|是","FIT-SQL-2|001A");
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE oe_no_norm='001A'",Integer.class)).isZero();
        mvc.perform(post(add+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        for (int n=0;n<2;n++) mvc.perform(post(add+"/confirm").param("collisionsConfirmed","true")
            .session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE code=?",String.class,a)).isEqualTo("001-a");
        var repeated=h.preview(oe,"ADD",false," fit-Sql-1 |001-a|是","FIT-SQL-2|001A");
        mvc.perform(get(repeated).session(other).header(HEADER,targetId)).andExpect(jsonPath("$.fitment.duplicate").value(true));
        h.preview(oe,"ADD",false,a+"|001A");
        h.preview(oe,"MERGE",false,a+"|002",a+"|00-2");
        h.preview(oe,"MERGE",false,b+"|003|是",b+"|004|是");
        raw.update("UPDATE md_product SET enabled=false WHERE code=?",b);
        h.preview(oe,"MERGE",false,b+"|003");
        raw.update("UPDATE md_product SET enabled=true WHERE code=?",b);
        var bad=h.preview(oe,"MERGE",false,a+"|#number","=TEST|009");
        var receipt=mvc.perform(get(bad+"/error-receipt").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andReturn().getResponse();
        try (var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(receipt.getContentAsByteArray()))) {
            assertThat(book.getSheetAt(0).getRow(3).getCell(1).getCellType()).isEqualTo(org.apache.poi.ss.usermodel.CellType.STRING);
        }
        for (var lines:List.of(new String[0],new String[]{a+"|#formula"}))
            mvc.perform(multipart(api+"jobs/productOe/preview").file(h.book(oe,lines)).param("mode","REPLACE")
                .session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        raw.update("INSERT INTO md_product_oe(product_id,oe_no,number_kind) SELECT id,'RK-777','BRAND' FROM md_product WHERE code=?",a);
        // Exercise the controller advice with a real constraint violation in this disposable tenant.
        raw.execute("ALTER TABLE md_import_batch ADD CONSTRAINT reject_oe_fixture CHECK (import_type <> 'productOe') NOT VALID");
        try {
            mvc.perform(multipart(api+"jobs/productOe/preview").file(h.book(oe,a+"|RK-NEW"))
                .session(other).header(HEADER,targetId)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value("导入数据与现有资料冲突，请核对后重新预检"));
        } finally {
            raw.execute("ALTER TABLE md_import_batch DROP CONSTRAINT reject_oe_fixture");
        }
        var brand=h.preview(oe,"MERGE",false,a+"|rk 777");
        mvc.perform(get(brand).session(other).header(HEADER,targetId))
            .andExpect(jsonPath("$.rows[0].errors[0].field").value("oeNo"))
            .andExpect(jsonPath("$.rows[0].errors[0].message").value(org.hamcrest.Matchers.containsString("品牌号")));
        mvc.perform(post(brand+"/confirm").param("collisionsConfirmed","true").session(other).header(HEADER,targetId))
            .andExpect(status().isConflict());
        var late=h.preview(oe,"ADD",true,a+"|RK-888");
        raw.update("INSERT INTO md_product_oe(product_id,oe_no,number_kind) SELECT id,'RK888','BRAND' FROM md_product WHERE code=?",a);
        mvc.perform(post(late+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE number_kind='OE' AND oe_no_norm IN ('RK777','RK888')",Integer.class)).isZero();
        var replace=h.preview(oe,"REPLACE",true,a+"|000B");
        mvc.perform(post(replace+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isBadRequest());
        mvc.perform(post(replace+"/confirm").param("replaceConfirmed","true").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_oe WHERE number_kind='BRAND' AND oe_no='RK-777' AND NOT is_primary",Integer.class)).isOne();
        var oeMerge=h.preview(oe,"MERGE",true,a+"|000b|||补录",a+"|NEW");
        mvc.perform(post(oeMerge+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT remark FROM md_product_oe WHERE oe_no='000B' AND is_primary",String.class)).isEqualTo("补录");
        assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE code=?",String.class,a)).isEqualTo("000B");
        var stale=h.preview(oe,"MERGE",true,a+"|000C");
        raw.update("UPDATE md_product SET version=version+1 WHERE code=?",a);
        mvc.perform(post(stale+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        raw.update("INSERT INTO md_vehicle_model(name_zh,name_en) VALUES ('样车','Sample')");
        var model=h.preview(car,"MERGE",true,a+"|样车");
        raw.update("UPDATE md_vehicle_model SET version=version+1 WHERE name_en='Sample'");
        mvc.perform(post(model+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        for (var path:List.of(stale,model)) mvc.perform(get(path).session(other).header(HEADER,targetId))
            .andExpect(jsonPath("$.status").value("STALE"));
        var cars=h.preview(car,"MERGE",true,a+"|样车|Other",b+"|未知车",a+"||Sample");
        mvc.perform(get(cars).session(other).header(HEADER,targetId)).andExpect(jsonPath("$.fitment.warnings.length()").value(2));
        mvc.perform(post(cars+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle WHERE name_zh='未知车' AND model_id IS NULL",Integer.class)).isOne();
        try {
            platform.update(grant,false);
            for (var type:List.of(oe,car)) {
                var path=type.equals(car)?cars:add;
                for (var req:List.of(get(api+"templates/"+type),get(api+"jobs").param("type",type),get(path),
                    get(path+"/error-receipt"),post(path+"/confirm"),multipart(api+"jobs/"+type+"/preview").file(h.book(type))))
                    mvc.perform(req.session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            }
            for (String type:List.of("product","productCategory","unit","customer","supplier","warehouse","employee",
                "financialAccount","productName","bom","bomUpgrade"))
                mvc.perform(get(api+"templates/"+type).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        } finally { platform.update(grant,true); }
        String general=grant.replace("master.fitment.manage","master.data.manage");
        try {
            platform.update(general,false);
            mvc.perform(get(api+"templates/productOe").session(other).header(HEADER,targetId)).andExpect(status().isOk());
            mvc.perform(get(api+"jobs").param("type",car).session(other).header(HEADER,targetId)).andExpect(status().isOk());
            mvc.perform(get(api+"templates/product").session(other).header(HEADER,targetId)).andExpect(status().isOk());
            mvc.perform(get(api+"templates/warehouse").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            var upload=mvc.perform(multipart(api+"jobs/product/preview").file(h.book("product","CHECK391|验证"))
                .session(other).header(HEADER,targetId)).andExpect(status().isCreated()).andReturn().getResponse();
            var productJob=new com.fasterxml.jackson.databind.ObjectMapper().readTree(upload.getContentAsByteArray()).get("id").asText();
            mvc.perform(get(api+"jobs").param("type","product").session(other).header(HEADER,targetId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.jobs[0].id").value(productJob));
            String productGrant=grant.replace("master.fitment.manage","master.product.write");
            try {
                platform.update(productGrant,false);
                platform.update(general,true);
                var jobs=mvc.perform(get(api+"jobs").session(other).header(HEADER,targetId))
                    .andExpect(status().isOk()).andReturn().getResponse();
                assertThat(jobs.getContentAsString()).doesNotContain(productJob);
                platform.update(general,false);
                mvc.perform(get(api+"templates/product").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            } finally { platform.update(productGrant,true); }
            var only=h.preview(car,"MERGE",true,b+"|另一车型");
            mvc.perform(post(only+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        } finally { platform.update(general,true); }
        String single=h.preview(car,"ADD",true,"FIT-SQL-99|卡罗拉");
        mvc.perform(post(single+"/confirm").param("mode","MERGE").session(other).header(HEADER,targetId))
            .andExpect(status().isBadRequest());
        mvc.perform(get(single).session(other).header(HEADER,targetId)).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("VALIDATED"));
        mvc.perform(post(single+"/confirm").param("mode","ADD").session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("COMMITTED"));
        assertThat(raw.queryForObject("SELECT count(*) FROM md_product_vehicle WHERE name_zh='卡罗拉' AND name_en IS NULL AND remark IS NULL",Integer.class)).isOne();
        String retry=h.preview(oe,"ADD",true,"FIT-SQL-19|RETRY-19|是")+"/confirm";
        try (var gate=raw.getDataSource().getConnection(); var statement=gate.createStatement()) {
            gate.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            mvc.perform(post(retry).session(other).header(HEADER,targetId)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("稍后重试")));
            gate.rollback();
        }
        mvc.perform(post(retry).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        var pid=raw.queryForObject("SELECT id FROM md_product WHERE code='FIT-SQL-19'",UUID.class);
        raw.update("UPDATE md_product_vehicle SET name_en=' ',remark='  ' WHERE product_id=?",pid);
        mvc.perform(get("/api/master-data/fitment/details").param("ids",pid.toString()).session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$['"+pid+"'].vehicleDetails").value("新车型"))
            .andExpect(jsonPath("$['"+pid+"'].oeDetails").value("RETRY-19"));
        String product="/api/master-data/product/FIT-SQL-19";
        raw.update("UPDATE md_product SET audit_status='AUDITED' WHERE id=?",pid);
        raw.update("INSERT INTO sales_order(bill_no,customer_id,bill_date) SELECT 'FIT-ORDER',id,current_date FROM md_customer LIMIT 1");
        raw.update("INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount) SELECT id,1,?,1,1,1 FROM sales_order WHERE bill_no='FIT-ORDER'",pid);
        mvc.perform(post(product+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        raw.update("DELETE FROM sales_order WHERE bill_no='FIT-ORDER'");
        mvc.perform(post(product+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        var versionToDelete=raw.queryForObject("SELECT version FROM md_product WHERE id=?",Long.class,pid);
        mvc.perform(delete(product).param("expectedId",pid.toString()).param("expectedVersion",versionToDelete.toString()).session(other).header(HEADER,targetId)).andExpect(status().isOk());
        for (String table:List.of("md_product_vehicle","md_product_oe"))
            assertThat(raw.queryForObject("SELECT count(*) FROM "+table+" WHERE product_id=?",Integer.class,pid)).isZero();
        for (var field:List.of("fitment","oeNo","brand")) {
            String code="FIT-SQL-"+(10+field.length());
            String job=h.preview(oe,"ADD",true,code+"|IMPORT-"+field+"|是");
            raceFitment(raw,other,targetId,code,field,job);
        }
        raw.update("DELETE FROM md_product WHERE id=ANY(?::uuid[])",(Object)fixtures.toArray(String[]::new));
        String root="/api/master-data/import", preview=root+"/jobs/bom/preview";
        var bytes=BomHardeningTest.workbook(sheet -> BomHardeningTest.importLine(sheet,2,"CP-001","PJ-014","1",""));
        var file=new org.springframework.mock.web.MockMultipartFile("file","test.xlsx","application/octet-stream",bytes);
        mvc.perform(multipart(preview).file(file)).andExpect(status().isUnauthorized());
        mvc.perform(post(root+"/jobs/"+UUID.randomUUID()+"/confirm")).andExpect(status().isUnauthorized());
        var result=mvc.perform(multipart(preview).file(file).session(other).header(HEADER,targetId))
            .andExpect(jsonPath("$.rows[0].payload.code_vehicleSummary").value("新车型"))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.canConfirm").value(true)).andReturn();
        var batch=new com.fasterxml.jackson.databind.ObjectMapper().readTree(result.getResponse().getContentAsByteArray()).path("id").asText();
        String job=root+"/jobs/"+batch;
        mvc.perform(post("/api/system/account-sets/current").session(other).header(HEADER,targetId)
            .contentType("application/json").content("{\"accountSetCode\":\"FIRST\"}")).andExpect(status().isOk());
        mvc.perform(get(job).session(other).header(HEADER,id)).andExpect(status().isNotFound());
        mvc.perform(get(fit).session(other).header(HEADER,id)).andExpect(status().isOk()).andExpect(jsonPath("$.oes").isEmpty());
        mvc.perform(post("/api/system/account-sets/current").session(other).header(HEADER,id)
            .contentType("application/json").content("{\"accountSetCode\":\"BOMUP\"}")).andExpect(status().isOk());
        for (var path : List.of(root+"/templates",root+"/templates/bom",root+"/jobs",job,job+"/error-receipt")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).session(other)).andExpect(status().isConflict());
            mvc.perform(get(path).session(other).header(HEADER,id)).andExpect(status().isConflict());
        }
        var sql="UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE account_set_id=(SELECT id FROM sys_account_set WHERE code='BOMUP') AND user_id=(SELECT id FROM sys_user WHERE username=?)";
        try {
            platform.update(sql,"WAREHOUSE",owner);
            mvc.perform(get(fit).session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            mvc.perform(multipart(preview).file(file).session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            mvc.perform(post(job+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
            mvc.perform(get(job+"/error-receipt").session(other).header(HEADER,targetId)).andExpect(status().isForbidden());
        } finally { platform.update(sql,"ADMIN",owner); }
        mvc.perform(post(job+"/confirm").session(other).header(HEADER,targetId)).andExpect(status().isOk());
        mvc.perform(post(patchUrl+"/reverse").session(other).header(HEADER,targetId)).andExpect(status().isConflict());
        String bomId=raw.queryForObject("SELECT id::text FROM prod_bom",String.class);
        mvc.perform(get("/api/production/boms/"+bomId).session(other).header(HEADER,targetId))
            .andExpect(status().isOk()).andExpect(jsonPath("$.vehicleSummary").value("新车型"))
            .andExpect(jsonPath("$.oeDetails").exists());
        assertThat(raw.queryForObject("select count(*) from md_import_batch where bom_summary is not null and status='COMMITTED'",Integer.class)).isOne();
    }

    private void verifyFitmentSearch(MockHttpSession session,String account,String grant,String list) throws Exception {
        String readGrant=grant.replace("fitment.manage","fitment.read");
        try {
            platform.update(grant,false);
            String products="/api/master-data/fitment/products";
            mvc.perform(get(products).session(session).header(HEADER,account)).andExpect(status().isOk());
            for (var request:List.of(get(products).param("grouped","true"),get(products).param("missing","collision")))
                mvc.perform(request.session(session).header(HEADER,account)).andExpect(status().isForbidden());
            for (boolean allowed:List.of(true,false)) {
                platform.update(readGrant,allowed);
                for (String term:List.of("新车型","New Car","alias","00A","00 A","CP-001")) {
                    boolean visible=allowed || term.equals("CP-001");
                    var result=mvc.perform(get(list).param("keyword",term).session(session).header(HEADER,account))
                        .andExpect(status().isOk()).andReturn().getResponse();
                    assertThat(result.getContentAsString().contains("CP-001")).as(term).isEqualTo(visible);
                    var export=mvc.perform(get(list+"/export.csv").param("keyword",term).session(session).header(HEADER,account))
                        .andExpect(status().isOk()).andReturn().getResponse();
                    assertThat(export.getContentAsString().contains("CP-001")).as(term).isEqualTo(visible);
                }
            }
        } finally {
            platform.update(readGrant,true);
            platform.update(grant,true);
        }
    }

    private void raceFitment(org.springframework.jdbc.core.JdbcTemplate raw,MockHttpSession session,String account,
                             String code,String field,String job) throws Exception {
        UUID product=raw.queryForObject("SELECT id FROM md_product WHERE code=?",UUID.class,code);
        long deadlocks=raw.queryForObject("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()",Long.class);
        var edit=field.equals("fitment")
            ? put("/api/master-data/fitment/products/"+product).content("{\"expectedVersion\":0,\"oes\":[{\"oeNo\":\"EDIT\"}]}")
            : patch("/api/master-data/product/"+code).content("{\"expectedId\":\""+product+"\",\"version\":0,\"changes\":{\""+field+"\":\"EDIT\"}}");
        try (var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
             var gate=raw.getDataSource().getConnection(); var statement=gate.createStatement()) {
            gate.setAutoCommit(false);
            statement.execute("SELECT pg_advisory_xact_lock(71010,1)");
            var confirm=pool.submit(()->mvc.perform(post(job+"/confirm").session(session).header(HEADER,account))
                .andReturn().getResponse().getStatus());
            var save=pool.submit(()->mvc.perform(edit.contentType("application/json").session(session).header(HEADER,account))
                .andReturn().getResponse().getStatus());
            // Prove both independent backend connections reached the gate before releasing either.
            long end=System.nanoTime()+3_000_000_000L;
            int waiting;
            do {
                Thread.sleep(25);
                try (var r=statement.executeQuery("""
                    SELECT count(distinct pid) FROM pg_locks WHERE locktype='advisory' AND classid=71010
                    AND objid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND NOT granted
                    """)) { r.next(); waiting=r.getInt(1); }
            } while (waiting<2 && System.nanoTime()<end);
            gate.commit();
            assertThat(waiting).as(field).isEqualTo(2);
            int imported=confirm.get();
            assertThat(List.of(imported,save.get())).as(field).containsExactlyInAnyOrder(200,409);
            String expected=imported==200 ? "IMPORT-"+field : field.equals("brand") ? null : "EDIT";
            assertThat(raw.queryForObject("SELECT oe_no FROM md_product WHERE id=?",String.class,product))
                .as(field).isEqualTo(expected);
            if (field.equals("brand") && imported!=200)
                assertThat(raw.queryForObject("SELECT brand FROM md_product WHERE id=?",String.class,product)).isEqualTo("EDIT");
        }
        assertThat(raw.queryForObject("SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()",Long.class))
            .isEqualTo(deadlocks);
        assertThat(raw.queryForObject("""
            SELECT version=1 AND oe_no IS NOT DISTINCT FROM
                (SELECT oe_no FROM md_product_oe WHERE product_id=p.id AND is_primary)
            FROM md_product p WHERE id=?
            """,Boolean.class,product)).isTrue();
    }

    private PriceWorkbookChecks workbook(String code) throws Exception {
        var target=NativeFixture.create(lifecycle,platform,owner,code);
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE md_product SET enabled=true,audit_status='AUDITED' WHERE code IN ('CP-001','CP-002')");
        raw.update("INSERT INTO md_customer(code,name,audit_status) VALUES('WBC','工作簿','AUDITED')");
        return new PriceWorkbookChecks(mvc,loginAccount(code),target.get("id").toString(),raw,platform);
    }

    @Test void partnerCodeAndAuditContract() throws Exception {
        var w = workbook("U2PRICE");
        var db = w.db();
        var json = PriceWorkbookChecks.JSON;
        var user = w.user();
        String account = w.account(), api = "/api/master-data/customer-material-prices";
        for (String code : List.of("a","A","A-1","A1","Ａ１","001","1","\u00a0A","\u3000A","\u2003A","\u200bA")) {
            mvc.perform(post("/api/master-data/unit").session(user).header(HEADER,account).contentType("application/json")
                .content(json.writeValueAsString(Map.of("code","\t" + code + " ")))).andExpect(status().isCreated());
            assertThat(db.queryForObject("SELECT code FROM md_unit WHERE code=?",String.class,code)).isEqualTo(code);
        }
        var unitId=db.queryForObject("SELECT id FROM md_unit WHERE code='a'",UUID.class);
        partnerWrite(user,account,"/api/master-data/unit/a",json.writeValueAsString(
            Map.of("expectedId",unitId,"version",0,"changes",Map.of("decimalPlaces",3))),200);
        assertThat(db.queryForList("SELECT decimal_places FROM md_unit WHERE code IN ('a','A') ORDER BY decimal_places",
            Integer.class)).containsExactly(0,3);
        assertThat(db.queryForObject("SELECT oe_key_v1('ａ-１')",String.class)).isEqualTo("A1");
        assertThat(db.queryForObject("SELECT vehicle_key_v1('ａ-１')",String.class)).isEqualTo("A-1");
        for (String code : List.of("A-1","A1","Ａ１","001","\u2003A","\u200bA")) {
            assertThat(db.queryForObject("SELECT partner_code_norm(?)",String.class,"\t\u00a0"+code+"\u3000")).isEqualTo(code);
        }

        String edge = "\u200b\u0085\ufeff";
        var job = w.preview(PriceWorkbookChecks.line("\u0085A-1\u0085","1",9,edge+"导入"+edge));
        w.save(job);
        var mapping = db.queryForObject("SELECT id FROM md_product_partner_code WHERE partner_product_code='A-1'",UUID.class);
        String price = api+"/mappings/"+mapping+"/prices/CNY";
        String before = w.snapshot();
        var invalid = w.preview(PriceWorkbookChecks.line("BAD1","1",9,""), PriceWorkbookChecks.line("BAD2","1",9,"\u200b"),
            PriceWorkbookChecks.line("BAD3","1",9,"x".repeat(1001)), PriceWorkbookChecks.line("OK","1"));
        assertThat(invalid.path("errorRows").asInt()).as(invalid.toString()).isEqualTo(3);
        for (int i=0;i<3;i++) assertThat(invalid.path("rows").get(i).path("errors").findValuesAsText("field")).containsOnlyOnce("reason");
        assertThat(w.confirm(invalid,true)).isEqualTo(400);
        var csv = mvc.perform(get(PriceWorkbookChecks.JOB+w.id(invalid)+"/error-receipt").session(user).header(HEADER,account))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(csv).contains("\u200b","x".repeat(1001));

        var manualId = UUID.randomUUID();
        var manual = json.createObjectNode().put("expectedVersion",0).put("unitPrice","2").put("taxIncluded",true)
            .put("taxRate","13").put("requestId",manualId.toString());
        var batch = json.createObjectNode().put("currencyCode","CNY").put("expectedTaxIncluded",true)
            .put("mode","FIXED").put("delta","1");
        batch.putArray("mappingIds").add(mapping.toString());
        String preview = api+"/adjustments/preview", confirm = api+"/adjustments/confirm";
        for (String bad : List.of("", "\u200b", edge, "x".repeat(1001))) {
            partnerWrite(user,account,price,manual.put("reason",bad).toString(),400);
            partnerWrite(user,account,preview,batch.put("reason",bad).toString(),400);
        }
        String failures = "SELECT count(*) FROM sys_operation_log WHERE NOT success";
        var count = db.queryForObject(failures,Long.class);
        mvc.perform(put(price).session(user).header(HEADER,account).contentType("application/json")
            .content(manual.put("reason","x".repeat(1001)).toString())).andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.message").value("原因不能超过1000字"));
        assertThat(db.queryForObject(failures,Long.class)).isEqualTo(count);
        var ids = db.queryForMap("SELECT partner_id,product_id FROM md_product_partner_code WHERE id=?",mapping);
        manual.remove("expectedVersion");
        partnerWrite(user,account,api+"/mappings",json.writeValueAsString(Map.of("partnerId",ids.get("partner_id"),
            "productId",ids.get("product_id"),"partnerProductCode","ROLLBACK","prices",Map.of("USD",manual))),400);
        assertThat(w.snapshot()).isEqualTo(before);
        manual.put("expectedVersion",0);
        partnerWrite(user,account,price,manual.put("reason",edge+"手工"+edge).toString(),200);
        partnerWrite(user,account,price,manual.put("reason","手工").toString(),200);
        manual.put("requestId",UUID.randomUUID().toString());
        partnerWrite(user,account,price,manual.toString(),409);
        before = w.snapshot();
        partnerWrite(user,account,price,manual.put("expectedVersion",1).toString(),200);
        assertThat(w.snapshot()).isEqualTo(before);

        var plan = json.readTree(mvc.perform(post(preview).session(user).header(HEADER,account).contentType("application/json")
            .content(batch.put("reason",edge+"批量"+edge).toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        var batchRequest = UUID.randomUUID();
        batch.put("requestId",batchRequest.toString()).put("previewDigest",plan.get("previewDigest").asText());
        batch.putArray("targets").addObject().put("mappingId",mapping.toString()).put("expectedVersion",1);
        partnerWrite(user,account,confirm,batch.put("reason","\u200b").toString(),400);
        assertThat(w.snapshot()).isEqualTo(before);
        partnerWrite(user,account,confirm,batch.put("reason","批量").toString(),200);
        partnerWrite(user,account,confirm,batch.put("reason",edge+"批量").toString(),200);
        before = w.snapshot();
        partnerWrite(user,account,confirm,batch.put("requestId",manualId.toString()).toString(),409);
        partnerWrite(user,account,price,manual.put("requestId",batchRequest.toString()).put("expectedVersion",2).toString(),409);
        assertThat(w.snapshot()).isEqualTo(before);
        var actor = platform.queryForObject("SELECT id FROM sys_user WHERE username=?",UUID.class,owner);
        var rows = db.queryForList("SELECT * FROM md_partner_price_audit WHERE mapping_id=? ORDER BY new_version",mapping);
        assertThat(rows).hasSize(3);
        for (int i=0;i<3;i++) {
            var row = rows.get(i);
            assertThat(row).containsEntry("mapping_id",mapping).containsEntry("currency_code","CNY")
                .containsEntry("source",List.of("IMPORT","MANUAL","BATCH").get(i))
                .containsEntry("reason",List.of("导入","手工","批量").get(i))
                .containsEntry("operator_id",actor).containsEntry("operator_name",owner).containsEntry("confirm_zero_price",false)
                .containsEntry("old_version",i==0?null:i-1L).containsEntry("new_version",(long)i)
                .containsEntry("old_tax_included",i==0?null:true).containsEntry("new_tax_included",true)
                .containsEntry("old_unit_price",i==0?null:java.math.BigDecimal.valueOf(i).setScale(6))
                .containsEntry("new_unit_price",java.math.BigDecimal.valueOf(i+1).setScale(6))
                .containsEntry("old_tax_rate",i==0?null:new java.math.BigDecimal("13.0000"))
                .containsEntry("new_tax_rate",new java.math.BigDecimal("13.0000"));
            if (i==0) assertThat(row.get("request_id")).isInstanceOf(UUID.class);
            else assertThat(row.get("request_id")).isEqualTo(i==1?manualId:batchRequest);
            if (i==2) assertThat(row.get("batch_id")).isInstanceOf(UUID.class);
            else assertThat(row.get("batch_id")).isEqualTo(i==0?UUID.fromString(w.id(job)):null);
        }
        for (var currency : com.bld.erp.shared.application.DocumentFxCalculator.Currency.values()) {
            mvc.perform(get(api+"/audit").param("currencyCode",currency.name()).session(user).header(HEADER,account))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(currency.name().equals("CNY")?3:0));
        }
        // Logging into U2PRICE invalidated the original FIRST session. Check isolation with a live login.
        var first = loginAccount("FIRST");
        mvc.perform(get(api+"/audit?mappingId="+mapping).session(first).header(HEADER,id)).andExpect(status().isNotFound());
    }

    @Test void workbookTax() throws Exception { workbook("WBTAX").tax(); }
    @Test void workbookNumeric() throws Exception { workbook("WBNUMERIC").numeric(); }
    @Test void workbookGroups() throws Exception { workbook("WBGROUPS").groups(); }
    @Test void workbookChanges() throws Exception { workbook("WBCHANGES").changes(); }
    @Test void workbookDrift() throws Exception { workbook("WBDRIFT").drift(); }
    @Test void workbookConcurrency() throws Exception { workbook("WBCONCURRENCY").concurrency(); }
    @Test void workbookPermissions() throws Exception { workbook("WBPERMISSIONS").permissions(); }
}
