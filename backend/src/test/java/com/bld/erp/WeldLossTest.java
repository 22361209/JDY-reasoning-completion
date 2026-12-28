package com.bld.erp;

import com.fasterxml.jackson.databind.node.*;
import com.bld.erp.production.application.MaterialIssueAppService;
import com.bld.erp.production.application.MaterialReturnAppService;
import com.bld.erp.production.application.MaterialScrapAppService;
import com.bld.erp.production.application.ProductionTaskAppService;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.system.application.list.ListQueryService;
import com.bld.erp.system.application.list.StubListSeedRowsProvider;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;

class WeldLossTest extends RebuildFixture {
    @Autowired com.bld.erp.system.api.ListStubController listApi;
    @Autowired StubListSeedRowsProvider provider;
    @Autowired ListQueryService lists;

    private void assertListField(String key, String view, String field, String value, int total) throws Exception {
        checkListField(lists, provider, listApi, key, view, field, value, total);
    }

    @Autowired MaterialScrapAppService productionScraps;
    @Autowired MaterialReturnAppService productionReturns;
    @Autowired com.bld.erp.production.application.ProductInAppService productIns;
    @Autowired ProductionTaskAppService productionTasks;
    @Autowired com.bld.erp.production.application.ProductionWriteCoordinator productionWrites;
    @Autowired com.bld.erp.production.api.ProductionController productionApi;

    void weighingFixture() {
        productionFixture();
        db.update("update inv_stock_balance set qty_on_hand=100,qty_available=100");
        db.update("update production_task set qty=100,department_code='CY'");
        db.update("delete from production_task_material_snapshot where line_no=2");
        db.update("""
            update production_task_material_snapshot set unit_qty=0.3755,required_qty=37.55,
                issue_warehouse_id=(select warehouse_id from production_task),issue_warehouse_code_snapshot='CK-001'
            """);
    }

