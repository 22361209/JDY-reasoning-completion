package com.bld.erp;

import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class WorkbenchHttpTest extends HttpSecurityFixture {
    private JdbcTemplate account(String code) throws Exception {
        var target = NativeFixture.create(lifecycle, platform, owner, code);
        var raw = new JdbcTemplate(new DriverManagerDataSource(
            NativeFixture.tenantUrl(target.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"), System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        id = target.get("id").toString();
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid", id);
        session = loginAccount(code);
        return raw;
    }

    @Test void preferencesUseSessionAndAccount() throws Exception {
        var raw = account("WB438P");
        var body = """
            {"pinnedEntries":["inventory-query-list","sales-order-form"],
             "visibleSections":{"productionTask":false},"userId":"00000000-0000-0000-0000-000000000438"}
            """;
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(body)).andExpect(status().isOk());
        assertThat(raw.queryForObject("SELECT user_id::text FROM sys_user_workbench_pref",String.class))
            .isEqualTo(NativeFixture.actor(platform,owner).toString());
        session = loginAccount("WB438P");
        mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.pinnedEntries[0]").value("inventory-query-list"))
            .andExpect(jsonPath("$.visibleSections.productionTask").value(false));
        var previous = id;
        account("WB438Q");
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,previous))
            .andExpect(status().isConflict());
        mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.visibleSections").isEmpty());
        session = loginAccount("WB438P");
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,previous)
            .contentType("application/json").content("{\"reset\":true}"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.visibleSections").isEmpty());
    }

    @Test void scopedSummaryFiltersRevokedMenusAndDocuments() throws Exception {
        var raw = account("WB438S");
        raw.update("UPDATE sys_business_params SET default_time_zone='America/New_York' WHERE id=1");
        raw.update("""
            INSERT INTO sales_order(bill_no,customer_id,bill_date,status)
            SELECT bill,id,current_date,state FROM (SELECT id FROM md_customer LIMIT 1) c
            CROSS JOIN (VALUES ('WB1','AUDITED'),('WB2','AUDITED'),('WB3','AUDITED'),('WB4','DRAFT')) t(bill,state)
            """);
        raw.update("""
            INSERT INTO sales_order_line(order_id,line_no,product_id,qty,unit_price,amount,plan_delivery_date)
            SELECT id,1,(SELECT id FROM md_product LIMIT 1),1,1,1,
                (now() AT TIME ZONE 'America/New_York')::date + CASE bill_no WHEN 'WB1' THEN -2 WHEN 'WB2' THEN 3 ELSE 4 END
            FROM sales_order WHERE bill_no LIKE 'WB%'
            """);
        mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.timeZone").value("America/New_York"))
            .andExpect(jsonPath("$.metrics.pending").value("3"))
            .andExpect(jsonPath("$.deadlines.salesOrder.length()").value(2))
            .andExpect(jsonPath("$.deadlines.salesOrder[0].days").value(-2))
            .andExpect(jsonPath("$.deadlines.salesOrder[1].days").value(3))
            .andExpect(jsonPath("$.approvals[0].bills[0]").value("WB4"));
        var layout = "{\"pinnedEntries\":[\"sales-order-form\"],\"visibleSections\":{}}";
        mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
            .contentType("application/json").content(layout)).andExpect(status().isOk());
        String change = "UPDATE sys_user_account_set SET role_id=(SELECT id FROM sys_role WHERE code=?) WHERE account_set_id=?::uuid";
        platform.update("INSERT INTO sys_role(code,name) VALUES ('WB438','工作台测试')");
        try {
            platform.update(change,"WB438",id);
            mvc.perform(get("/api/workbench/summary").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$.metrics").isEmpty())
                .andExpect(jsonPath("$.deadlines").isEmpty()).andExpect(jsonPath("$.approvals").doesNotExist());
            mvc.perform(get("/api/workbench/preferences").session(session).header(HEADER,id))
                .andExpect(status().isOk()).andExpect(jsonPath("$.pinnedEntries").isEmpty());
            mvc.perform(put("/api/workbench/preferences").session(session).header(HEADER,id)
                .contentType("application/json").content(layout)).andExpect(status().isBadRequest());
        } finally {
            platform.update(change,"ADMIN",id);
            platform.update("DELETE FROM sys_role WHERE code='WB438'");
        }
    }
}
