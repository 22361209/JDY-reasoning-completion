package com.bld.erp;

import com.bld.erp.sales.catalogcore.CatalogExcelExporter;

import com.bld.erp.system.tenant.TenantContext;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class Item401And405HttpTest extends HttpSecurityFixture {
    private static final ObjectMapper JSON = new ObjectMapper();

    private JdbcTemplate tenantDb(Map<String, Object> account) {
        return new JdbcTemplate(new DriverManagerDataSource(
            NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),
            System.getenv("BLD_MAINTENANCE_DB_PASSWORD")
        ));
    }

    @Test
    void salesFiveDocumentsDeleteEnforcesVersionLockNotFoundAndOperationLog() throws Exception {
        var account = NativeFixture.create(lifecycle, platform, owner, "S405DEL");
        var accountId = account.get("id").toString();
        var userSession = loginAccount("S405DEL");
        var raw = tenantDb(account);

        raw.execute("""
            INSERT INTO sales_quote(bill_no, customer_id, bill_date, valid_until, status, version)
            SELECT 'SQ405', id, current_date, current_date + 7, 'DRAFT', 2 FROM md_customer LIMIT 1;
            INSERT INTO sales_order(bill_no, customer_id, bill_date, status, version)
            SELECT 'SO405', id, current_date, 'DRAFT', 3 FROM md_customer LIMIT 1;
            INSERT INTO delivery_notice(bill_no, customer_id, bill_date, status, version)
            SELECT 'DN405', id, current_date, 'DRAFT', 4 FROM md_customer LIMIT 1;
            INSERT INTO sales_out(bill_no, customer_id, bill_date, status, version)
            SELECT 'SD405', id, current_date, 'DRAFT', 5 FROM md_customer LIMIT 1;
            INSERT INTO sales_return(bill_no, customer_id, bill_date, status, version, currency, exchange_rate, fx_status)
            SELECT 'SR405', id, current_date, 'DRAFT', 6, 'CNY', 1, 'KNOWN' FROM md_customer LIMIT 1;
            """);

        for (var action : List.of("audit","reverse")) {
            var path = "/api/sales-orders/SO405/" + action;
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path)
                .session(userSession).header(HEADER, accountId)).andExpect(status().isBadRequest());
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path)
                .param("expectedVersion","2").session(userSession).header(HEADER, accountId)).andExpect(status().isConflict());
        }
        var docs = List.of(
            Map.entry("/api/sales-quotes/", Map.entry("SQ405", 2)),
            Map.entry("/api/sales-orders/", Map.entry("SO405", 3)),
            Map.entry("/api/delivery-notices/", Map.entry("DN405", 4)),
            Map.entry("/api/sales-outs/", Map.entry("SD405", 5)),
            Map.entry("/api/sales-returns/", Map.entry("SR405", 6))
        );

        // Missing expectedVersion -> 400; missing bill -> 404; stale version -> 409
        for (var entry : docs) {
            var base = entry.getKey();
            var billNo = entry.getValue().getKey();
            var ver = entry.getValue().getValue();
            mvc.perform(delete(base + billNo).session(userSession).header(HEADER, accountId))
                .andExpect(status().isBadRequest());
            mvc.perform(delete(base + "NO_SUCH_BILL").param("expectedVersion", "0")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isNotFound());
            mvc.perform(delete(base + billNo).contentType("application/json")
                    .content("{\"expectedVersion\":" + (ver - 1) + "}")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isConflict());
        }

        // Quote & DeliveryNotice edit lock held by another active user -> 423 LOCKED
        var otherUser = platform.queryForMap("""
            INSERT INTO sys_user(username, display_name, password_hash)
            SELECT ?, '锁持有人', password_hash FROM sys_user WHERE username = ?
            RETURNING id, session_generation
            """, "lock405_" + UUID.randomUUID().toString().substring(0, 8), owner);
        var scopeToken = UUID.randomUUID();
        try {
            platform.update(
                "INSERT INTO sys_session_account_scope(session_token, user_id, account_set_id, scope_token) VALUES (?, ?, ?::uuid, ?)",
                scopeToken, otherUser.get("id"), accountId, UUID.randomUUID()
            );
            raw.update("""
                INSERT INTO doc_edit_lock(document_type, bill_no, holder_user_id, holder_username, holder_display_name, expires_at, holder_generation)
                VALUES ('salesQuote', 'SQ405', ?, 'other', '锁持有人', now() + interval '1 hour', ?),
                       ('deliveryNotice', 'DN405', ?, 'other', '锁持有人', now() + interval '1 hour', ?)
                """, otherUser.get("id"), otherUser.get("session_generation"),
                otherUser.get("id"), otherUser.get("session_generation"));
            mvc.perform(delete("/api/sales-quotes/SQ405").param("expectedVersion", "2")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isLocked());
            mvc.perform(delete("/api/delivery-notices/DN405").param("expectedVersion", "4")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isLocked());
        } finally {
            raw.update("DELETE FROM doc_edit_lock WHERE holder_user_id = ?", otherUser.get("id"));
            platform.update("DELETE FROM sys_session_account_scope WHERE session_token = ?", scopeToken);
            platform.update("DELETE FROM sys_user WHERE id = ?", otherUser.get("id"));
        }

        // Valid draft delete with exact expectedVersion -> 200 and sys_operation_log DELETE recorded
        for (var entry : docs) {
            var base = entry.getKey();
            var billNo = entry.getValue().getKey();
            var ver = entry.getValue().getValue();
            mvc.perform(delete(base + billNo).contentType("application/json")
                    .content("{\"expectedVersion\":" + ver + "}")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isOk());
            assertThat(raw.queryForObject(
                "SELECT count(*) FROM sys_operation_log WHERE target_no = ? AND action_code = 'DELETE' AND success = TRUE",
                Integer.class, billNo)).isEqualTo(1);
        }
    }

    @Test
    void stockAlertSettingUnitRoleDeptAndCost23505Contracts() throws Exception {
        var account = NativeFixture.create(lifecycle, platform, owner, "S405MISC");
        var accountId = account.get("id").toString();
        var userSession = loginAccount("S405MISC");
        var raw = tenantDb(account);

        // 1. StockAlertSetting list returns version; delete checks 400/409/404/200 and logs DELETE
        var productCode = raw.queryForObject("SELECT code FROM md_product WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1", String.class);
        var warehouseCode = raw.queryForObject("SELECT code FROM md_warehouse WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1", String.class);
        raw.update("DELETE FROM inv_safety_stock_setting");
        var created = JSON.readTree(mvc.perform(put("/api/inventory/stock-alert-settings")
                .session(userSession).header(HEADER, accountId)
                .contentType("application/json")
                .content(JSON.writeValueAsString(Map.of(
                    "productCode", productCode, "warehouseCode", warehouseCode,
                    "safetyQty", new BigDecimal("5"), "maxQty", new BigDecimal("20")
                ))))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
        var settingId = created.get("id").asText();
        var listed = JSON.readTree(mvc.perform(get("/api/inventory/stock-alert-settings")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
        assertThat(listed.get(0).has("version")).isTrue();
        var version = listed.get(0).get("version").asLong();

        mvc.perform(delete("/api/inventory/stock-alert-settings/" + settingId)
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isBadRequest());
        mvc.perform(delete("/api/inventory/stock-alert-settings/" + settingId)
                .param("expectedVersion", String.valueOf(version + 1))
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isConflict());
        mvc.perform(delete("/api/inventory/stock-alert-settings/" + UUID.randomUUID())
                .param("expectedVersion", "0")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isNotFound());
        mvc.perform(delete("/api/inventory/stock-alert-settings/" + settingId)
                .param("expectedVersion", String.valueOf(version))
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isOk());
        assertThat(raw.queryForObject(
            "SELECT count(*) FROM sys_operation_log WHERE target_type = 'inv_safety_stock_setting' AND action_code = 'DELETE' AND success = TRUE",
            Integer.class)).isEqualTo(1);

        // 2. Unit DELETE enforces expectedVersion (400/409/200)
        raw.update("INSERT INTO md_unit(code, name, decimal_places, enabled, audit_status, version) VALUES ('U405', 'U405', 0, true, 'DRAFT', 2)");
        var unitId=raw.queryForObject("SELECT id::text FROM md_unit WHERE code='U405'",String.class);
        for (var suppliedVersion:List.of("", "1")) {
            var req=org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/master-data/unit/U405/status")
                .session(userSession).header(HEADER, accountId).contentType("application/json").content("{\"status\":\"禁用\"}");
            if (!suppliedVersion.isEmpty()) req.param("expectedVersion",suppliedVersion);
            mvc.perform(req).andExpect(status().is(suppliedVersion.isEmpty() ? 400 : 409));
        }
        mvc.perform(delete("/api/master-data/unit/U405").session(userSession).header(HEADER, accountId))
            .andExpect(status().isBadRequest());
        mvc.perform(delete("/api/master-data/unit/U405").param("expectedId",unitId).param("expectedVersion", "1")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isConflict());
        mvc.perform(delete("/api/master-data/unit/U405").param("expectedId",unitId).param("expectedVersion", "2")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isOk());

        assertThat(raw.queryForObject("SELECT count(*) FROM md_unit WHERE code='U405'",Integer.class)).isZero();
        assertThat(raw.queryForObject("SELECT count(*) FROM sys_operation_log WHERE target_type='md_unit' AND action_code='DELETE' AND success",Integer.class)).isOne();
        // Another session recreates the same code with the same version.
        var replacement=raw.queryForObject("""
            INSERT INTO md_unit(code,name,decimal_places,enabled,audit_status,version)
            VALUES ('U405','U405',0,true,'DRAFT',2) RETURNING id
            """,UUID.class);
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/master-data/unit/U405")
            .session(userSession).header(HEADER,accountId).contentType("application/json")
            .content(JSON.writeValueAsString(Map.of("version",2,"expectedId",unitId,"changes",Map.of("remark","旧页")))))
            .andExpect(status().isConflict());
        mvc.perform(delete("/api/master-data/unit/U405").param("expectedId",unitId).param("expectedVersion","2")
            .session(userSession).header(HEADER,accountId)).andExpect(status().isConflict());
        assertThat(raw.queryForObject("SELECT version=2 AND COALESCE(remark,'')='' FROM md_unit WHERE id=?",Boolean.class,replacement)).isTrue();
        mvc.perform(delete("/api/master-data/unit/PCS").param("expectedId",raw.queryForObject("SELECT id::text FROM md_unit WHERE code='PCS'",String.class)).param("expectedVersion","0")
            .session(userSession).header(HEADER,accountId)).andExpect(status().isConflict());
        raw.update("UPDATE md_unit SET audit_status='DRAFT' WHERE code IN ('只','PCS')");
        raw.update("UPDATE md_product_category SET default_unit_code='PCS' WHERE code='001'");
        // Snapshot-only reference: changing the material later must not orphan the original sales unit.
        raw.update("INSERT INTO sales_order(bill_no,customer_id,status,bill_date) SELECT 'U622',id,'DRAFT',current_date FROM md_customer LIMIT 1");
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,product_code_snapshot,product_name_snapshot,qty,unit_price,amount)
            SELECT o.id,1,p.id,p.code,p.name,1,1,1 FROM sales_order o,md_product p WHERE o.bill_no='U622' AND p.code='PJ-014'
            """);
        raw.update("UPDATE md_product SET unit='只',unit_id=(SELECT id FROM md_unit WHERE code='只') WHERE code='PJ-014'");
        raw.update("UPDATE md_unit SET audit_status='DRAFT' WHERE code='件'");
        assertThat(raw.queryForObject("SELECT product_unit_snapshot FROM sales_order_line WHERE order_id=(SELECT id FROM sales_order WHERE bill_no='U622')",String.class)).isEqualTo("件");
        for (var unit:List.of("只","PCS","件")) {
            mvc.perform(delete("/api/master-data/unit/{code}",unit).param("expectedVersion","0")
                .param("expectedId",raw.queryForObject("SELECT id::text FROM md_unit WHERE code=?",String.class,unit))
                .session(userSession).header(HEADER,accountId)).andExpect(status().isConflict());
            for (var change:List.of("禁用","启用")) {
                mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/master-data/unit/{code}/status",unit)
                    .param("expectedVersion",change.equals("禁用")?"0":"1").session(userSession).header(HEADER,accountId)
                    .contentType("application/json").content("{\"status\":\""+change+"\"}")).andExpect(status().isOk());
            }
        }

        var customerId=raw.queryForObject("UPDATE md_customer SET audit_status='DRAFT' WHERE code='KH-001' RETURNING id",UUID.class);
        raw.update("INSERT INTO sales_export_consignee VALUES (gen_random_uuid(),?,'BRANCH','{}',1)",customerId);
        mvc.perform(delete("/api/master-data/customer/KH-001").param("expectedVersion","0").param("expectedId",customerId.toString())
            .session(userSession).header(HEADER,accountId)).andExpect(status().isConflict())
            .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.containsString("外贸单证抬头")));

        var photoCustomer=raw.queryForObject("UPDATE md_customer SET audit_status='DRAFT' WHERE code='KH-002' RETURNING id",UUID.class);
        raw.update("""
            INSERT INTO shipment_photo_task(id,bill_no,customer_id,is_new_customer,specification)
            VALUES (gen_random_uuid(),'PHOTO622',?,true,'{}')
            """,photoCustomer);
        mvc.perform(delete("/api/master-data/customer/KH-002").param("expectedVersion","0").param("expectedId",photoCustomer.toString())
            .session(userSession).header(HEADER,accountId)).andExpect(status().isConflict())
            .andExpect(jsonPath("$.message").value("该客户已被出货货照任务引用，无法删除，请改用停用"));

        // 3. Role & Department missing targets return 404 after authorization
        mvc.perform(delete("/api/system/roles/NO_SUCH_ROLE_405").param("expectedVersion", "0")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isNotFound());
        mvc.perform(delete("/api/system/departments/" + UUID.randomUUID()).param("expectedVersion", "0")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isNotFound());

        // 4. CostController duplicate grade code -> sanitized Chinese 409 (not 400 or 500)
        var grade1 = UUID.randomUUID();
        var grade2 = UUID.randomUUID();
        var gradePayload = JSON.writeValueAsString(Map.of("code", "G405DUP", "name", "测试材质", "density", "7.85", "expectedVersion", -1));
        mvc.perform(put("/api/master-data/tube-sheet-costing/grades/" + grade1)
                .session(userSession).header(HEADER, accountId)
                .contentType("application/json").content(gradePayload))
            .andExpect(status().isOk());
        var dupResp = mvc.perform(put("/api/master-data/tube-sheet-costing/grades/" + grade2)
                .session(userSession).header(HEADER, accountId)
                .contentType("application/json").content(gradePayload))
            .andExpect(status().isConflict())
            .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(dupResp).contains("材质牌号编码已存在").doesNotContain("SQL", "md_cost_grade");
    }

    @Test
    void salesReturnListNoTrailingDotAndEmptyListChineseCsvHeaders() throws Exception {
        var account = NativeFixture.create(lifecycle, platform, owner, "S401CSV");
        var accountId = account.get("id").toString();
        var userSession = loginAccount("S401CSV");
        var raw = tenantDb(account);

        // Empty list exports still output full Chinese headers with UTF-8 BOM
        for (var key : List.of("sales-return-form-list", "purchase-order-form-list", "production-plan-list", "outsourcing-work-order-list")) {
            var emptyCsv = mvc.perform(get("/api/lists/" + key + "/export.csv")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
            assertThat(emptyCsv).startsWith("\ufeff");
            var headerLine = emptyCsv.lines().findFirst().orElse("");
            assertThat(headerLine).contains("单").doesNotContain("version", "documentId", "billNo", "statusCode");
        }

        // Insert a sales return with integer qty=2 and tax_rate=13 -> verify no trailing dot in JSON & CSV
        raw.execute("""
            INSERT INTO sales_out(bill_no, customer_id, bill_date, status, currency, exchange_rate, fx_status)
            SELECT 'SD401', id, current_date, 'AUDITED', 'CNY', 1, 'KNOWN' FROM md_customer LIMIT 1;
            INSERT INTO sales_out_line(bill_id, line_no, product_id, warehouse_id, qty, unit_price, amount, tax_rate, price_tax_total)
            SELECT h.id, 1, p.id, w.id, 5, 10, 50, 13, 56.5 FROM sales_out h, md_product p, md_warehouse w WHERE h.bill_no = 'SD401' LIMIT 1;
            INSERT INTO sales_return(bill_no, customer_id, bill_date, status, currency, exchange_rate, fx_status, total_amount)
            SELECT 'SR401', customer_id, current_date, 'DRAFT', 'CNY', 1, 'KNOWN', 22.6 FROM sales_out WHERE bill_no = 'SD401';
            INSERT INTO sales_return_line(bill_id, line_no, source_out_line_id, source_out_no, source_line_no,
                product_id, product_code_snapshot, product_name_snapshot, warehouse_id, qty, unit_price, amount, tax_rate, tax_amount, price_tax_total)
            SELECT r.id, 1, d.id, 'SD401', 1, d.product_id, 'CP-001', '测试料', d.warehouse_id, 2, 10, 20, 13, 2.6, 22.6
            FROM sales_return r, sales_out_line d JOIN sales_out h ON h.id = d.bill_id WHERE h.bill_no = 'SD401' AND r.bill_no = 'SR401';
            """);

        mvc.perform(get("/api/lists/sales-return-form-list").session(userSession).header(HEADER, accountId))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].qty").value("2"));
        var detailJson = mvc.perform(get("/api/lists/sales-return-form-list").param("view", "detail")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.rows[0].qty").value("2"))
            .andExpect(jsonPath("$.rows[0].taxRate").value("13"))
            .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(detailJson).contains("\"customerPoNo\":null").doesNotContain("\"2.\"", "\"13.\"");

        var csv = mvc.perform(get("/api/lists/sales-return-form-list/export.csv").param("view", "detail")
                .session(userSession).header(HEADER, accountId))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(csv).startsWith("\ufeff单据编号,客户订单号,币种,客户编码,客户名称");
        assertThat(csv).doesNotContain(",2.,", ",13.,", "version", "documentId", "statusCode");

        // Report export without permission and without params returns 403 (not 400)
        var grantSql = "UPDATE sys_permission SET enabled = ? WHERE role_id = (SELECT id FROM sys_role WHERE code = 'ADMIN') AND permission_code = 'sales.order.read'";
        try {
            platform.update(grantSql, false);
            mvc.perform(get("/api/reports/sales-detail/export.csv")
                    .session(userSession).header(HEADER, accountId))
                .andExpect(status().isForbidden());
        } finally {
            platform.update(grantSql, true);
        }
    }

    @Test
    void productionNettingIsolatesOtherPlanAndOtherWarehouseSupplyAnomalies() throws Exception {
        var account = NativeFixture.create(lifecycle, platform, owner, "S405NET");
        var accountId = account.get("id").toString();
        var userSession = loginAccount("S405NET");
        var raw = tenantDb(account);

        raw.execute("""
            INSERT INTO md_warehouse(code, name, warehouse_type, enabled, audit_status)
            VALUES ('CK-B405', '乙仓', '原料仓', true, 'AUDITED')
            ON CONFLICT (code) DO NOTHING;
            INSERT INTO md_production_department(code, name, enabled, audit_status)
            VALUES ('HJ', '焊接车间', true, 'AUDITED'), ('CY', '冲压车间', true, 'AUDITED')
            ON CONFLICT (code) DO NOTHING;
            UPDATE md_product SET is_produce = true, is_purchase = false, is_inventory = true,
                audit_status = 'AUDITED', enabled = true,
                default_warehouse_id = (SELECT id FROM md_warehouse WHERE code = 'CK-001'),
                default_warehouse_code = 'CK-001'
            WHERE code = 'CP-001';
            UPDATE md_product SET is_produce = false, is_purchase = true, is_inventory = true,
                audit_status = 'AUDITED', enabled = true,
                default_warehouse_id = (SELECT id FROM md_warehouse WHERE code = 'CK-001'),
                default_warehouse_code = 'CK-001'
            WHERE code = 'PJ-014';
            UPDATE prod_bom SET is_current = false WHERE product_id = (SELECT id FROM md_product WHERE code = 'CP-001');
            INSERT INTO prod_bom(code, product_id, version_no, is_current, enabled, audit_status)
            SELECT 'BOM405', id, 99, true, true, 'AUDITED' FROM md_product WHERE code = 'CP-001';
            INSERT INTO prod_bom_line(bom_id, line_no, material_id, qty, material_qty, product_qty, unit_qty, issue_warehouse_id, issue_strategy)
            SELECT b.id, 1, p.id, 1, 1, 1, 1, w.id, 'ISSUE'
            FROM prod_bom b, md_product p, md_warehouse w
            WHERE b.code = 'BOM405' AND p.code = 'PJ-014' AND w.code = 'CK-001';
            """);

        // Plan A at CK-001 needs 10 of PJ-014; CK-001 has 0 stock (netGap=10)
        var planAId = raw.queryForObject("""
            INSERT INTO production_plan(bill_no, bom_id, product_id, warehouse_id, planned_qty, source_type, status, department_code, plan_delivery_date)
            SELECT 'PLAN-A405', b.id, p.id, w.id, 10, 'SELF', 'AUDITED', 'HJ', current_date + 7
            FROM prod_bom b, md_product p, md_warehouse w
            WHERE b.code = 'BOM405' AND p.code = 'CP-001' AND w.code = 'CK-001'
            RETURNING id
            """, UUID.class);
        raw.update("""
            INSERT INTO production_plan_line(plan_id, line_no, product_id, product_code_snapshot, product_name_snapshot,
                bom_id, bom_code_snapshot, bom_version_no, warehouse_id, department_code, planned_qty, plan_delivery_date, product_unit_snapshot)
            SELECT ?, 1, p.id, p.code, p.name, b.id, b.code, b.version_no, w.id, 'HJ', 10, current_date + 7, p.unit
            FROM md_product p, prod_bom b, md_warehouse w
            WHERE p.code = 'CP-001' AND b.code = 'BOM405' AND w.code = 'CK-001'
            """, planAId);

        // Plan B has missing plan_delivery_date + broken non-stamping WIP for PJ-014
        var planBId = raw.queryForObject("""
            INSERT INTO production_plan(bill_no, bom_id, product_id, warehouse_id, planned_qty, source_type, status, department_code)
            SELECT 'PLAN-B405', b.id, p.id, w.id, 5, 'SELF', 'AUDITED', 'HJ'
            FROM prod_bom b, md_product p, md_warehouse w
            WHERE b.code = 'BOM405' AND p.code = 'CP-001' AND w.code = 'CK-001'
            RETURNING id
            """, UUID.class);
        raw.update("""
            INSERT INTO production_plan_line(plan_id, line_no, product_id, product_code_snapshot, product_name_snapshot,
                bom_id, bom_code_snapshot, bom_version_no, warehouse_id, department_code, planned_qty, plan_delivery_date, product_unit_snapshot)
            SELECT ?, 1, p.id, p.code, p.name, b.id, b.code, b.version_no, w.id, 'HJ', 5, NULL, p.unit
            FROM md_product p, prod_bom b, md_warehouse w
            WHERE p.code = 'CP-001' AND b.code = 'BOM405' AND w.code = 'CK-001'
            """, planBId);
        raw.update("""
            INSERT INTO production_task(bill_no, plan_id, bom_id, product_id, warehouse_id, qty, status, product_unit_snapshot, due_date, department_code)
            SELECT 'WIP-B405', ?, b.id, p.id, w.id, 10, 'AUDITED', p.unit, current_date + 2, 'HJ'
            FROM prod_bom b, md_product p, md_warehouse w
            WHERE b.code = 'BOM405' AND p.code = 'PJ-014' AND w.code = 'CK-001'
            """, planBId);

        // Warehouse B (CK-B405) has a PO warning (base_amount = null) for PJ-014
        raw.execute("""
            INSERT INTO purchase_order(bill_no, supplier_id, bill_date, status, currency, exchange_rate, fx_status)
            SELECT 'PO-B405', id, current_date, 'AUDITED', 'CNY', 1, 'KNOWN' FROM md_supplier LIMIT 1;
            INSERT INTO purchase_order_line(order_id, line_no, product_id, warehouse_id, qty, unit_price, amount,
                price_tax_total, product_unit_snapshot, plan_delivery_date, currency_code, exchange_rate, fx_status, base_amount)
            SELECT po.id, 1, p.id, w.id, 20, 5, 100, 100, p.unit, current_date + 3, 'CNY', 1, 'KNOWN', NULL
            FROM purchase_order po, md_product p, md_warehouse w
            WHERE po.bill_no = 'PO-B405' AND p.code = 'PJ-014' AND w.code = 'CK-B405';
            """);

        // Preview Plan A -> blockers MUST be empty (Plan B missing due date, Plan B non-stamping WIP, and Warehouse B PO warning must NOT block Plan A!)
        var previewA = JSON.readTree(mvc.perform(post("/api/production/plans/netting-preview")
                .session(userSession).header(HEADER, accountId)
                .contentType("application/json")
                .content(JSON.writeValueAsString(Map.of("targetPlanId", planAId.toString()))))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
        assertThat(previewA.path("blockers").size()).as("Plan A blockers: %s", previewA.path("blockers")).isZero();

        // Now move the PO warning to Plan A's own warehouse (CK-001) while Plan A has netGap > 0 -> MUST block Plan A!
        raw.update("UPDATE purchase_order_line SET warehouse_id = (SELECT id FROM md_warehouse WHERE code = 'CK-001') WHERE order_id = (SELECT id FROM purchase_order WHERE bill_no = 'PO-B405')");
        var blockedA = JSON.readTree(mvc.perform(post("/api/production/plans/netting-preview")
                .session(userSession).header(HEADER, accountId)
                .contentType("application/json")
                .content(JSON.writeValueAsString(Map.of("targetPlanId", planAId.toString()))))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
        assertThat(blockedA.path("blockers").toString()).contains("采购订单有预警");

        // Now add sufficient stock at CK-001 (qty_available = 100) so Plan A has netGap == 0 -> PO warning must NOT block Plan A!
        raw.execute("""
            INSERT INTO inv_stock_balance(product_id, warehouse_id, qty_on_hand, qty_available, qty_reserved)
            SELECT p.id, w.id, 100, 100, 0 FROM md_product p, md_warehouse w
            WHERE p.code = 'PJ-014' AND w.code = 'CK-001'
            ON CONFLICT (product_id, warehouse_id) DO UPDATE SET qty_on_hand = 100, qty_available = 100, qty_reserved = 0;
            """);
        var coveredA = JSON.readTree(mvc.perform(post("/api/production/plans/netting-preview")
                .session(userSession).header(HEADER, accountId)
                .contentType("application/json")
                .content(JSON.writeValueAsString(Map.of("targetPlanId", planAId.toString()))))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray());
        assertThat(coveredA.path("blockers").size()).as("Covered Plan A blockers: %s", coveredA.path("blockers")).isZero();
    }

    @Test
    void documentDatePrintAndOrderFiles() throws Exception {
        var account = NativeFixture.create(lifecycle,platform,owner,"ORDER436");
        id=account.get("id").toString();
        session=loginAccount("ORDER436");
        var db=tenantDb(account);
        db.execute("""
            INSERT INTO md_customer(code,name,audit_status) VALUES('C436','客户甲','AUDITED');
            UPDATE md_product SET enabled=true,is_sale=true,audit_status='AUDITED' WHERE code='CP-001';
            UPDATE md_warehouse SET enabled=true,audit_status='AUDITED';
            """);
        var yesterday=com.bld.erp.shared.application.AccountTimeZone.today().minusDays(1);
        var draft=JSON.createObjectNode().put("customerCode","C436").put("billDate",yesterday.toString())
            .put("currency","CNY").put("exchangeRate",1);
        var line=draft.putArray("lines").addObject().put("customerPoNo","PO-R2").put("productCode","CP-001").put("warehouseCode","CK-001")
            .put("qty",1).put("unitPrice",12).put("taxRate",13);
        String save="/api/sales-orders/draft";
        String toggle="UPDATE sys_permission SET enabled=? WHERE role_id=(SELECT id FROM sys_role WHERE code='ADMIN') AND permission_code=?";
        String date="document.date.backdate";
        assertThat(platform.queryForList("""
            SELECT r.code FROM sys_role r JOIN sys_permission p ON p.role_id=r.id
            WHERE p.permission_code=? AND p.enabled
            """,String.class,date)).containsExactly("ADMIN");
        var no=purchasePost(save,draft.toString(),201).path("billNo").asText();
        try {
            platform.update(toggle,false,date);
            assertThat(purchasePost(save,draft.toString(),403).path("message").asText())
                .contains("无权选择本日之前的单据日期");
            draft.put("billNo",no).put("expectedVersion",0).put("remark","修改备注");
            line.remove("customerPoNo");
            purchasePost(save,draft.toString(),400);
            line.put("customerPoNo","");
            draft.put("customerPoNo","旧表头");
            assertThat(purchasePost(save,draft.toString(),400).path("message").asText()).contains("行级客户订单号");
            draft.remove("customerPoNo");
            var savedPo="SELECT l.customer_po_no FROM sales_order_line l JOIN sales_order s ON s.id=l.order_id WHERE s.bill_no=?";
            assertThat(db.queryForObject(savedPo,String.class,no)).isEqualTo("PO-R2");
            purchasePost(save,draft.toString(),201);
            assertThat(db.queryForObject(savedPo,String.class,no)).isNull();
            line.putNull("customerPoNo");
            draft.put("expectedVersion",1).put("billDate",yesterday.minusDays(1).toString());
            purchasePost(save,draft.toString(),403);
        } finally { platform.update(toggle,true,date); }
        purchasePost(save,draft.toString(),201);
        String detail="/api/sales-orders/"+no;
        String print="/api/documents/sales-order/"+no+"/";
        var order=db.queryForObject("SELECT id FROM sales_order WHERE bill_no=?",UUID.class,no);
        String token=JSON.writeValueAsString(Map.of("requestId",UUID.randomUUID(),"documentId",order));
        purchasePost(print+"print-record",token.replace(order.toString(),UUID.randomUUID().toString()),409);
        mvc.perform(get(print+"print-data").session(session).header(HEADER,id)).andExpect(jsonPath("$.documentId").value(order.toString()));
        for (var view:List.of("print-data","print.html"))
            mvc.perform(get(print+view).session(session).header(HEADER,id)).andExpect(status().isOk());
        mvc.perform(get(detail).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andExpect(jsonPath("$.order.id").value(order.toString()))
            .andExpect(jsonPath("$.order.printCount").value(0))
            .andExpect(jsonPath("$.order.createdByName").value(platform.queryForObject(
                "SELECT display_name FROM sys_user WHERE username=?",String.class,owner)));
        for(int i=0;i<2;i++) assertThat(purchasePost(print+"print-record",token,200).path("printCount").asInt()).isOne();
        // Hold the digest fixed and vary just the document UUID, then just the type.
        var other=db.queryForObject("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date)
            SELECT 'SO-R4',customer_id,bill_date FROM sales_order WHERE id=? RETURNING id
            """,UUID.class,order);
        purchasePost("/api/documents/sales-order/SO-R4/print-record",token.replace(order.toString(),other.toString()),409);
        assertThat(db.update("""
            INSERT INTO purchase_order(id,bill_no,supplier_id,bill_date)
            SELECT ?,'PO-R4',id,current_date FROM md_supplier LIMIT 1
            """,order)).isOne();
        purchasePost("/api/documents/purchase-order/PO-R4/print-record",token,409);
        assertThat(db.queryForObject("SELECT count(*) FROM document_print_event",Integer.class)).isOne();
        var pdfRequest=UUID.randomUUID();
        var download=print+"print.pdf?requestId="+pdfRequest;
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head(print+"print.pdf")
            .session(session).header(HEADER,id)).andExpect(status().isOk());
        mvc.perform(get(detail).session(session).header(HEADER,id)).andExpect(jsonPath("$.order.printCount").value(1));
        mvc.perform(get(download).session(session)).andExpect(status().isConflict())
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().string("X-Account-Conflict","true"));
        db.update("UPDATE sales_order SET status='VOID' WHERE bill_no=?",no);
        purchasePost(print+"print-record",token,409);
        db.update("UPDATE sales_order SET status='DRAFT' WHERE bill_no=?",no);
        mvc.perform(get(download).session(session).header(HEADER,id)).andExpect(status().isOk());
        var pdf=mvc.perform(get(download).session(session).header(HEADER,id)).andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray();
        mvc.perform(get(download+"&displayMode=BOTH").session(session).header(HEADER,id)).andExpect(status().isOk());
        mvc.perform(get(download+"&displayMode=OWN").session(session).header(HEADER,id)).andExpect(status().isConflict());
        purchasePost(print+"print-record",JSON.writeValueAsString(Map.of("requestId",pdfRequest,"documentId",order,
            "displayMode","BOTH","templateCode","STANDARD")),409);
        purchasePost(print+"print-record",token.replace("}",",\"templateCode\":\"OTHER\"}"),409);
        mvc.perform(get(detail).session(session).header(HEADER,id)).andExpect(jsonPath("$.order.printCount").value(2));
        String files="/api/sales/orders/"+no+"/attachments";
        try {
            platform.update(toggle,false,"sales.order.read");
            mvc.perform(get(files).session(session).header(HEADER,id)).andExpect(status().isForbidden());
            mvc.perform(post(print+"print-record").session(session).header(HEADER,id)
                .contentType("application/json").content(token)).andExpect(status().isForbidden());
        } finally { platform.update(toggle,true,"sales.order.read"); }
        try {
            platform.update(toggle,false,"sales.order.create");
            upload(files,"forbidden.pdf",pdf,403);
            mvc.perform(get(files).session(session).header(HEADER,id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        } finally { platform.update(toggle,true,"sales.order.create"); }
        attachmentOrder=order;
        var holder=platform.queryForMap("""
            INSERT INTO sys_user(username,display_name,password_hash) VALUES (?,'附件编辑人','{disabled}') RETURNING id,session_generation
            ""","holder_"+UUID.randomUUID());
        var scope=UUID.randomUUID();
        try {
            platform.update("INSERT INTO sys_session_account_scope(session_token,user_id,account_set_id,scope_token) VALUES (?,?,?::uuid,?)",
                scope,holder.get("id"),id,UUID.randomUUID());
            db.update("""
                INSERT INTO doc_edit_lock(document_type,bill_no,holder_user_id,holder_username,holder_display_name,expires_at,holder_generation)
                VALUES ('salesOrder',?,?,'other','附件编辑人',now()+interval '1 hour',?)
                """,no,holder.get("id"),holder.get("session_generation"));
            upload(files,"locked.pdf",pdf,423);
            platform.update("UPDATE sys_user SET session_generation=session_generation+1 WHERE id=?",holder.get("id"));
            mvc.perform(delete(files+"/"+UUID.randomUUID()).param("orderId",order.toString()).param("expectedVersion","2")
                .session(session).header(HEADER,id)).andExpect(status().isNotFound());
            // Model an acquisition newer than the generation snapshot without a timing-dependent sleep.
            db.update("UPDATE doc_edit_lock SET acquired_at=clock_timestamp()+interval '1 minute' WHERE holder_user_id=?",holder.get("id"));
            upload(files,"new-lock.pdf",pdf,423);
        } finally {
            db.update("DELETE FROM doc_edit_lock WHERE holder_user_id=?",holder.get("id"));
            platform.update("DELETE FROM sys_session_account_scope WHERE session_token=?",scope);
            platform.update("DELETE FROM sys_user WHERE id=?",holder.get("id"));
        }
        upload(files,"wrong.pdf",pdf,409,UUID.randomUUID(),2,UUID.randomUUID());
        upload(files,"wrong.pdf",pdf,409,order,1,UUID.randomUUID());
        upload(files,"fake.pdf","<html>".getBytes(StandardCharsets.UTF_8),400);
        upload(files,"fake.pdf","%PDF-1.7\n<html>".getBytes(StandardCharsets.UTF_8),400);
        upload(files,"fake.xlsx",new byte[]{80,75,3,4,1},400);
        upload(files,"bad.pdf",new byte[10485761],413);
        var key=UUID.randomUUID();
        var pdfId=JSON.readTree(upload(files,"订单.pdf",pdf,200,order,2,key)).get(0).path("id").asText();
        var retry=JSON.readTree(upload(files,"订单.pdf",pdf,200,order,2,key));
        assertThat(retry.size()).isOne();
        assertThat(retry.get(0).path("id").asText()).isEqualTo(pdfId);
        upload(files,"changed.pdf",pdf,409,order,2,key);
        byte[] changed=java.util.Arrays.copyOf(pdf,pdf.length+1);
        changed[pdf.length]='\n';
        upload(files,"订单.pdf",changed,409,order,2,key);
        var dir=java.nio.file.Path.of(System.getenv("BLD_PRIVATE_ROOT"),id,"sales-order-attachments");
        assertThat(dir.resolve(pdfId+".pdf")).hasBinaryContent(pdf);
        try(var disk=java.nio.file.Files.list(dir)) { assertThat(disk.count()).isOne(); }
        db.execute("ALTER TABLE sales_order_attachment ADD CONSTRAINT fail_upload CHECK(file_name<>'rollback.pdf')");
        try {
            upload(files,"rollback.pdf",pdf,500);
        } finally { db.execute("ALTER TABLE sales_order_attachment DROP CONSTRAINT fail_upload"); }
        try(var disk=java.nio.file.Files.list(dir)) { assertThat(disk.count()).isOne(); }
        var data=new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(2,2,1),"jpeg",data);
        var photo=data.toByteArray();
        upload(files,"photo.jpg",photo,200);
        data.reset();
        try (var sheet=new org.apache.poi.xssf.usermodel.XSSFWorkbook()) {
            sheet.createSheet().createRow(0).createCell(0).setCellValue("订单");
            sheet.write(data);
        }
        byte[] workbook=null;
        for(String bad:List.of("excel","ratio","largeMain","xl/activeX/a.xml","xl/unknown.bin","xl/macrosheets/a.xml",
                "xl/printerSettings/other.bin","xl/printerSettings/sub/file.bin","xl/drawings/other.vml","../a.xml","xl/../a.xml","/xl/a.xml","xl/vbaProject.bin","xl/a.js","missing","overflow","manifest")) {
            var out=new java.io.ByteArrayOutputStream();
            try(var zip=new java.util.zip.ZipOutputStream(out);
                    var input=new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(data.toByteArray()))) {
                for(var entry=input.getNextEntry();entry!=null;entry=input.getNextEntry()) {
                    if(bad.equals("missing") && entry.getName().equals("xl/workbook.xml")) continue;
                    zip.putNextEntry(new java.util.zip.ZipEntry(entry.getName()));
                    input.transferTo(zip);
                    if(bad.equals("largeMain") && entry.getName().equals("xl/workbook.xml"))
                        zip.write(" ".repeat(4*1024*1024).getBytes(StandardCharsets.UTF_8));
                    if(bad.equals("manifest") && entry.getName().equals("[Content_Types].xml"))
                        zip.write(" ".repeat(1048576).getBytes(StandardCharsets.UTF_8));
                    zip.closeEntry();
                }
                if(bad.equals("excel")) {
                    zip.putNextEntry(new java.util.zip.ZipEntry("xl/printerSettings/printerSettings1.bin"));
                    zip.write(new byte[200]);
                    zip.putNextEntry(new java.util.zip.ZipEntry("xl/drawings/vmlDrawing1.vml"));
                    zip.write("<xml/>".getBytes(StandardCharsets.UTF_8));
                } else if(bad.equals("ratio")) {
                    zip.putNextEntry(new java.util.zip.ZipEntry("xl/worksheets/sheet2.xml"));
                    zip.write(new byte[2*1024*1024]);
                } else if(bad.equals("largeMain")) {
                    zip.putNextEntry(new java.util.zip.ZipEntry("xl/media/image1.png"));
                    byte[] padding=new byte[65536];
                    new java.util.Random(436).nextBytes(padding);
                    zip.write(padding);
                } else if(bad.equals("overflow")) {
                    for(int i=0;i<2000;i++) zip.putNextEntry(new java.util.zip.ZipEntry("xl/"+i+".xml"));
                } else if(!List.of("missing","manifest").contains(bad)) zip.putNextEntry(new java.util.zip.ZipEntry(bad));
            }
            if(bad.equals("excel")) { workbook=out.toByteArray(); continue; }
            var invalid=out.toByteArray();
            org.assertj.core.api.Assertions.assertThatThrownBy(()->com.bld.erp.shared.application.PrivateAttachmentStore.identify("bad.xlsx",invalid))
                .as(bad).isInstanceOfSatisfying(org.springframework.web.server.ResponseStatusException.class,
                    e->assertThat(e.getStatusCode().value()).isEqualTo(400));
            upload(files,"bad.xlsx",invalid,400);
        }
        var list=JSON.readTree(upload(files,"order.xlsx",workbook,200));
        assertThat(list.size()).isEqualTo(3);
        var catalog=new java.io.ByteArrayOutputStream();
        new CatalogExcelExporter().write(List.of(
            new CatalogExcelExporter.Product("BLD-476","BLD","Arm","A","OE1","",photo)),catalog,true);
        try (var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(catalog.toByteArray()))) {
            assertThat(book.getAllPictures()).hasSize(1);
        }
        var attachments=JSON.readTree(upload(files,"Catalog.xlsx",catalog.toByteArray(),200));
        assertThat(attachments.size()).isEqualTo(4);
        boolean downloadedCatalog=false;
        for (var file:attachments) {
            var response=mvc.perform(get(files+"/"+file.path("id").asText()).param("inline","1")
                .session(session).header(HEADER,id)).andExpect(status().isOk()).andReturn().getResponse();
            if ("Catalog.xlsx".equals(file.path("fileName").asText())) {
                assertThat(response.getContentAsByteArray()).isEqualTo(catalog.toByteArray());
                downloadedCatalog=true;
            }
            assertThat(response.getHeader("Content-Disposition")).startsWith(
                file.path("fileName").asText().endsWith(".xlsx")?"attachment;":"inline;");
            assertThat(response.getHeader("X-Content-Type-Options")).isEqualTo("nosniff");
            assertThat(response.getHeader("Cache-Control")).isEqualTo("private, no-store");
        }
        assertThat(downloadedCatalog).isTrue();
        var downloaded=mvc.perform(get(files+"/"+pdfId).session(session).header(HEADER,id)).andReturn().getResponse();
        assertThat(downloaded.getHeader("Content-Disposition")).startsWith("attachment; filename*=UTF-8''");
        assertThat(downloaded.getContentAsByteArray()).isEqualTo(pdf);
        purchasePost(detail+"/audit","{\"expectedVersion\":2}",200);
        upload(files,"locked.pdf",pdf,409);
        mvc.perform(delete(files+"/"+pdfId).param("orderId",order.toString()).param("expectedVersion","3").session(session).header(HEADER,id)).andExpect(status().isConflict());
        purchasePost(detail+"/reverse","{\"expectedVersion\":3}",200);
        for(UUID attempt:List.of(order,UUID.randomUUID())) mvc.perform(delete(files+"/"+pdfId).param("orderId",attempt.toString())
            .param("expectedVersion",attempt.equals(order)?"3":"4").session(session).header(HEADER,id)).andExpect(status().isConflict());
        mvc.perform(delete(files+"/"+pdfId).param("orderId",order.toString()).param("expectedVersion","4")
            .session(session).header(HEADER,id)).andExpect(status().isOk());
        upload(files,"订单.pdf",pdf,409,order,4,key);
        assertThat(db.queryForObject("SELECT status FROM sales_order_attachment_request WHERE order_id=? AND request_id=?",
            String.class,order,key)).isEqualTo("DELETED");
        assertThat(dir.resolve(pdfId+".pdf")).doesNotExist();
        mvc.perform(delete(detail).param("expectedVersion","4").session(session).header(HEADER,id)).andExpect(status().isOk());
        assertThat(db.queryForList("SELECT request_id FROM sales_order_attachment_request WHERE order_id=?",order)).isEmpty();
        assertThat(dir).isEmptyDirectory();
        assertThat(db.queryForList("""
            SELECT action_code FROM sys_operation_log WHERE target_type='sales_order_attachment' AND success
            """,String.class)).containsExactlyInAnyOrder("UPLOAD_ATTACHMENT","UPLOAD_ATTACHMENT","UPLOAD_ATTACHMENT","UPLOAD_ATTACHMENT","DELETE_ATTACHMENT");
    }

    private UUID attachmentOrder=UUID.randomUUID();
    private byte[] upload(String path,String name,byte[] bytes,int expected) throws Exception {
        return upload(path,name,bytes,expected,attachmentOrder,2,UUID.randomUUID());
    }

    private byte[] upload(String path,String name,byte[] bytes,int expected,UUID order,long version,UUID key) throws Exception {
        return mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart(path)
            .file(new org.springframework.mock.web.MockMultipartFile("file",name,"application/octet-stream",bytes))
            .param("orderId",order.toString()).param("expectedVersion",String.valueOf(version)).param("requestId",key.toString())
            .session(session).header(HEADER,id)).andExpect(status().is(expected)).andReturn().getResponse().getContentAsByteArray();
    }

    @Test
    void partnerSuggestionsAreScopedAndPricedOnBothSides() throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"PART436");
        id=account.get("id").toString();
        session=loginAccount("PART436");
        var db=tenantDb(account);
        db.execute("UPDATE md_product SET enabled=true,is_sale=true,is_purchase=true,audit_status='AUDITED' WHERE code='CP-001'");
        for (String side:List.of("customer","supplier")) {
            db.execute("""
                INSERT INTO md_%1$s(code,name,audit_status) VALUES('A436','甲','AUDITED'),('B436','乙','AUDITED');
                WITH m AS (
                  INSERT INTO md_product_partner_code(partner_type,%1$s_id,product_id,partner_product_code)
                  SELECT upper('%1$s'),b.id,p.id,'EXT-'||b.code FROM md_%1$s b CROSS JOIN md_product p
                  WHERE b.code IN ('A436','B436') AND p.code='CP-001' RETURNING id)
                INSERT INTO md_product_partner_price(mapping_id,currency_code,unit_price,tax_rate,tax_included,created_by,updated_by)
                SELECT id,'CNY',45.67,13,true,gen_random_uuid(),gen_random_uuid() FROM m
                """.formatted(side));
            var partner=db.queryForObject("SELECT id FROM md_"+side+" WHERE code='A436'",String.class);
            var path="/api/master-data/"+side+"-material-prices/suggestions?partnerId="+partner+"&currencyCode=CNY";
            mvc.perform(get(path).param("q","ext-a436").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].productCode").value("CP-001")).andExpect(jsonPath("$[0].exactMatch").value(true))
                .andExpect(jsonPath("$[0].unitPrice").value("45.670000")).andExpect(jsonPath("$[0].taxIncluded").value(true));
            mvc.perform(get(path).param("q","EXT-B436").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        }
    }
}