    MaterialIssueAppService.IssueDraftRequest weighing(String qty,String reason,String limit) {
        var line=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,new BigDecimal(qty),null,"　0045A　","PCS");
        return new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(line),
            limit==null?"MANUAL":"SUPPLEMENT",reason,limit);
    }

    String returnLeftover(String source,String qty) {
        String line=db.queryForObject("""
            select l.id::text from production_material_issue_line l join production_material_issue i on l.issue_id=i.id
            where i.bill_no=?
            """,String.class,source);
        return no(productionReturns.saveDraft(new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,new BigDecimal(qty),null)))));
    }

    void materialBalance(String net,String consumed) {
        assertThat(db.queryForObject("select issued_qty from production_task_material_snapshot",BigDecimal.class)).isEqualByComparingTo(net);
        assertThat(db.queryForObject("select reconciled_qty from production_task_material_snapshot",BigDecimal.class)).isEqualByComparingTo(consumed);
    }

    ObjectNode weldRequest(String task,String good,String scrap) {
        var body=json.createObjectNode().put("sourceOrderNo",task).put("requestId",UUID.randomUUID().toString());
        body.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W)
            .put("qty",good).put("scrapQty",scrap).put("scrapReason","焊损");
        return body;
    }

    void weldPlan() {
        db.update("update prod_bom set audit_status='AUDITED',enabled=true,is_current=true");
        db.update("insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status) select 'PL',bom_id,product_id,warehouse_id,100,'AUDITED' from production_task");
        db.update("insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no) select id,1,bom_id,product_id,warehouse_id,100,'R','R','B',1 from production_plan");
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty,unit_qty,material_qty,issue_warehouse_id,issue_warehouse_code) select b.id,1,p.id,.3755,.3755,.3755,w.id,w.code from prod_bom b,md_product p,md_warehouse w where p.code='P' and w.code='CK-001'");
        db.update("""
            update production_task t set plan_id=l.plan_id,plan_line_id=l.id,root_task_id=t.id,source_kind='PLAN_ROOT',
                policy_version=2,bom_code_snapshot='B',bom_version_no=1,bom_revision=%s
            from production_plan_line l,prod_bom b where b.id=t.bom_id
            """.formatted(com.bld.erp.production.application.BomIntegrity.REVISION));
    }

    @Autowired com.bld.erp.outsourcing.application.OutsourcingDocumentAppService workshop;

    static final com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget TASK_TARGET=
        new com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "production_task","production_task_material_snapshot","task_id","PRODUCTION","production_task");

    void closeTask(String task) {
        productionWrites.execute("productionTask",task,"CLOSE",json.createObjectNode()
            .put("expectedVersion",db.queryForObject("select version from production_task where bill_no=?",Long.class,task))
            .put("reason","余料已清，短关"),()->lifecycle.closeBill(TASK_TARGET,task,"余料已清，短关"));
    }

    void weldRace(boolean outsourceFirst) throws Exception {
        weighingFixture();
        weldPlan();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        String bill=no(productIns.complete("TASK",null));
        productIns.audit(bill);
        db.update("update md_product set is_subcontract=true,default_warehouse_id=(select id from md_warehouse where code='CK-001'),default_warehouse_code='CK-001' where code='R'");
        Runnable wo=()->workshop.saveWorkOrder(new com.bld.erp.outsourcing.application.OutsourcingDocumentAppService
            .WorkOrderRequest(null,"S","R",ONE,null,null,bill,null,null,"VENDOR_SUPPLIED"));
        Runnable red=()->productionWrites.execute("productIn",bill,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",0).put("requestId",UUID.randomUUID().toString()).put("reason","冲销"),
            ()->productIns.redReverse(bill,new MaterialIssueAppService.RedReverseRequest(null)));
        var first=outsourceFirst?wo:red;
        var second=outsourceFirst?red:wo;
        var ready=new java.util.concurrent.CountDownLatch(1);
        var outcomes=race(()->new TransactionTemplate(productionTx).executeWithoutResult(status->{
            first.run();
            ready.countDown();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
            while(num("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and pg_backend_pid()=any(pg_blocking_pids(pid))")==0) {
                db.queryForList("select pg_stat_clear_snapshot()");
                assertThat(System.nanoTime()).isLessThan(deadline);
            }
        }),()->{
            try { assertThat(ready.await(6,TimeUnit.SECONDS)).isTrue(); } catch(InterruptedException e) {throw new IllegalStateException(e);}
            second.run();
        });
        assertThat(outcomes).containsExactlyInAnyOrder(200,409);
        assertThat(num("select count(*) from outsourcing_work_order")).isEqualTo(outsourceFirst?1:0);
        assertThat(num("select count(*) from production_completion where red_source_bill_id is not null")).isEqualTo(outsourceFirst?0:1);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
    }

    String lossBill(String issue,String amount,boolean stockIn) {
        var line=db.queryForObject("select l.id::text from production_material_issue_line l join production_material_issue h on h.id=l.issue_id where h.bill_no=?",String.class,issue);
        return no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(line,new BigDecimal(amount),"焊损",ZERO,stockIn,stockIn?W:null)))));
    }

    void assertStatus(int expected,Runnable call) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(expected));
    }

    @Autowired BillLifecycleService lifecycle;

    @Test
    void production() {
        productionFixture();
        var first = new MaterialIssueAppService.IssueLineRequest(1, 1, "P", W, ONE, null);
        var second = new MaterialIssueAppService.IssueLineRequest(2, 2, "Q", W, ONE, null);
        var bill = no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null, "TASK", W, null, List.of(first, second))));
        assertThat(facts()).isZero();
        issues.audit(bill);
        balance(9, 0);
        issues.reverse(bill);
        balance(10, 0);
        var shortLine = new MaterialIssueAppService.IssueLineRequest(2, 2, "Q", W, valueOf(11), null);
        var original = db.queryForList("select * from inv_stock_txn order by id");
        unchanged(() -> issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(bill, "TASK", W, null, List.of(first, shortLine))));
        var request = json.<ObjectNode>valueToTree(new MaterialIssueAppService.IssueDraftRequest(bill, "TASK", W, "备注", List.of(first, second)));
        request.put("expectedVersion",num("select version from production_material_issue"));
        request.putNull("issueType");
        productionWrites.execute("materialIssue",null,"SAVE",request,()->{throw new AssertionError();});
        assertThat(str("select remark from production_material_issue")).isEqualTo("备注");
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).isEqualTo(original);
        assertThat(num("select count(*) from inv_stock_txn where trace_quality='EXACT' and source_bill_line_id is not null")).isEqualTo(4);
        issues.audit(bill);
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).containsAll(original).hasSizeGreaterThan(original.size());
        issues.reverse(bill);
        var shortBill = no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null, "TASK", W, null, List.of(first, shortLine))));
        unchanged(() -> issues.audit(shortBill));
        assertThat(str("select distinct status from production_material_issue")).isEqualTo("DRAFT");
    }

    @Test void weldPureScrap() {
        weighingFixture();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        var request=weldRequest("TASK","0","2");
        var line=(ObjectNode)request.at("/lines/0");
        line.put("reworkPendingQty","1");
        assertThatThrownBy(()->productionApi.saveProductInDraft(request)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        line.remove("reworkPendingQty");
        int before=facts();
        String bill=no(productionApi.saveProductInDraft(request));
        productIns.audit(bill);
        materialBalance("37.55","0.751");
        assertThat(facts()).isEqualTo(before);
        assertThat(num("select completed_qty from production_task")).isZero();
        conflict(()->productIns.redReverse(bill,new MaterialIssueAppService.RedReverseRequest(null)));
        productIns.reverse(bill);
        materialBalance("37.55","0");
        assertThat(facts()).isEqualTo(before);
        request.put("billNo",bill).put("expectedVersion",num("select version from production_completion"));
        // Reusing the original create request for an edit must fail before business validation.
        conflict(()->productionApi.saveProductInDraft(request));
        request.put("requestId",UUID.randomUUID().toString());
        line.put("scrapReason","更改历史原因");
        conflict(()->productionApi.saveProductInDraft(request));
        line.put("scrapReason","焊损");
        request.put("requestId",UUID.randomUUID().toString()).put("remark","核对后重存");
        assertThat(no(productionApi.saveProductInDraft(request))).isEqualTo(bill);
        line.put("scrapQty","3");
        request.put("requestId",UUID.randomUUID().toString());
        request.put("billNo",bill).put("expectedVersion",num("select version from production_completion"));
        conflict(()->productionApi.saveProductInDraft(request));
    }

    @Test void weldOutputAndReplenish() throws Exception {
        weighingFixture();
        weldPlan();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        String bill=no(productionApi.saveProductInDraft(weldRequest("TASK","98","2")));
        productIns.audit(bill);
        materialBalance("37.55","37.55");
        assertThat(num("select completed_qty from production_task")).isEqualTo(98);
        assertThat(num("select sum(qty_delta) from inv_stock_txn where source_bill_type='PRODUCTION_COMPLETION'")).isEqualTo(98);
        assertThat(str("select consumption_detail #>> '{materials,0,scrapConsumed}' from production_completion_line")).isEqualTo("0.7510");
        UUID line=UUID.fromString(str("select id::text from production_completion_line"));
        var two=json.createObjectNode().put("expectedVersion",num("select version from production_completion"))
            .put("requestId",UUID.randomUUID().toString()).put("qty","2").put("reason","补产");
        var one=two.deepCopy().put("qty","1").put("requestId",UUID.randomUUID().toString());
        var tx=new TransactionTemplate(productionTx);
        var started=new java.util.concurrent.CountDownLatch(1);
        var outcomes=race(()->tx.executeWithoutResult(status->{
            productionWrites.replenish(bill,line,two);
            started.countDown();
            long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(5);
            while(num("select count(*) from pg_stat_activity where pid<>pg_backend_pid() and pg_backend_pid()=any(pg_blocking_pids(pid))")==0) {
                db.queryForList("select pg_stat_clear_snapshot()");
                assertThat(System.nanoTime()).isLessThan(deadline);
            }
        }),()->{
            try { assertThat(started.await(6,TimeUnit.SECONDS)).isTrue(); } catch(InterruptedException e) {throw new IllegalStateException(e);}
            productionWrites.replenish(bill,line,one);
        });
        assertThat(outcomes).containsExactlyInAnyOrder(200,409);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
        productionWrites.replenish(bill,line,two);
        conflict(()->productionWrites.replenish(bill,line,two.deepCopy().put("qty","1")));
        conflict(()->productionWrites.replenish(bill,line,one.put("expectedVersion",num("select version from production_completion"))));
        assertThat(num("select sum(qty) from production_task where source_kind='SCRAP_REPLENISH' and root_task_id=id and parent_task_id is null")).isEqualTo(2);
        conflict(()->productIns.reverse(bill));
    }

    @Test void weldLossAndBatch() {
        productionFixture();
        db.update("update production_task set department_code='HJ'");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status,product_code_snapshot,product_name_snapshot)
            select 'A',bom_id,product_id,warehouse_id,1,'AUDITED','R','R' from production_task
            """);
        db.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty)
            select t.id,1,p.id,1,1 from production_task t,md_product p where t.bill_no='A' and p.code='P'
            """);
        var issue=issueDraft();
        issues.audit(issue);
        var batch=json.createObjectNode().put("reason","批量关闭");
        var targets=batch.putArray("targets");
        for(var no:List.of("A","TASK")) targets.addObject().put("billNo",no)
            .put("expectedVersion",db.queryForObject("select version from production_task where bill_no=?",Long.class,no));
        conflict(()->productionWrites.batch("productionTask","CLOSE",batch,no->lifecycle.closeBill(TASK_TARGET,no,"批量关闭")));
        assertThat(num("select count(*) from production_task where close_status='CLOSED'")).isZero();
        var lines=new ArrayList<MaterialScrapAppService.ScrapLineRequest>();
        for(int n:List.of(1,2)) lines.add(new MaterialScrapAppService.ScrapLineRequest(
            str("select id::text from production_material_issue_line where line_no="+n),ONE,"损失",ZERO,false,null));
        int before=facts();
        var loss=no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(
            null,issue,LocalDate.now(),"PRODUCTION_SCRAP",lines)));
        productionScraps.audit(loss);
        assertThat(facts()).isEqualTo(before);
        conflict(()->productIns.complete("TASK",null));
        assertThatThrownBy(()->productionWrites.replenish(loss,UUID.fromString(str("select id::text from production_material_scrap_line limit 1")),
            json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0).put("reason","补产").put("qty","1")))
            .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(404));
        closeTask("TASK");
        assertThat(str("select close_status from production_task where bill_no='TASK'")).isEqualTo("CLOSED");
        conflict(()->productionScraps.reverse(loss));
    }

    @Test void weldSourceQuotaAndSecondGeneration() {
        weighingFixture();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        String bill=no(productionApi.saveProductInDraft(weldRequest("TASK","98","2")));
        productIns.audit(bill);
        UUID line=UUID.fromString(str("select id::text from production_completion_line"));
        var body=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0)
            .put("reason","补产").put("qty","2");
        conflict(()->productionWrites.replenish(bill,line,body));
        weldPlan();
        for (String state:List.of("line_close_status='CLOSED'","line_frozen_status='FROZEN'")) {
            db.update("update production_plan_line set "+state);
            conflict(()->productionWrites.replenish(bill,line,body));
            db.update("update production_plan_line set line_close_status='OPEN',line_frozen_status='NORMAL'");
        }
        db.update("update md_warehouse set enabled=false where code=?",W);
        conflict(()->productionWrites.replenish(bill,line,body));
        db.update("update md_warehouse set enabled=true where code=?",W);
        assertThat(db.update("update md_production_department set enabled=false where code='CY'")).isOne();
        conflict(()->productionWrites.replenish(bill,line,body));
        db.update("update md_production_department set enabled=true where code='CY'");
        var draft=no(productionWrites.replenish(bill,line,body));
        var origin=(Map<?,?>)productionTasks.taskDetail("TASK").get("document");
        assertThat(origin.get("goodQty")).isEqualTo("98");
        assertThat(origin.get("scrapQty")).isEqualTo("2");
        assertThat(origin.get("processedQty")).isEqualTo("100");
        assertThat(origin.get("reportableRemaining")).isEqualTo("0");
        assertThat(origin.get("pendingReplenishQty")).isEqualTo("0");
        assertThat(((Map<?,?>)productionTasks.taskDetail(draft).get("document")).get("sourceScrapCompletionBillNo")).isEqualTo(bill);
        conflict(()->closeTask("TASK"));
        var authorization = new com.bld.erp.shared.application.BillLifecycleService.VoidRequest("作废",user,"test");
        lifecycle.withBatchAuthorization(authorization, () ->
            productionWrites.execute("productionTask",draft,"VOID",json.createObjectNode().put("expectedVersion",0).put("reason","作废"),
                ()->lifecycle.voidBill(TASK_TARGET,draft,authorization)));
        assertThat(num("select version from production_completion")).isEqualTo(2);
        var child=no(productionWrites.replenish(bill,line,body.put("expectedVersion",2).put("requestId",UUID.randomUUID().toString())));
        productionTasks.auditTask(child);
        issues.audit(no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,child,W,null,
            List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,new BigDecimal("0.7510"),null))))));
        String second=no(productionApi.saveProductInDraft(weldRequest(child,"0","2")));
        productIns.audit(second);
        UUID childLine=db.queryForObject("select l.id from production_completion_line l join production_completion c on c.id=l.completion_id where c.bill_no=?",UUID.class,second);
        productionWrites.replenish(second,childLine,body.put("expectedVersion",0).put("requestId",UUID.randomUUID().toString()));
        assertThat(num("select count(*) from production_task where source_kind='SCRAP_REPLENISH' and status<>'VOID'")).isEqualTo(2);
        closeTask("TASK");
        conflict(()->productionWrites.replenish(bill,line,body.put("expectedVersion",3).put("requestId",UUID.randomUUID().toString())));
    }

    @Test void weldLossNeverOffsetsAnotherMaterial() {
        productionFixture();
        db.update("update production_task set department_code='HJ',qty=2");
        db.update("update production_task_material_snapshot set required_qty=2,unit_qty=1");
        var issue=issueDraft();
        issues.audit(issue);
        var extra=no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,
            List.of(new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null)))));
        issues.audit(extra);
        var loss=no(productionScraps.saveDraft(new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),
            "PRODUCTION_SCRAP",List.of(new MaterialScrapAppService.ScrapLineRequest(
                str("select id::text from production_material_issue_line where line_no=1"),ONE,"独立损失",ZERO,false,null)))));
        productionScraps.audit(loss);
        conflict(()->productIns.complete("TASK",new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null)));
        conflict(()->closeTask("TASK"));
        conflict(()->productionReturns.preview(issue));
        productionScraps.reverse(loss);
        productIns.audit(no(productIns.complete("TASK",null)));
        assertThat(num("select completed_qty from production_task")).isOne();
    }

    @Test void weldOutsourceFirst() throws Exception { weldRace(true); }

    @Test void weldRedFirst() throws Exception { weldRace(false); }

    @Test void weldExactFloorAndPureReturn() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        var issue=no(issues.saveDraft(weighing("1",null,null)));
        issues.audit(issue);
        for (var bad:List.of("\u2060","\u0007","焊损\u202e")) {
            var request=weldRequest("TASK","0","1");
            ((ObjectNode)request.at("/lines/0")).put("scrapReason",bad);
            assertThatThrownBy(()->productionApi.saveProductInDraft(request)).isInstanceOfSatisfying(ResponseStatusException.class,
                e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        productIns.audit(no(productionApi.saveProductInDraft(weldRequest("TASK","0","1"))));
        var preview=json.valueToTree(productionReturns.preview(issue));
        assertThat(preview.at("/lines/0/remainingQty").decimalValue()).isEqualByComparingTo("0.6666");
        conflict(()->returnLeftover(issue,"0.6667"));
        var loss=lossBill(issue,"0.6667",false);
        conflict(()->productionScraps.audit(loss));
        assertThat(str("select status from production_material_scrap")).isEqualTo("DRAFT");
    }

    @Test void weldFifoLoss() {
        weighingFixture();
        db.update("update production_task set qty=2");
        db.update("update production_task_material_snapshot set required_qty=2");
        var first=no(issues.saveDraft(weighing("2",null,null)));
        issues.audit(first);
        productionReturns.audit(returnLeftover(first,"0.5"));
        var second=no(issues.saveDraft(weighing("1","损耗补领","0.5")));
        issues.audit(second);
        var loss=lossBill(second,"1",true);
        productionScraps.audit(loss);
        productionScraps.stockIn(loss);
        var good=weldRequest("TASK","1","0");
        ((ObjectNode)good.at("/lines/0")).remove("scrapReason");
        productIns.audit(no(productionApi.saveProductInDraft(good)));
        productionReturns.audit(returnLeftover(first,"0.5"));
        closeTask("TASK");
        conflict(()->productionScraps.reverseStockIn(loss));
    }

    @Test void weldThirdsAndAuditRollback() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        var issue=no(issues.saveDraft(weighing("1",null,null)));
        issues.audit(issue);
        String bill=no(productionApi.saveProductInDraft(weldRequest("TASK","1","1")));
        var before=productionState();
        try {
            org.mockito.Mockito.doAnswer(invocation->{
                invocation.callRealMethod();
                throw new IllegalStateException("weld posting failure");
            }).when(pipeline).post(org.mockito.ArgumentMatchers.any());
            assertThatThrownBy(()->productIns.audit(bill)).isInstanceOf(IllegalStateException.class).hasMessage("weld posting failure");
        } finally { org.mockito.Mockito.reset(pipeline); }
        assertThat(productionState()).isEqualTo(before);
        try {
            org.mockito.Mockito.doAnswer(invocation->{
                var cmd=invocation.getArgument(0,com.bld.erp.shared.application.OperationLogCommand.class);
                var id=invocation.callRealMethod();
                if (cmd.action().equals("CMD_AUDIT")) throw new IllegalStateException("weld failure");
                return id;
            }).when(productionLogs).logCurrent(org.mockito.ArgumentMatchers.any());
            assertThatThrownBy(()->productionApi.auditCompletion(bill,json.createObjectNode().put("expectedVersion",0)))
                .isInstanceOf(IllegalStateException.class).hasMessage("weld failure");
        } finally { org.mockito.Mockito.reset(productionLogs); }
        assertThat(productionState()).isEqualTo(before);
        productIns.audit(bill);
        materialBalance("1","0.6667");
        assertThat(str("select consumption_detail #>> '{materials,0,scrapConsumed}' from production_completion_line")).isEqualTo("0.3334");
        conflict(()->returnLeftover(issue,"0.3334"));
        productIns.audit(no(productIns.complete("TASK",null)));
        materialBalance("1","1");
    }

    @Test void weighedConsumptionAndReturnFloor() throws Exception {
        weighingFixture();
        String issue=no(issues.saveDraft(weighing("40","整板称重","2.45")));
        issues.audit(issue);
        var issued=json.valueToTree(issues.detail(issue));
        assertThat(issued.at("/lines/0/heatLotNo").asText()).isEqualTo("0045A");
        assertThat(issued.at("/document/supplementReason").asText()).isEqualTo("整板称重");
        assertThat(issued.at("/document/issueType").asText()).isEqualTo("SUPPLEMENT");
        var complete=no(productIns.complete("TASK",new com.bld.erp.production.application.ProductInAppService.CompleteRequest(
            null,valueOf(100),null," 009M ")));
        productIns.audit(complete);
        assertThat(json.valueToTree(productIns.detail(complete)).at("/document/moldNo").asText()).isEqualTo("009M");
        assertThat(str("select consumption_detail #>> '{materials,0,consumedQty}' from production_completion_line")).isEqualTo("37.5500");
        assertThat(str("select jsonb_typeof(consumption_detail #> '{materials,0,consumedQty}') from production_completion_line")).isEqualTo("string");
        materialBalance("40","37.55");
        var detail=json.readTree(str("select consumption_detail::text from production_completion_line"));
        for (String key:List.of("taskQty","before","after")) assertThat(detail.path(key).isTextual()).isTrue();
        for (String key:List.of("requiredQty","consumedQty")) assertThat(detail.at("/materials/0/"+key).isTextual()).isTrue();
        var returned=returnLeftover(issue,"2.45");
        productionReturns.audit(returned);
        materialBalance("37.55","37.55");
        conflict(()->returnLeftover(issue,"0.01"));
        conflict(()->issues.saveDraft(weighing("2.46",null,null)));
        var again=no(issues.saveDraft(weighing("2.45",null,null)));
        issues.audit(again);
        materialBalance("40","37.55");
        conflict(()->returnLeftover(issue,"0.01"));
        assertThat(productionReturns.preview(again)).containsKey("lines");
        conflict(()->productionReturns.reverse(returned));
        var original=db.queryForList("select * from inv_stock_txn order by id");
        productIns.reverse(complete);
        var cleared=json.createObjectNode().put("billNo",complete).put("sourceOrderNo","TASK")
            .put("expectedVersion",num("select version from production_completion")).putNull("moldNo");
        cleared.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W).put("qty","100");
        conflict(()->productionApi.saveProductInDraft(cleared));
        materialBalance("40","0");
        productIns.audit(complete);
        var red=no(productIns.redReverse(complete,new MaterialIssueAppService.RedReverseRequest(null)));
        productIns.audit(red);
        materialBalance("40","0");
        productIns.reverse(red);
        materialBalance("40","37.55");
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).containsAll(original).hasSizeGreaterThan(original.size());
        assertListField("product-in-form-list","header","moldNo","009M",2);
    }

    @Test void partialConsumptionCarriesRoundingAfterEarlierReversal() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        issues.audit(no(issues.saveDraft(weighing("1",null,null))));
        var one=new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null);
        String historical=no(productIns.complete("TASK",one));
        productIns.audit(historical);
        db.update("update production_completion_line set consumption_detail=null");
        db.update("update production_task_material_snapshot set reconciled_qty=0");
        productIns.audit(no(productIns.redReverse(historical,new MaterialIssueAppService.RedReverseRequest(null))));
        materialBalance("1","0");
        for (var bad:List.of("A".repeat(129),"A\u200bB","A\u202eB","A\ufeffB"))
            assertStatus(400,()->productIns.complete("TASK",new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null,bad)));
        String first=no(productIns.complete("TASK",one));
        productIns.audit(first);
        materialBalance("1","0.3333");
        productIns.audit(no(productIns.complete("TASK",one)));
        materialBalance("1","0.6667");
        productIns.reverse(first);
        materialBalance("1","0.3334");
        productIns.audit(no(productIns.complete("TASK",null)));
        materialBalance("1","1");
    }

    @Test void negativeLegacyCompletionRejectsAudit() {
        weighingFixture();
        issues.audit(no(issues.saveDraft(weighing("37.55",null,null))));
        var one=new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null);
        var original=no(productIns.complete("TASK",one));
        productIns.audit(original);
        productIns.audit(no(productIns.redReverse(original,new MaterialIssueAppService.RedReverseRequest(null))));
        // Simulate missing detail only on the historical red line.
        assertThat(db.update("update production_completion_line set consumption_detail=null where qty<0")).isOne();
        assertThat(num("select sum(qty) from production_completion_line where consumption_detail is null")).isEqualTo(-1);
        var next=no(productIns.complete("TASK",one));
        int before=facts();
        assertThatThrownBy(()->productIns.audit(next)).isInstanceOfSatisfying(ResponseStatusException.class,e->{
            assertThat(e.getStatusCode().value()).isEqualTo(409);
            assertThat(e.getReason()).isEqualTo("历史完工核销记录状态不合法");
        });
        assertThat(facts()).isEqualTo(before);
        materialBalance("37.55","0");
    }

    @Test void identifierLimitCountsCodePoints() {
        weighingFixture();
        String atLimit="🧱".repeat(128);
        var line=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,valueOf(40),null,atLimit,"PCS");
        var draft=new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(line),"SUPPLEMENT","称重","2.45");
        var tooLong=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString());
        ((ObjectNode)tooLong.at("/lines/0")).put("heatLotNo",atLimit+"🧱");
        assertStatus(400,()->productionApi.saveIssueDraft(tooLong));
        issues.audit(no(issues.saveDraft(draft)));
        assertThat(str("select heat_lot_no from production_material_issue_line")).isEqualTo(atLimit);
        assertStatus(400,()->productIns.complete("TASK",
            new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null,atLimit+"🧱")));
        productIns.complete("TASK",new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null,atLimit));
        assertThat(str("select mold_no from production_completion")).isEqualTo(atLimit);
    }

    @Test void positiveLegacyConsumptionIsNotChargedTwice() {
        weighingFixture();
        db.update("update production_task set qty=3");
        db.update("update production_task_material_snapshot set required_qty=1");
        issues.audit(no(issues.saveDraft(weighing("1",null,null))));
        var one=new com.bld.erp.production.application.ProductInAppService.CompleteRequest(null,ONE,null);
        productIns.audit(no(productIns.complete("TASK",one)));
        db.update("update production_completion_line set consumption_detail=null");
        db.update("update production_task_material_snapshot set reconciled_qty=0");
        String second=no(productIns.complete("TASK",one));
        productIns.audit(second);
        materialBalance("1","0.3334");
        productIns.audit(no(productIns.complete("TASK",one)));
        materialBalance("1","0.6667");
        productIns.reverse(second);
        productIns.audit(second);
        materialBalance("1","0.6667");
    }

    @Test void approvedSupplementIsSymmetric() {
        weighingFixture();
        String manual=no(issues.saveDraft(weighing("37.55",null,null)));
        issues.audit(manual);
        var extra=no(issues.saveDraft(weighing("2.45","整板称重","2.45")));
        issues.audit(extra);
        materialBalance("40","0");
        conflict(()->productionApi.redReverseIssue(extra,json.createObjectNode().put("qty","1")));
        issues.reverse(extra);
        for (String key:List.of("issueType","supplementReason","approvedSupplementLimit")) {
            var edit=json.createObjectNode().put("billNo",extra).put("sourceOrderNo","TASK")
                .put("expectedVersion",num("select version from production_material_issue where issue_type='SUPPLEMENT'")).putNull(key);
            edit.putArray("lines").addObject().put("productCode","P").put("warehouseCode",W).put("qty","2.45");
            conflict(()->productionApi.saveIssueDraft(edit));
        }
        conflict(()->issues.saveDraft(weighing("0.01",null,null)));
        issues.audit(extra);
        String red=no(issues.redReverse(extra,new MaterialIssueAppService.RedReverseRequest(null)));
        issues.audit(red);
        materialBalance("37.55","0");
        conflict(()->issues.saveDraft(weighing("0.01",null,null)));
        issues.reverse(red);
        materialBalance("40","0");
    }

    @Test void supplementAuditRace() throws Exception {
        weighingFixture();
        var a=no(issues.saveDraft(weighing("40","甲","2.45")));
        var b=no(issues.saveDraft(weighing("40","乙","2.45")));
        productionContenders(()->issues.audit(a),()->issues.audit(b));
        materialBalance("40","0");
        assertThat(facts()).isOne();
    }

    @Test void weighingInputGuards() {
        weighingFixture();
        for (String reason:List.of(" ","\u200b　","甲\u0001乙","甲".repeat(1001)))
            assertStatus(400,()->issues.saveDraft(weighing("40",reason,"2.45")));
        for (String limit:List.of("0","-1","1e3","2.45001","100000000000000"))
            assertStatus(400,()->issues.saveDraft(weighing("40","称重",limit)));
        var draft=weighing("40","称重","2.45");
        var line=draft.lines().getFirst();
        for (var lines:List.of(List.of(line,new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null)),
                List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P","INVALID",ONE,null)),
                List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"Q",W,ONE,null,null,"PCS")),
                List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null,null,"kg"))))
            assertStatus(400,()->issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,lines,
                "SUPPLEMENT","称重","2.45")));
        var otherWarehouse=new MaterialIssueAppService.IssueLineRequest(1,1,"P","CK-002",ONE,null,null,"PCS");
        assertStatus(409,()->issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,
            List.of(otherWarehouse),"SUPPLEMENT","称重","2.45")));
        conflict(()->issues.saveDraft(weighing("40","称重","2.44")));
        var body=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString()).put("expectedVersion",0);
        body.put("issueType"," backFLUSH ");
        for (Runnable action:List.<Runnable>of(()->productionApi.issue("TASK",body),()->productionApi.saveIssueDraft(body),
            ()->productionApi.auditIssue("ISSUE",body),()->productionApi.materialIssuePreview("TASK",Map.of("issueType"," Backflush ")),
            ()->productionApi.materialIssuePreview("TASK",Map.of("backflushCompletionId","1"))))
            assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        body.put("issueType","SUPPLEMENT").put("approvedSupplementLimit",2.45);
        assertThatThrownBy(()->productionApi.saveIssueDraft(body)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        body.put("approvedSupplementLimit","2.45");
        when(session.currentRoleCode()).thenReturn("NO_AUDIT");
        assertThatThrownBy(()->productionApi.issue("TASK",body)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(403));
        assertThat(num("select count(*) from production_material_issue")).isZero();
        assertThat(facts()).isZero();
    }

    @Test void supplementPermissionAndIdentifiers() {
        weighingFixture();
        var body=json.<ObjectNode>valueToTree(weighing("40","称重","2.45")).put("requestId",UUID.randomUUID().toString());
        for (var bad:List.of("A".repeat(129),"A\u200bB","A\u202eB","A\ufeffB")) {
            ((ObjectNode)body.at("/lines/0")).put("heatLotNo",bad);
            assertStatus(400,()->productionApi.saveIssueDraft(body));
        }
        ((ObjectNode)body.at("/lines/0")).put("heatLotNo","00123");
        var existing=no(issues.saveDraft(weighing("40","称重","2.45")));
        when(session.currentRoleCode()).thenReturn("NO_AUDIT");
        assertStatus(403,()->productionApi.saveIssueDraft(body));
        body.put("issueType"," MANUAL ").remove(List.of("approvedSupplementLimit","supplementReason"));
        ((ObjectNode)body.at("/lines/0")).put("qty","1");
        assertStatus(403,()->productionApi.saveIssueDraft(body.deepCopy().putNull("approvedSupplementLimit")));
        assertStatus(403,()->productionApi.saveIssueDraft(body.deepCopy().putNull("supplementReason")));
        var update=body.deepCopy().put("billNo",existing).put("expectedVersion",0);
        assertStatus(403,()->productionApi.saveIssueDraft(update));
        assertThat(num("select count(*) from production_material_issue")).isOne();
        productionApi.saveIssueDraft(body);
        assertThat(num("select count(*) from production_material_issue where issue_type='MANUAL'")).isOne();
        assertThat(facts()).isZero();
    }
}
