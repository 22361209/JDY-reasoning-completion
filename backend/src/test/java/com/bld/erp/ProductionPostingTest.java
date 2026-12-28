package com.bld.erp;

import com.fasterxml.jackson.databind.node.*;
import com.bld.erp.production.application.MaterialIssueAppService;
import com.bld.erp.production.application.MaterialReturnAppService;
import com.bld.erp.production.application.MaterialScrapAppService;
import com.bld.erp.production.application.ProductionTaskAppService;
import com.bld.erp.shared.application.BillLifecycleService;
import com.bld.erp.system.application.list.ListQueryRequest;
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

class ProductionPostingTest extends RebuildFixture {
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

    void retainFacts(String type,String table,String number,ObjectNode request,Runnable reAudit) {
        var sql="select * from inv_stock_txn where source_bill_id=(select id from "+table+" where bill_no=?) order by id";
        var original=db.queryForList(sql,number);
        assertThat(original).isNotEmpty().allMatch(row->"EXACT".equals(row.get("trace_quality")));
        request.put("expectedVersion",db.queryForObject("select version from "+table+" where bill_no=?",Long.class,number))
            .put("billNo",number).put("remark","原凭证留存");
        productionWrites.execute(type,null,"SAVE",request,()->{throw new AssertionError("history rebuilt");});
        assertThat(db.queryForList(sql,number)).isEqualTo(original);
        reAudit.run();
        assertThat(db.queryForList(sql,number)).containsAll(original).hasSizeGreaterThan(original.size());
    }

    void redIssue(String source) {
        var red=no(productionWrites.execute("materialIssue",source,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",num("select version from production_material_issue where red_source_bill_id is null"))
            .put("requestId",UUID.randomUUID().toString()).put("reason","冲销"),
            ()->issues.redReverse(source,new MaterialIssueAppService.RedReverseRequest(null))));
        productionWrites.execute("materialIssue",red,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->issues.audit(red));
    }

    @Autowired BillLifecycleService lifecycle;

