package com.jdy.erp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.*;
import com.jdy.erp.finance.application.CashTransferAppService;
import com.jdy.erp.masterdata.api.MasterDataController;
import com.jdy.erp.reports.api.ReportQueryController;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryService;
import com.jdy.erp.system.application.list.StubListSeedRowsProvider;
import com.jdy.erp.system.security.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

class TransferLifecycleTest extends RebuildFixture {
    @Autowired StubListSeedRowsProvider provider;
    @Autowired ListQueryService lists;
    @Autowired MasterDataController masters;
    @Autowired CashTransferAppService transfers;
    @Autowired com.jdy.erp.reports.api.DocumentOutputController output;

    List<String> cashAccounts() {
        db.update("""
            insert into md_financial_account(code,name,account_type,audit_status)
            values ('A','A','CASH','AUDITED'),('B','B','CASH','AUDITED')
            """);
        return db.queryForList("select id::text from md_financial_account order by id", String.class);
    }

    String transferDraft(List<String> ids) {
        return no(transfers.saveDraft(new CashTransferAppService.CashTransferDraftRequest(
            null, DATE, ids.getFirst(), ids.getLast(), ONE, null, null)));
    }

    CashTransferAppService.CashTransferDraftRequest editTransfer(String bill,List<String> ids,JsonNode version) {
        return new CashTransferAppService.CashTransferDraftRequest(
            bill, DATE, ids.getFirst(), ids.getLast(), valueOf(2), null, version);
    }

    // Hold the first resource until the other transaction actually queues behind it.
    void transferRace(String firstLock, Runnable first, java.util.function.Consumer<org.springframework.transaction.TransactionStatus> second) throws Exception {
        var ready = new CountDownLatch(1);
        var otherPid = new CompletableFuture<Integer>();
        var tx = new TransactionTemplate(productionTx);
        var results = race(() -> tx.executeWithoutResult(s -> {
            int pid = num("select pg_backend_pid()");
            db.queryForList(firstLock);
            ready.countDown();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
            int other = otherPid.orTimeout(5, TimeUnit.SECONDS).join();
            assertThat(other).isNotEqualTo(pid);
            while (!db.queryForObject("select pg_backend_pid() = any(pg_blocking_pids(?))", Boolean.class, other)) {
                if (System.nanoTime() > deadline) throw new AssertionError("No lock wait");
                try { Thread.sleep(10); } catch (InterruptedException e) { throw new AssertionError(e); }
            }
            first.run();
        }), () -> tx.executeWithoutResult(s -> {
            otherPid.complete(num("select pg_backend_pid()"));
            try { assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue(); }
            catch (InterruptedException e) { throw new AssertionError(e); }
            second.accept(s);
        }));
        assertThat(results).containsExactly(200, 200);
    }

    @Autowired CurrentPermissionService permissions;
    @Autowired ReportQueryController reports;
    @Autowired RequestMappingHandlerMapping requestMappingHandlerMapping;

    void assertTransfer(String status, String action, int sourceDelta, int factCount) {
        assertThat(str("select status from cash_transfer")).isEqualTo(status);
        assertThat(num("select count(*) from cash_transfer_fact")).isEqualTo(factCount);
        assertThat(db.queryForList("""
            select a.code from cash_transfer_fact f
            join cash_transfer t on t.id=f.cash_transfer_id and t.version=f.posting_version
            join md_financial_account a on a.id=f.account_id
            where f.posting_action=? and f.currency=t.currency and t.amount=1
              and ((a.id=t.source_account_id and f.amount_delta=?) or
                   (a.id=t.target_account_id and f.amount_delta=?))
            order by a.code
            """, String.class, action, sourceDelta, -sourceDelta)).containsExactly("A", "B");
    }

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
        registry.update("insert into sys_role(code,name) values ('SALES','销售'),('OTHER','通用')");
        try {
            registry.update("""
                insert into sys_permission(role_id,permission_code,enabled)
                select id,'sales.order.read',true from sys_role where code in ('SALES','OTHER')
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
        } finally {
            registry.update("delete from sys_permission where role_id in (select id from sys_role where code in ('SALES','OTHER'))");
            registry.update("delete from sys_role where code in ('SALES','OTHER')");
        }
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
