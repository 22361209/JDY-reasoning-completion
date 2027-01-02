package com.bld.erp;

import java.util.UUID;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class WorkbenchHttpTest extends HttpSecurityFixture {
    private JdbcTemplate account(String code) throws Exception {
        return open(code, NativeFixture.create(lifecycle, platform, owner, code));
    }

    private JdbcTemplate open(String code, java.util.Map<String,Object> target) throws Exception {
        var raw = new JdbcTemplate(new DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"), System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        id = target.get("id").toString();
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid", id);
        session = loginAccount(code);
        return raw;
    }

    @Test void newAccountHasSystemDefaultsAndOnlyItsOwnWorkshops() throws Exception {
        String code="WS622";
        var db=open(code,NativeFixture.createEmpty(lifecycle,platform,owner,code));
        for (var table:java.util.List.of("inv_safety_stock_setting","md_product_name","md_product","md_customer",
                "md_supplier","md_warehouse","md_production_department","md_unit","md_product_category"))
            assertThat(db.queryForObject("SELECT count(*) FROM "+table,Integer.class)).as(table).isZero();
        int group=0;
        for (var table:java.util.List.of("md_product","md_customer","md_supplier","md_warehouse","md_production_department",
                "md_employee","md_financial_account"))
            assertThat(db.queryForObject("SELECT last_value FROM "+table+"_system_no_seq WHERE NOT is_called",Long.class))
                .isEqualTo(++group*100000000L+1);
        assertThat(db.queryForObject("SELECT count(*) FROM document_number_sequence WHERE last_number<>0",Integer.class)).isZero();
        assertThat(db.queryForObject("SELECT default_time_zone FROM sys_business_params WHERE id=1 AND version=0 AND allow_direct_purchase_in",
            String.class)).isEqualTo("Asia/Shanghai");
        assertThat(db.queryForList("SELECT document_type FROM sys_print_template WHERE enabled AND is_default",String.class))
            .containsExactlyInAnyOrder("sales-order","purchase-order","sales-out","purchase-in","material-issue","product-in");
        assertThat(db.queryForList("SELECT language FROM export_template",String.class)).containsExactlyInAnyOrder("zh","en");
        assertThat(db.queryForList("SELECT prefix FROM document_number_sequence WHERE enabled",String.class)).contains("WWTL","WWHX");
        assertThat(db.queryForObject("SELECT count(*) FROM md_cost_revision",Integer.class)).isOne();
        assertThat(com.bld.erp.shared.application.DocumentFxCalculator.Currency.values())
            .extracting(Enum::name).containsExactlyInAnyOrder("CNY","USD","EUR","HKD","JPY","GBP");
        assertThat(platform.queryForObject("SELECT count(*) FROM sys_permission_catalog",Integer.class)).isEqualTo(120);
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.productionTaskDeadlines.workshops").isEmpty());
        db.update("INSERT INTO md_production_department(code,name,enabled,audit_status) VALUES ('WS-A','一车间',true,'AUDITED')");
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.productionTaskDeadlines.workshops.length()").value(1))
            .andExpect(jsonPath("$.productionTaskDeadlines.workshops[0].workshopName").value("一车间"));
    }

    @Test void preferencesUseSessionAndAccount() throws Exception {
        var raw = account("WB438P");
        var body = """
            {"expectedVersion":0,"requestId":"00000000-0000-4000-8000-000000000001",
             "pinnedEntries":["inventory-query-list","sales-order-form"],
             "visibleSections":{"productionTask":false},"userId":"00000000-0000-0000-0000-000000000438"}
            """;
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(body)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT user_id::text FROM sys_user_workbench_pref",String.class))
            .isEqualTo(NativeFixture.actor(platform,owner).toString());
        session = loginAccount("WB438P");
        mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.pinnedEntries[0]").value("inventory-query-list"))
            .andExpect(jsonPath("$.visibleSections.productionTask").value(false)).andExpect(jsonPath("$.version").value(1));
        var previous = id;
        account("WB438Q");
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,previous))
            .andExpect(status().isConflict());
        mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.visibleSections").isEmpty());
        session = loginAccount("WB438P");
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,previous)
            .contentType("application/json").content(reset(1)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.visibleSections").isEmpty());
    }

    @Test void scopedSummaryFiltersRevokedMenusAndDocuments() throws Exception {
        var raw = account("WB438S");
        raw.update("UPDATE sys_business_params SET default_time_zone='America/New_York' WHERE id=1");
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,status)
            SELECT bill,id,current_date,state FROM (SELECT id FROM md_customer LIMIT 1) c
            CROSS JOIN (VALUES ('WB1','AUDITED'),('WB2','AUDITED'),('WB3','AUDITED'),('WB4','DRAFT'),
                ('WB5','AUDITED'),('WB6','AUDITED')) t(bill,state)
            """);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount,plan_delivery_date)
            SELECT id,1,(SELECT id FROM md_product LIMIT 1),1,1,1,
                (now() AT TIME ZONE 'America/New_York')::date + CASE bill_no WHEN 'WB1' THEN -2 WHEN 'WB2' THEN 3 WHEN 'WB3' THEN 4 ELSE 0 END
            FROM sales_order WHERE bill_no LIKE 'WB%'
            """);
        raw.update("""
            UPDATE sales_order_line l SET
                shipped_qty=CASE WHEN o.bill_no='WB1' THEN 1 ELSE 0 END,
                reship_qty=CASE WHEN o.bill_no='WB1' THEN 1 ELSE 0 END,
                closed_short_qty=CASE WHEN o.bill_no='WB5' THEN 1 ELSE 0 END,
                line_closed=o.bill_no='WB6'
            FROM sales_order o WHERE o.id=l.order_id AND o.bill_no LIKE 'WB%'
            """);
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.timeZone").value("America/New_York"))
            .andExpect(jsonPath("$.metrics.pending").value("3"))
            .andExpect(jsonPath("$.deadlines.salesOrder.length()").value(2))
            .andExpect(jsonPath("$.deadlines.salesOrder[0].days").value(-2))
            .andExpect(jsonPath("$.deadlines.salesOrder[1].days").value(3))
            .andExpect(jsonPath("$.approvals[0].bills[0]").value("WB4"));
        var layout = """
            {"requestId":"%s","expectedVersion":0,"pinnedEntries":["sales-order-form"],
             "deadlineCardOrder":["productionTask:CY","purchaseOrder","productionTask:HJ","salesOrder"],
             "sectionOrder":["recent","deadlines","pins","approvals"],"visibleSections":{"productionTask:CY":false}}
            """.formatted(UUID.randomUUID());
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(layout)).andExpect(status().isOk());
        String change = "UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE account_set_id=?::uuid";
        platform.update("INSERT INTO sys_role(code,name) VALUES ('WB438','工作台测试')");
        try {
            platform.update(change,"WB438",id);
            mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$.metrics").isEmpty())
                .andExpect(jsonPath("$.deadlines").isEmpty()).andExpect(jsonPath("$.approvals").doesNotExist())
                .andExpect(jsonPath("$.productionTaskDeadlines").doesNotHaveJsonPath());
            mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$.pinnedEntries").isEmpty())
                .andExpect(jsonPath("$.visibleSections").isEmpty())
                .andExpect(jsonPath("$.deadlineCardOrder").value(org.hamcrest.Matchers.contains("purchaseOrder","salesOrder")));
            mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
                .contentType("application/json").content(layout))
                .andExpect(status().isOk()).andExpect(jsonPath("$.pinnedEntries").isEmpty())
                .andExpect(jsonPath("$.visibleSections").isEmpty())
                .andExpect(jsonPath("$.deadlineCardOrder").value(org.hamcrest.Matchers.contains("purchaseOrder","salesOrder")));
            assertThat(save(pin("sales-order-form",1,UUID.randomUUID()))).isEqualTo(400);
            mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
                .contentType("application/json").content(pin("business-params",1,UUID.randomUUID())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.pinnedEntries[0]").value("business-params"));
        } finally {
            platform.update(change,"ADMIN",id);
            platform.update("DELETE FROM sys_role WHERE code='WB438'");
        }
        mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.visibleSections['productionTask:CY']").value(false))
            .andExpect(jsonPath("$.sectionOrder[0]").value("recent"))
            .andExpect(jsonPath("$.deadlineCardOrder[0]").value("productionTask:CY"));
        assertThat(save(layout.replace("recent","OTHER"))).isEqualTo(400);
        assertThat(save(layout.replace("productionTask:HJ","productionTask:ZP"))).isEqualTo(409);
        assertThat(save(reset(2))).isEqualTo(200);
        mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.sectionOrder[0]").value("pins"))
            .andExpect(jsonPath("$.deadlineCardOrder").isEmpty()).andExpect(jsonPath("$.visibleSections").isEmpty());
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(layout))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(1))
            .andExpect(jsonPath("$.deadlineCardOrder[2]").value("productionTask:HJ"));
    }

    private String pin(String key, long version, UUID requestId) {
        return """
            {"requestId":"%s","expectedVersion":%d,"pinnedEntries":["%s"],"visibleSections":{}}
            """.formatted(requestId, version, key);
    }

    private String reset(long version) {
        return """
            {"reset":true,"expectedVersion":%d,"requestId":"%s"}
            """.formatted(version, UUID.randomUUID());
    }

    private int save(String command) throws Exception {
        return mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(command)).andReturn().getResponse().getStatus();
    }

    private void race(String first, String second, int... expected) throws Exception {
        var start = new CyclicBarrier(2);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var a = pool.submit(() -> { start.await(5,TimeUnit.SECONDS); return save(first); });
            var b = pool.submit(() -> { start.await(5,TimeUnit.SECONDS); return save(second); });
            assertThat(new int[]{a.get(20,TimeUnit.SECONDS), b.get(20,TimeUnit.SECONDS)})
                .containsExactlyInAnyOrder(expected);
        }
    }

    @Test void preferencesSerializeCompetingTabsAndDeduplicateRetries() throws Exception {
        var raw = account("WB438C");
        assertThat(save("{}")).isEqualTo(400);
        var request = UUID.randomUUID();
        var first = pin("inventory-query-list",0,request);
        race(first,first,200,200);
        assertThat(save(pin("sales-order-form",0,request))).isEqualTo(409);
        var pin = pin("sales-order-form",1,UUID.randomUUID());
        race(pin,reset(1),200,409);
        // A/v0 and B/v1 have committed. A cannot be rebound to a new command at v2.
        assertThat(save(pin("sales-order-form",2,request))).isEqualTo(409);
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(first)).andExpect(status().isOk())
            .andExpect(jsonPath("$.version").value(1))
            .andExpect(jsonPath("$.pinnedEntries[0]").value("inventory-query-list"));
        assertThat(raw.queryForObject("SELECT count(*) FROM sys_user_workbench_pref_request",Integer.class)).isEqualTo(2);
        assertThat(raw.queryForObject("SELECT version FROM sys_user_workbench_pref",Long.class)).isEqualTo(2);
    }

    @Test void productionDeadlinesExcludeFinalScrapAndInactiveLines() throws Exception {
        var raw = account("WB438T");
        raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'WB438',id FROM md_product LIMIT 1");
        raw.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,completed_qty,due_date,status)
            SELECT bill,b.id,b.product_id,(SELECT id FROM md_warehouse LIMIT 1),10,8,
                (now() AT TIME ZONE 'Asia/Shanghai')::date-1,state
            FROM prod_bom b CROSS JOIN (VALUES ('T1','AUDITED'),('T2','AUDITED'),('T3','AUDITED'),
                ('T4','AUDITED'),('T5','VOID'),('T6','DRAFT'),('T7','AUDITED')) x(bill,state) WHERE b.code='WB438'
            """);
        raw.update("UPDATE production_task SET department_code=CASE WHEN bill_no='T7' THEN 'CY' ELSE 'HJ' END");
        // The first line is full. The second execution still leaves the document pending.
        raw.update("UPDATE production_task SET completed_qty=qty WHERE bill_no='T1'");
        raw.update("""
            UPDATE production_task_parent_line SET managed=true
            WHERE id=(SELECT id FROM production_task WHERE bill_no='T1')
            """);
        raw.update("""
            UPDATE production_task_parent_line SET managed=true,line_no=2,
                task_id=(SELECT id FROM production_task WHERE bill_no='T1')
            WHERE id=(SELECT id FROM production_task WHERE bill_no='T7')
            """);
        raw.update("""
            UPDATE production_task_parent_line l SET closed=t.bill_no='T3',frozen=t.bill_no='T4'
            FROM production_task t WHERE t.id=l.id AND t.bill_no IN ('T3','T4')
            """);
        raw.update("""
            INSERT INTO production_completion(bill_no,task_id,qty,status)
            SELECT 'DONE',id,8,'AUDITED' FROM production_task WHERE bill_no='T2'
            """);
        raw.update("""
            INSERT INTO production_completion_line(completion_id,line_no,product_id,warehouse_id,qty,scrap_qty,is_final_scrap_output)
            SELECT c.id,1,t.product_id,t.warehouse_id,8,2,true FROM production_completion c
            JOIN production_task t ON t.id=c.task_id WHERE c.bill_no='DONE'
            """);
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.deadlines.productionTask.length()").value(1))
            .andExpect(jsonPath("$.deadlines.productionTask[0].billNo").value("T1"))
            .andExpect(jsonPath("$.productionTaskDeadlines.totalCount").value(1))
            .andExpect(jsonPath("$.productionTaskDeadlines.workshops[?(@.workshopCode=='CY')].items[0].billNo")
                .value(org.hamcrest.Matchers.contains("T1")))
            .andExpect(jsonPath("$.productionTaskDeadlines.workshops[?(@.workshopCode=='HJ')].totalCount")
                .value(org.hamcrest.Matchers.contains(0)));
        mvc.perform(get("/api/lists/production-task-form-list").session(session).header(HEADER,id)
            .param("view","header").param("columnFilters","""
                {"pendingTodo":{"operator":"等于","value":"true"}}
                """))
            .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1))
            .andExpect(jsonPath("$.rows[0].billNo").value("T1"));
    }

    @Test void workshopDeadlinesHaveIndependentTopEight() throws Exception {
        var raw = account("WB476");
        raw.update("INSERT INTO prod_bom(code,product_id) SELECT 'WB476',id FROM md_product LIMIT 1");
        raw.update("""
            INSERT INTO md_production_department(code,name,enabled,audit_status)
            VALUES ('WB0','装配车间',true,'AUDITED'),('OLD','原车间',false,'AUDITED'),('HIDDEN','未审车间',true,'DRAFT')
            """);
        raw.update("""
            INSERT INTO production_task(bill_no,bom_id,product_id,warehouse_id,qty,due_date,status,department_code,workshop_id)
            SELECT x.bill,b.id,b.product_id,(SELECT id FROM md_warehouse LIMIT 1),10,
                   (now() AT TIME ZONE 'Asia/Shanghai')::date+x.days,'AUDITED',x.dept,
                   (SELECT id FROM md_production_department WHERE code=x.dept)
            FROM prod_bom b CROSS JOIN (
                SELECT 'W'||lpad(n::text,2,'0') AS bill, CASE WHEN n<=9 THEN -2 ELSE 0 END AS days,'HJ' AS dept
                FROM generate_series(1,11) n
                UNION ALL VALUES ('PRESS1',-1,'CY'),('PRESS2',3,'CY'),('NEXT',4,'WB0'),('HISTORY',0,'OLD'),('NONE',0,NULL)
            ) x WHERE b.code='WB476'
            """);
        // Two workshops need the same header. Count it once in the original, unpartitioned summary.
        raw.update("UPDATE production_task_parent_line SET managed=true WHERE id=(SELECT id FROM production_task WHERE bill_no='W01')");
        raw.update("""
            UPDATE production_task_parent_line SET managed=true,line_no=2,
                task_id=(SELECT id FROM production_task WHERE bill_no='W01')
            WHERE id=(SELECT id FROM production_task WHERE bill_no='PRESS1')
            """);
        var response = mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.deadlines.productionTask.length()").value(8))
            .andExpect(jsonPath("$.productionTaskDeadlines.totalCount").value(14))
            .andExpect(jsonPath("$.productionTaskDeadlines.overdueCount").value(9))
            .andExpect(jsonPath("$.productionTaskDeadlines.dueSoonCount").value(5))
            .andReturn().getResponse();
        var cards = new java.util.LinkedHashMap<String,com.fasterxml.jackson.databind.JsonNode>();
        for (var card : new com.fasterxml.jackson.databind.ObjectMapper().readTree(response.getContentAsByteArray())
                .path("productionTaskDeadlines").path("workshops")) {
            assertThat(cards.put(card.required("workshopCode").asText(),card)).isNull();
        }
        assertThat(cards).containsKeys("HJ","CY","WB0","OLD","").doesNotContainKey("HIDDEN");
        var keys = new java.util.ArrayList<>(cards.keySet());
        assertThat(keys.indexOf("WB0")).isLessThan(keys.indexOf("OLD")).isLessThan(keys.indexOf(""));
        var welding = cards.get("HJ");
        assertThat(welding.path("workshopName").asText()).isEqualTo("焊接车间");
        assertThat(welding.path("overdueCount").asInt()).isEqualTo(9);
        assertThat(welding.path("dueSoonCount").asInt()).isEqualTo(2);
        assertThat(welding.path("totalCount").asInt()).isEqualTo(11);
        assertThat(welding.path("items").size()).isEqualTo(8);
        assertThat(welding.at("/items/7/billNo").asText()).isEqualTo("W08");
        var pressing = cards.get("CY");
        assertThat(pressing.path("workshopName").asText()).isEqualTo("冲压车间");
        assertThat(pressing.path("items").size()).isEqualTo(2);
        assertThat(pressing.at("/items/0/billNo").asText()).isEqualTo("W01");
        assertThat(pressing.at("/items/0/days").asInt()).isEqualTo(-1);
        assertThat(pressing.at("/items/1/days").asInt()).isEqualTo(3);
        assertThat(cards.get("WB0").required("items").size()).isZero();
        assertThat(cards.get("OLD").at("/items/0/billNo").asText()).isEqualTo("HISTORY");
        assertThat(cards.get("").path("workshopName").asText()).isEqualTo("其他/未分车间");
        assertThat(cards.get("").at("/items/0/billNo").asText()).isEqualTo("NONE");
    }

    @Test void purchaseDeadlinesOnlyIncludeOpenUnreceivedQuantitiesWithinThreeDays() throws Exception {
        var raw = account("WB438O");
        raw.update("""
            INSERT INTO purchase_order(bill_no,supplier_id,bill_date,status,fx_status,currency,exchange_rate)
            SELECT 'P'||n,(SELECT id FROM md_supplier LIMIT 1),current_date,
                CASE WHEN n=6 THEN 'VOID' ELSE 'AUDITED' END,'KNOWN','CNY',1 FROM generate_series(1,7) n
            """);
        raw.update("""
            INSERT INTO purchase_order_line(order_id,line_no,product_id,warehouse_id,qty,unit_price,amount,
                plan_delivery_date,received_qty,line_close_status,line_frozen_status,fx_status,currency_code,exchange_rate,base_amount)
            SELECT id,1,(SELECT id FROM md_product LIMIT 1),(SELECT id FROM md_warehouse LIMIT 1),10,1,10,
                (now() AT TIME ZONE 'Asia/Shanghai')::date + CASE bill_no WHEN 'P1' THEN -1 WHEN 'P7' THEN 4 ELSE 3 END,
                CASE bill_no WHEN 'P2' THEN 5 WHEN 'P3' THEN 10 ELSE 0 END,
                CASE bill_no WHEN 'P4' THEN 'CLOSED' ELSE 'OPEN' END,
                CASE bill_no WHEN 'P5' THEN 'FROZEN' ELSE 'NORMAL' END,'KNOWN','CNY',1,10
            FROM purchase_order WHERE bill_no LIKE 'P%'
            """);
        raw.update("""
            INSERT INTO purchase_in(bill_no,supplier_id,bill_date,status)
            SELECT 'IN'||bill_no,supplier_id,current_date,'AUDITED' FROM purchase_order WHERE bill_no IN ('P2','P3')
            """);
        raw.update("""
            INSERT INTO purchase_in_line(bill_id,line_no,product_id,warehouse_id,qty,unit_price,amount,source_order_no,source_line_no)
            SELECT i.id,1,l.product_id,l.warehouse_id,l.received_qty,1,l.received_qty,o.bill_no,1
            FROM purchase_order o JOIN purchase_order_line l ON l.order_id=o.id
            JOIN purchase_in i ON i.bill_no='IN'||o.bill_no
            """);
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.deadlines.purchaseOrder.length()").value(2))
            .andExpect(jsonPath("$.deadlines.purchaseOrder[0].billNo").value("P1"))
            .andExpect(jsonPath("$.deadlines.purchaseOrder[1].billNo").value("P2"));
    }
}