    @Test void lotAggregationAndCsv() throws Exception {
        productionFixture();
        db.update("""
            insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty,product_code_snapshot,product_name_snapshot)
            select task_id,3,product_id,1,1,'P','P' from production_task_material_snapshot where line_no=1
            """);
        var lines=List.of(new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null,"0045A","PCS"),
            new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null,"=1+1","PCS"),
            new MaterialIssueAppService.IssueLineRequest(3,3,"P",W,ONE,null,"0045A","PCS"));
        issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,lines));
        assertListField("material-issue-form-list","header","heatLotNo","0045A、=1+1",1);
        assertListField("material-issue-form-list","detail","heatLotNo","0045A",2);
        assertListField("material-issue-form-list","detail","heatLotNo","=1+1",1);
        for (var lot:List.of("00123","01E2","01-02","+00123","-00123","=00123","@00123")) {
            db.update("update production_material_issue_line set heat_lot_no=?",lot);
            assertListField("material-issue-form-list","header","heatLotNo",lot,1);
        }
        issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,lines));
        for (int page:List.of(1,2)) {
            var result=lists.query(new ListQueryRequest("material-issue-form-list","","",page,1,"header","","","","","","","","","","","",false),provider);
            assertThat(result.total()).isEqualTo(2);
            assertThat(result.rows()).hasSize(1);
        }
    }

    @Test void taskBomReferenceKeepsHistoricalCode() {
        productionFixture();
        db.update("update production_task set bom_code_snapshot='B'");
        db.update("update prod_bom set code='RENAMED'");
        var product = (Map<?,?>) productionTasks.taskDetail("TASK").get("productInfo");
        assertThat(product.get("bomCode")).isEqualTo("B");
        assertThat(product.get("currentBomCode")).isEqualTo("RENAMED");
        db.update("update production_task set bom_code_snapshot=null");
        assertThat(((Map<?,?>)productionTasks.taskDetail("TASK").get("productInfo")).get("bomCode")).isEqualTo("历史未留存");
        db.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty,status)
            select 'HIST',bom_id,product_id,warehouse_id,1,'AUDITED' from production_task
            """);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,1,bom_id,product_id,warehouse_id,1,'R','R','B',1 from production_plan
            """);
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty) select b.id,1,p.id,1 from prod_bom b,md_product p where p.code='P'");
        assertThat(productionTasks.planDetail("HIST").get("lines").toString()).contains("bomCode=B","currentBomCode=RENAMED");
        assertThat(com.bld.erp.production.application.ProductionKitQuery.rows(db,"HIST",false).getFirst()).containsEntry("bomCode","B");
    }

    @Test void productionRequestsRace() throws Exception {
        productionFixture();
        var gate=new CyclicBarrier(2);
        var pids=ConcurrentHashMap.<Integer>newKeySet();
        var requestId=UUID.randomUUID().toString();
        var tx=new TransactionTemplate(productionTx);
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        java.util.function.Function<String,ObjectNode> payload=remark -> json.<ObjectNode>valueToTree(
            new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,remark,List.of(first,second))).put("requestId",requestId);
        java.util.function.Function<String,Runnable> contender=remark -> () -> tx.executeWithoutResult(status -> {
            pids.add(num("select pg_backend_pid()"));
            try { gate.await(5,TimeUnit.SECONDS); } catch(Exception e) { throw new IllegalStateException(e); }
            var body=payload.apply(remark);
            productionWrites.execute("materialIssue",null,"SAVE",body,
                ()->issues.saveDraft(productionWrites.parse(body,MaterialIssueAppService.IssueDraftRequest.class)));
        });
        assertThat(race(contender.apply("一"),contender.apply("二"))).containsExactlyInAnyOrder(200,409);
        assertThat(pids).hasSize(2);
        assertThat(num("select deadlocks from pg_stat_database where datname=current_database()")).isZero();
        var body=payload.apply(str("select remark from production_material_issue"));
        var replay=productionWrites.execute("materialIssue",null,"SAVE",body,()->{throw new AssertionError();});
        String assigned=str("select bill_no from production_material_issue");
        assertThat(no(replay)).isEqualTo(assigned);
        conflict(()->productionWrites.execute("materialIssue",null,"SAVE",
            payload.apply("冲突").put("billNo",assigned).put("requestId",UUID.randomUUID().toString()),Map::of));
        assertThat(num("select count(*) from production_material_issue")).isOne();
        assertThat(num("select count(*) from sys_operation_log where action_code='CMD_SAVE'")).isOne();
        for (var input:List.of(json.createObjectNode(),json.createObjectNode().put("expectedVersion",-1))) {
            assertThatThrownBy(()->productionWrites.execute("materialIssue",assigned,"AUDIT",input,Map::of))
                .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
        conflict(()->productionWrites.execute("materialIssue",assigned,"AUDIT",body.put("expectedVersion",99),Map::of));
    }

    @Test void productionPostingBoundaries() {
        productionFixture();
        String insert="""
            INSERT INTO inv_stock_txn(txn_type,source_bill_type,source_bill_id,source_bill_line_id,product_id,warehouse_id,
                qty_delta,trace_quality,posting_action,unit_cost,amount)
            SELECT 'S1',?,id,gen_random_uuid(),product_id,warehouse_id,1,'EXACT','AUDIT',?,? FROM production_task
            """;
        db.update(insert,"TEST",null,0);
        for (String type:List.of(" production_material_issue:x","PRODUCTION_MATERIAL_RETURN","production_material_scrap",
                "PRODUCTION_COMPLETION","purchase_in","purchase_return")) {
            assertThatThrownBy(()->db.update(insert,type,1,0)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThatThrownBy(()->db.update(insert,type,null,1)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
            assertThatThrownBy(()->db.update("update inv_stock_txn set source_bill_type=?",type))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        assertThat(str("select source_bill_type from inv_stock_txn")).isEqualTo("TEST");
        assertThat(str("select has_table_privilege(current_user,'inv_stock_txn','TRUNCATE')::text")).isEqualTo("false");
    }

    @Test void productionHistoryReferences() {
        productionFixture();
        db.update("insert into prod_bom_line(bom_id,line_no,material_id,qty) select b.id,1,p.id,1 from prod_bom b,md_product p where p.code='P'");
        db.update("insert into outsourcing_work_order(bill_no,supplier_id) select 'O',id from md_supplier where code='S'");
        db.update("""
            insert into outsourcing_work_order_component(work_order_id,line_no,product_id,required_qty,source_bom_line_id)
            select h.id,1,b.material_id,1,b.id from outsourcing_work_order h,prod_bom_line b
            """);
        db.update("delete from production_task_material_snapshot");
        db.update("delete from production_task");
        for (String sql:List.of("delete from prod_bom_line","delete from prod_bom"))
            assertThatThrownBy(()->db.update(sql)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class)
                .hasMessageContaining("Production history referenced");
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty)
            select 'PARENT',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'
            """);
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,parent_task_id,source_kind,source_level,source_bom_line_id)
            select 'CHILD',t.bom_id,t.product_id,t.warehouse_id,1,t.id,'BOM_CHILD',1,l.id from production_task t,prod_bom_line l
            """);
        assertThatThrownBy(()->db.update("delete from production_task where bill_no='PARENT'"))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class).hasMessageContaining("Production history referenced");
    }

    @Test void inheritedSnapshotsCannotBeFabricated() {
        productionFixture();
        var issue=issueDraft();
        issues.audit(issue);
        db.update("update production_material_issue_line set product_name_snapshot='  ' where line_no=1");
        var line=str("select id::text from production_material_issue_line where line_no=1");
        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,ONE,null)));
        conflict(()->productionReturns.saveDraft(draft));
        db.update("update production_material_issue_line set product_name_snapshot='原名',product_code_snapshot=null where line_no=1");
        conflict(()->productionReturns.saveDraft(draft));
        db.update("update production_material_issue_line set product_code_snapshot='P',warehouse_code_snapshot=null where line_no=1");
        conflict(()->productionReturns.saveDraft(draft));
        assertThat(num("select count(*) from production_material_return")).isZero();
    }

    @Test void previewUsesActiveWarehouseWithoutFillingLegacyCode() {
        productionFixture();
        db.update("update production_task_material_snapshot set issue_warehouse_id=(select warehouse_id from production_task),issue_warehouse_code_snapshot=null");
        assertThat(issues.previewFromTask("TASK").get("lines").toString()).contains("warehouseName").doesNotContain("activeWarehouseCode");
        for (var change:List.of("enabled=false","enabled=true,audit_status='DRAFT'")) {
            db.update("update md_warehouse set "+change+" where code='CK-001'");
            assertThatThrownBy(()->issues.previewFromTask("TASK")).isInstanceOfSatisfying(ResponseStatusException.class,
                e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
    }

    @Test void sameBomRevisionSurvivesSnapshotRestore() {
        productionFixture();
        db.update("update prod_bom set enabled=true,is_current=true,audit_status='AUDITED'");
        db.update("update production_task set status='DRAFT',bom_code_snapshot='B',bom_version_no=(select version_no from prod_bom),bom_revision='previous'");
        String revision=str("select "+com.bld.erp.production.application.BomIntegrity.REVISION+" from prod_bom b");
        var body=json.createObjectNode().put("billNo","TASK").put("expectedVersion",0).put("bomCode","B")
            .put("expectedBomId",str("select id::text from prod_bom")).put("expectedBomVersion",str("select version_no::text from prod_bom"))
            .put("expectedBomRevision",revision).put("warehouseCode",W).put("qty","1").put("productLineRemark","保留冻结修订");
        var task=productionWrites.parse(body,com.bld.erp.production.application.ProductionTaskAppService.TaskRequest.class);
        conflict(()->productionWrites.execute("productionTask","TASK","SAVE",body,()->productionTasks.createTask(task)));
        body.put("expectedBomRevision","previous");
        var result=productionWrites.execute("productionTask","TASK","SAVE",body,()->productionTasks.createTask(task));
        assertThat(str("select product_line_remark_snapshot from production_task")).isEqualTo("保留冻结修订");
        assertThat(str("select bom_revision from production_task")).isEqualTo("previous");
        assertThat(result).containsEntry("auditorName","");
    }

    @Test void inheritedWarehouseAndReturnReceipt() {
        productionFixture();
        db.update("insert into md_production_department(code,name,audit_status) values ('S1','一车间','AUDITED')");
        db.update("update production_task set department_code='S1'");
        var issue=issueDraft();
        issues.audit(issue);
        db.update("update production_material_issue set workshop_name_snapshot='旧车间',workshop_snapshot_origin='CAPTURED'");
        db.update("update production_material_issue_line set warehouse_name_snapshot='旧名称'");
        db.update("update md_warehouse set code='NEW',name='新名称' where code='CK-001'");
        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,List.of(
            new MaterialReturnAppService.ReturnLineRequest(str("select id::text from production_material_issue_line where line_no=1"),"P",W,ONE,null)));
        var body=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString());
        var receipt=productionWrites.execute("materialReturn",null,"SAVE",body,()->productionReturns.saveDraft(draft));
        assertThat(receipt).containsEntry("department","旧车间").containsEntry("customer","旧车间");
        assertThat(productionWrites.execute("materialReturn",null,"SAVE",body,()->{throw new AssertionError();}))
            .containsEntry("department","旧车间").containsEntry("customer","旧车间");
        assertThat(str("select warehouse_code_snapshot||warehouse_name_snapshot from production_material_return_line")).isEqualTo(W+"旧名称");
    }

    @Test void inheritedScrapWarehouseAfterRename() {
        productionFixture();
        db.update("insert into md_production_department(code,name,audit_status) values ('S1','一车间','AUDITED')");
        db.update("update production_task set department_code='S1'");
        var issue=issueDraft();
        issues.audit(issue);
        db.update("update production_material_issue set workshop_name_snapshot='旧车间',workshop_snapshot_origin='CAPTURED'");
        db.update("update production_material_issue_line set warehouse_name_snapshot='旧名称'");
        db.update("update md_warehouse set code='NEW',name='新名称' where code='CK-001'");
        var scrap=new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(str("select id::text from production_material_issue_line where line_no=2"),ONE,"报废",BigDecimal.ZERO,false,null)));
        productionWrites.execute("materialScrap",null,"SAVE",json.<ObjectNode>valueToTree(scrap).put("requestId",UUID.randomUUID().toString()),
            ()->productionScraps.saveDraft(scrap));
        assertThat(str("select source_warehouse_code_snapshot||source_warehouse_name_snapshot from production_material_scrap_line")).isEqualTo(W+"旧名称");
    }

    @Test void returnHistory() {
        productionFixture();
        var issue=issueDraft();
        issues.audit(issue);
        var line=str("select id::text from production_material_issue_line where line_no=1");
        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,issue,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,ONE,null)));
        var bill=no(productionReturns.saveDraft(draft));
        productionReturns.audit(bill);
        conflict(()->productionReturns.audit(bill));
        productionReturns.reverse(bill);
        retainFacts("materialReturn","production_material_return",bill,json.valueToTree(draft),()->productionReturns.audit(bill));
    }

    @Test void scrapHistory() {
        productionFixture();
        db.update("insert into md_production_department(code,name,audit_status) values ('S1','一车间','AUDITED')");
        db.update("update production_task set department_code='S1'");
        var issue=issueDraft();
        issues.audit(issue);
        var draft=new MaterialScrapAppService.ScrapDraftRequest(null,issue,LocalDate.now(),"PRODUCTION_SCRAP",
            List.of(new MaterialScrapAppService.ScrapLineRequest(str("select id::text from production_material_issue_line where line_no=1"),ONE,"报废",BigDecimal.ZERO,true,W),
                new MaterialScrapAppService.ScrapLineRequest(str("select id::text from production_material_issue_line where line_no=2"),ONE,"报废",BigDecimal.ZERO,false,null)));
        var bill=no(productionScraps.saveDraft(draft));
        productionScraps.audit(bill);
        productionScraps.stockIn(bill);
        assertThatThrownBy(()->db.update("""
            insert into inv_stock_txn(txn_type,source_bill_type,source_bill_id,source_bill_line_id,product_id,warehouse_id,
                qty_delta,trace_quality,posting_action,amount)
            select 'S1','PRODUCTION_MATERIAL_SCRAP',scrap_id,id,product_id,source_warehouse_id,scrap_qty,'EXACT','AUDIT',0
            from production_material_scrap_line where not is_stock_in
            """)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        productionScraps.reverseStockIn(bill);
        productionScraps.reverse(bill);
        retainFacts("materialScrap","production_material_scrap",bill,json.valueToTree(draft),()->{
            productionScraps.audit(bill);
            productionScraps.stockIn(bill);
        });
    }

    @Test void productionPostingMutationGuard() {
        productionFixture();
        var bill=issueDraft();
        issues.audit(bill);
        var original=db.queryForList("select * from inv_stock_txn order by id");
        for (String sql:List.of("update inv_stock_txn set amount=0","delete from inv_stock_txn",
                "update inv_stock_txn set source_bill_type='TEST'")) {
            assertThatThrownBy(()->db.update(sql)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        String insert="""
            INSERT INTO inv_stock_txn(txn_type,source_bill_type,source_bill_id,source_bill_line_id,product_id,warehouse_id,
                qty_delta,trace_quality,posting_action,unit_cost,amount,reversal_of_txn_id)
            SELECT txn_type,source_bill_type,source_bill_id,%s,product_id,warehouse_id,%s,null,0,%s
            FROM inv_stock_txn WHERE posting_action='AUDIT' ORDER BY id LIMIT 1
            """;
        for (String projection:List.of("-qty_delta,'EXACT','AUDIT'", "-qty_delta,'EXACT','RED_AUDIT'",
                "qty_delta,'HEADER_ONLY','AUDIT'",
                "qty_delta,'EXACT','OTHER'","-qty_delta,'EXACT','REVERSE'")) {
            assertThatThrownBy(()->db.update(insert.formatted("source_bill_line_id",projection,
                projection.contains("REVERSE")?"gen_random_uuid()":"NULL")))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        }
        assertThatThrownBy(()->db.update(insert.formatted("NULL","qty_delta,'EXACT','AUDIT'","NULL")))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(db.queryForList("select * from inv_stock_txn order by id")).isEqualTo(original);
        issues.reverse(bill);
        assertThatThrownBy(()->db.update(insert.formatted("source_bill_line_id","-qty_delta,'EXACT','REVERSE'","id")))
            .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test void productionAuditRollback() {
        productionFixture();
        String bill=issueDraft();
        var before=productionState();
        try {
            org.mockito.Mockito.doAnswer(invocation->{
                var cmd=invocation.getArgument(0,com.bld.erp.shared.application.OperationLogCommand.class);
                var id=invocation.callRealMethod();
                if (cmd.action().equals("CMD_AUDIT")) throw new IllegalStateException("audit log failure");
                return id;
            }).when(productionLogs).logCurrent(org.mockito.ArgumentMatchers.any());
            assertThatThrownBy(()->productionWrites.execute("materialIssue",bill,"AUDIT",
                json.createObjectNode().put("expectedVersion",0),()->issues.audit(bill)))
                .isInstanceOf(IllegalStateException.class).hasMessage("audit log failure");
        } finally { org.mockito.Mockito.reset(productionLogs); }
        assertThat(productionState()).isEqualTo(before);
    }

    @Test void taskReverseAgainstIssue() throws Exception {
        productionFixture();
        var reverse=json.createObjectNode().put("expectedVersion",0).put("reason","纠错");
        var issue=json.createObjectNode().put("expectedVersion",0).put("requestId",UUID.randomUUID().toString());
        productionContenders(
            ()->productionWrites.execute("productionTask","TASK","REVERSE",reverse,()->productionTasks.reverseTask("TASK")),
            ()->productionWrites.execute("productionTask","TASK","ISSUE",issue,
                ()->issues.issue("TASK",new MaterialIssueAppService.IssueRequest(null,W))));
        assertThat(num("select count(*) from production_material_issue i join production_task t on t.id=i.task_id where t.status<>'AUDITED'")).isZero();
    }

    @Test void completionRedPosting() {
        productionFixture();
        db.update("update production_task_material_snapshot set unit_qty=1,required_qty=1");
        String issue=issueDraft();
        issues.audit(issue);
        assertThatThrownBy(()->com.bld.erp.shared.application.StockDecimal.price(new BigDecimal("1.0049999")))
            .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        String bill=no(productIns.completeFromIssue(issue,null));
        // A historical rounded unit price may no longer reproduce its stored line amount.
        db.update("UPDATE production_completion_line SET unit_price=1.005, amount=round(qty*1.005,2)-0.01");
        productIns.audit(bill);
        productIns.reverse(bill);
        var request=json.createObjectNode().put("sourceOrderNo","TASK");
        request.putArray("lines").addObject().put("productCode","R").put("warehouseCode",W).put("qty",1);
        retainFacts("productIn","production_completion",bill,request,()->productIns.audit(bill));
        int v=num("select version from production_completion");
        String red=no(productionWrites.execute("productIn",bill,"RED_REVERSE",json.createObjectNode()
            .put("expectedVersion",v).put("requestId",UUID.randomUUID().toString()).put("reason","纠错"),
            ()->productIns.redReverse(bill,new MaterialIssueAppService.RedReverseRequest(null))));
        productionWrites.execute("productIn",red,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->productIns.audit(red));
        assertThat(num("select count(*) from production_completion_line where qty<0")).isOne();
        assertThat(num("select count(*) from (select sum(amount) total from production_completion_line) t where total<>0")).isZero();
        assertThat(num("select sum(qty_delta) from inv_stock_txn where source_bill_type='PRODUCTION_COMPLETION'")).isZero();
    }

    @Test void invalidProductionReasons() {
        for (var value:List.of(true,123,List.of(),Map.of(),"\u200b\ufeff","a".repeat(1001))) {
            var body=json.createObjectNode().put("expectedVersion",0);
            body.set("reason",json.valueToTree(value));
            assertThatThrownBy(()->productionWrites.execute("productionTask","TASK","REVERSE",body,Map::of))
                .isInstanceOfSatisfying(ResponseStatusException.class,e->assertThat(e.getStatusCode().value()).isEqualTo(400));
        }
    }

    @Test void redAuditAgainstCompletion() throws Exception {
        productionFixture();
        db.update("update production_task_material_snapshot set unit_qty=1,required_qty=1");
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        var source=no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(first,second))));
        issues.audit(source);

        var request=json.createObjectNode().put("expectedVersion",num("select version from production_material_issue where red_source_bill_id is null"))
            .put("requestId",UUID.randomUUID().toString());
        productionContenders(
            ()->redIssue(source),
            ()->productionWrites.execute("materialIssue",source,"PUSH_PRODUCT_IN",request,()->productIns.completeFromIssue(source,null)));
        assertThat(num("select count(*) from production_completion")+num("select count(*) from production_material_issue where red_source_bill_id is not null and status='AUDITED'")).isOne();
    }

    @Test void redAuditAgainstReturn() throws Exception {
        productionFixture();
        db.update("update production_task_material_snapshot set unit_qty=1,required_qty=1");
        var first=new MaterialIssueAppService.IssueLineRequest(1,1,"P",W,ONE,null);
        var second=new MaterialIssueAppService.IssueLineRequest(2,2,"Q",W,ONE,null);
        var source=no(issues.saveDraft(new MaterialIssueAppService.IssueDraftRequest(null,"TASK",W,null,List.of(first,second))));
        issues.audit(source);
        String line=str("select id::text from production_material_issue_line where line_no=1");

        var draft=new MaterialReturnAppService.ReturnDraftRequest(null,source,LocalDate.now(),null,
            List.of(new MaterialReturnAppService.ReturnLineRequest(line,"P",W,ONE,null)));
        var request=json.<ObjectNode>valueToTree(draft).put("requestId",UUID.randomUUID().toString());
        productionContenders(
            ()->redIssue(source),
            ()->productionWrites.execute("materialReturn",null,"SAVE",request,()->productionReturns.saveDraft(draft)));
        assertThat(num("select count(*) from production_material_return")+num("select count(*) from production_material_issue where red_source_bill_id is not null and status='AUDITED'")).isOne();
    }

    @Test void productionProgressRace() throws Exception {
        productionFixture();
        String bill=issueDraft();
        var target=new com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget(
            "production_task","production_task_material_snapshot","task_id","PRODUCTION","production_task");
        productionContenders(
            ()->productionWrites.execute("materialIssue",bill,"AUDIT",json.createObjectNode().put("expectedVersion",0),()->issues.audit(bill)),
            ()->productionWrites.execute("productionTask","TASK","CLOSE",json.createObjectNode().put("expectedVersion",0)
                .put("reason","关闭"),()->lifecycle.closeBill(target,"TASK","关闭")));
        assertThat(num("select version from production_task")).isOne();
        assertThat(num("select count(*) from production_task where close_status='CLOSED'")+
            num("select count(*) from production_material_issue where status='AUDITED'")).isOne();
    }

    @Test void productionFrozenAndClosed() {
        productionFixture();
        for (String state: List.of("frozen_status='FROZEN'","close_status='CLOSED',frozen_status='NORMAL'")) {
            db.update("update production_task set "+state);
            unchanged(()->productionWrites.execute("productionTask","TASK","REVERSE",
                json.createObjectNode().put("expectedVersion",0).put("reason","纠错"),Map::of));
        }
    }
}
