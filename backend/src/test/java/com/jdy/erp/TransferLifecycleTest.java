package com.jdy.erp;

import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.finance.application.CashTransferAppService;
import com.jdy.erp.inventory.application.*;
import com.jdy.erp.purchase.application.*;
import com.jdy.erp.sales.application.*;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import com.fasterxml.jackson.databind.node.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.request.*;
import org.springframework.web.server.ResponseStatusException;

class TransferLifecycleTest extends RebuildFixture {
    @Test
    void transferStale() {
        var ids = cashAccounts();
        var bill = transferDraft(ids);
        transfers.saveDraft(editTransfer(bill, ids, IntNode.valueOf(0)));
        conflict(() -> transfers.saveDraft(editTransfer(bill, ids.reversed(), IntNode.valueOf(0))));
        conflict(() -> transfers.saveDraft(editTransfer(bill, ids.reversed(), null)));
        assertThat(str("select source_account_id::text from cash_transfer")).isEqualTo(ids.getFirst());
    }

    @Test
    void transferOpposite() throws Exception {
        var ids = cashAccounts();
        var a = transferDraft(ids);
        var b = no(transfers.saveDraft(editTransfer(null, ids.reversed(), null)));
        transferRace("select id from md_financial_account order by id limit 1 for update",
            () -> transfers.audit(a, IntNode.valueOf(0)), s -> transfers.audit(b, IntNode.valueOf(0)));
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(4);
        assertThat(num("select count(*) from cash_transfer where status='AUDITED' and version=1")).isEqualTo(2);
        assertThat(db.queryForList("select sum(amount_delta) from cash_transfer_fact group by account_id order by account_id", Integer.class))
            .containsExactly(1,-1);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test
    void sameVersionTransferWriters() throws Exception {
        var ids = cashAccounts();
        var bill = transferDraft(ids);
        var edit = editTransfer(bill, ids, IntNode.valueOf(0));
        String lock = "select id from cash_transfer for update";
        transferRace(lock, () -> transfers.saveDraft(edit), tx -> {
            conflict(() -> transfers.saveDraft(edit));
            tx.setRollbackOnly();
        });
        assertThat(num("select count(*) from cash_transfer where version=1 and amount=2 and status='DRAFT'")).isOne();
        assertThat(num("select count(*) from cash_transfer_fact")).isZero();
        transferRace(lock, () -> transfers.audit(bill, IntNode.valueOf(1)), tx -> {
            conflict(() -> transfers.audit(bill, IntNode.valueOf(1)));
            tx.setRollbackOnly();
        });
        assertThat(num("select count(*) from cash_transfer where version=2 and amount=2 and status='AUDITED'")).isOne();
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(2);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test
    void transferSaveAudit() throws Exception {
        var ids = cashAccounts();
        var bill = transferDraft(ids);
        int version = num("select version from cash_transfer");
        transferRace("select id from cash_transfer for update", () -> transfers.audit(bill, IntNode.valueOf(0)), s -> {
            conflict(() -> transfers.saveDraft(editTransfer(bill, ids, IntNode.valueOf(version))));
            s.setRollbackOnly();
        });
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(2);
        assertThat(num("select count(*) from cash_transfer where amount=1 and status='AUDITED' and version=1")).isOne();
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    @Test
    void printTemplateBySessionRole() {
        db.update("""
            insert into sys_print_template(document_type,template_code,template_name,company_name,role_code,is_default)
            values ('sales-order','ADM','Admin','','ADMIN',true),('sales-order','BIZ','Business','','SALES',true)
            """);
        for (var entry : Map.of("ADMIN","ADM","SALES","BIZ","OTHER","STANDARD").entrySet()) {
            when(session.currentRoleCode()).thenReturn(entry.getKey());
            assertThat(output.printTemplateConfig("sales-order")).containsEntry("templateCode", entry.getValue());
            assertThat(output.printTemplates().stream().filter(row -> "sales-order".equals(row.get("documentType")))
                .findFirst().orElseThrow()).containsEntry("templateCode", entry.getValue());
        }
        when(session.currentRoleCode()).thenReturn("OTHER");
        db.update("update sys_print_template set enabled=false where document_type='sales-order' and role_code is null");
        assertThat(output.printTemplateConfig("sales-order")).containsEntry("templateCode", "STANDARD");
        assertThat(output.printTemplates()).noneMatch(row -> "sales-order".equals(row.get("documentType")));
    }

    @Test
    void cutAndTransfer() throws Exception {
        assertThat(requestMappingHandlerMapping.getHandlerMethods().keySet()).noneMatch(mapping ->
            mapping.getPatternValues().stream().anyMatch(path -> path.startsWith("/api/finance/")));
        var mvc = MockMvcBuilders.standaloneSetup(reports).build();
        for (var key : List.of("receivable-detail", "receivable-summary", "payable-detail", "payable-summary")) {
            for (var suffix : List.of("", "/export.csv")) {
                mvc.perform(MockMvcRequestBuilders.get("/api/reports/"+key+suffix))
                    .andExpect(MockMvcResultMatchers.status().isGone());
            }
        }
        assertThat(permissions.hasPermission("finance.settle")).isFalse();
        assertThat(permissions.hasPermission("finance.report.view")).isFalse();
        for (var key : List.of("receivable-list", "ar-receivable-list", "payable-list", "ap-payable-list",
                "ar-receipt-form-list", "ap-payment-form-list", "receipt-form-list", "payment-form-list")) {
            var request = new ListQueryRequest(key, "", "", 1, 10, "header", "", "", "", "", "", "", "", "", "", "", "", false);
            assertThatThrownBy(() -> lists.query(request, provider)).isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
        }
        db.update("""
            insert into md_financial_account(code, name, account_type, audit_status)
            values ('A', 'A', 'CASH', 'AUDITED'), ('B', 'B', 'CASH', 'AUDITED')
            """);
        var accounts = provider.seedRows("financial-account-settlement-selector", "header", 10);
        assertThat(accounts).hasSize(2);
        var bill = no(transfers.saveDraft(new CashTransferAppService.CashTransferDraftRequest(
            null, DATE, accounts.getFirst().get("id").toString(), accounts.getLast().get("id").toString(), ONE, null, null)));
        assertThat(num("select count(*) from cash_transfer_fact")).isZero();
        transfers.audit(bill, IntNode.valueOf(0));
        assertTransfer("AUDITED", "AUDIT", -1, 2);
        transfers.reverse(bill, IntNode.valueOf(1));
        assertTransfer("DRAFT", "REVERSE", 1, 4);
        assertThat(num("""
            select count(*) from (select account_id from cash_transfer_fact
            group by account_id having sum(amount_delta)=0 and count(*)=2) settled
            """)).isEqualTo(2);
        conflict(() -> masters.reverseAudit("product", "P"));
    }
}
