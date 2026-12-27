package com.bld.erp;

import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.bld.erp.production.application.ProductionTaskAppService.*;
import com.bld.erp.system.security.*;
import com.bld.erp.system.tenant.*;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

class BomConcurrencyTest extends BomTestFixture {
    @Autowired OutsourcingDocumentAppService outside;
    @Autowired com.bld.erp.system.application.list.StubListSeedRowsProvider lists;
    @Autowired @Qualifier("tenantTransactionManager") PlatformTransactionManager routed;
    @Autowired com.bld.erp.purchase.application.PurchaseRequisitionAppService requisitions;

    void protectedBom(Map<String,Object> b) {
        rejects(409, () -> app.reverseBom(id(b),rev(b)));
        rejects(409, () -> app.deleteBom(id(b),rev(b)));
    }

    Map<String,Object> parent(Map<String,Object> child) {
        var line = new BomLineRequest("Q",ONE,ONE,ONE,null,null,null,ZERO,ZERO,"Q",null,
            id(child),(Integer)child.get("versionNo"));
        return app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line)));
    }

    @Test void firstSaveAssignsCodeOnce() {
        rejects(400, () -> app.saveBom(newDraft("MANUAL","Q")));
        rejects(409, () -> app.saveBom(newDraft(null,"P")));
        var first = app.saveBom(newDraft(null,"Q"));
        assertThat(first).containsEntry("code","BOM000001");
        var updated = app.saveBom(new BomRequest(id(first),rev(first),null,"P",ONE,null,"edit",List.of(line("Q",ONE,null))));
        assertThat(updated).containsEntry("code","BOM000001");
        rejects(409, () -> app.saveBom(new BomRequest(id(updated),rev(updated),"OTHER","P",ONE,null,null,List.of(line("Q",ONE,null)))));
        app.deleteBom(id(updated),rev(updated));
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM000002");
        tenant();
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM000001");
    }

    @Test void concurrentBomCodesUseAccountRule() throws Exception {
        parallel(i -> app.saveBom(newDraft(null,"Q")));
        assertThat(db.queryForList("select code from prod_bom order by code",String.class))
            .containsExactly("BOM000001","BOM000002");
        db.update("update document_number_sequence set prefix='BM',width=4 where document_type='bom'");
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BM0003");
        db.update("update document_number_sequence set enabled=false where document_type='bom'");
        rejects(409, () -> app.saveBom(newDraft(null,"Q")));
    }

    @Test void sameCodeAndRevision() {
        var a = audit(save("P","Q",1));
        var draft = save("P","Q",2);
        assertThat(app.bomDetail(id(a))).containsEntry("auditStatus","AUDITED");
        var next = audit(draft);
        var old = app.bomDetail(id(a));
        assertThat(old).containsEntry("isCurrent",false);
        var restored = app.setBomEnabled(id(old),rev(old),true);
        assertThat(app.bomDetail(id(next))).containsEntry("isCurrent",false);
        var reverted = app.reverseBom(id(old),rev(restored));
        assertThat(reverted).containsEntry("auditStatus","DRAFT");
        for (String stale : Arrays.asList(null,rev(restored))) {
            rejects(409, () -> app.saveBom(new BomRequest(id(old),stale,"P","P",ONE,null,null,List.of(line("Q",ONE,null)))));
            rejects(409, () -> app.auditBom(id(old),new BomAuditRequest(stale,false,null,null)));
            rejects(409, () -> app.deleteBom(id(old),stale));
            rejects(409, () -> app.reverseBom(id(next),stale));
            for (boolean enable : List.of(false,true)) rejects(409, () -> app.setBomEnabled(id(next),stale,enable));
        }
        rejects(409, () -> app.saveBom(new BomRequest(id(old),rev(reverted),"P","R",ONE,null,null,List.of(line("Q",ONE,null)))));
        db.update("update prod_bom_line set line_remark='changed' where bom_id=?::uuid",id(old));
        rejects(409, () -> app.deleteBom(id(old),rev(reverted)));
        var fresh = app.bomDetail(id(old));
        var edited = app.saveBom(new BomRequest(id(old),rev(fresh),"P","P",ONE,null,null,List.of(line("Q",ONE,null))));
        app.deleteBom(id(old),rev(edited));
        assertThat(app.bomDetail(id(next))).containsEntry("versionNo",2);
    }

    @Test void concurrentCreationAndSwitch() throws Exception {
        var drafts = new ConcurrentHashMap<Integer,Map<String,Object>>();
        parallel(i -> drafts.put(i,save("P","Q",i+1)));
        assertThat(str("select count(distinct version_no) from prod_bom")).isEqualTo("2");
        for (var b : drafts.values()) audit(b);
        var rows = drafts.values().stream().map(b -> app.bomDetail(id(b))).toList();
        var successes = ConcurrentHashMap.<String>newKeySet();
        parallel(i -> {
            var b = rows.get(i);
            try { app.setBomEnabled(id(b),rev(b),true); successes.add(id(b)); }
            catch (ResponseStatusException e) { assertThat(e.getStatusCode().value()).isEqualTo(409); }
        });
        assertThat(successes).isNotEmpty().contains(str("select id from prod_bom where enabled and is_current"));
        assertThat(str("select count(*) from prod_bom where enabled and is_current")).isEqualTo("1");
    }

    @Test void cycles() {
        rejects(409, () -> save("P","P",1));
        var pending = save("R","P",1);
        audit(save("P","Q",1));
        rejects(409, () -> save("Q","P",1));
        audit(save("Q","R",1));
        rejects(409, () -> save("R","P",1));
        rejects(409, () -> audit(pending));
        db.update("update prod_bom set audit_status='AUDITED',enabled=false where code='R'");
        var historic = app.bomDetail(id(pending));
        rejects(409, () -> app.setBomEnabled(id(historic),rev(historic),true));
    }

    @Test void planTaskAndParentReferences() {
        var b = audit(save("P","Q",1));
        db.update("insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty) select 'PLAN',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'");
        protectedBom(b);
        db.update("delete from production_plan");
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty) select 'TASK',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'");
        protectedBom(b);
        db.update("delete from production_task");
        app.saveBom(new BomRequest(null,null,null,"R",ONE,null,null,List.of(line("P",ONE,"P"))));
        protectedBom(b);
        assertThat(app.setBomEnabled(id(b),rev(b),false)).containsKey("warning");
    }

    @Test void outsourcing() {
        db.update("update md_product set is_subcontract=true where code='P'");
        var b = audit(app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line("Q",ONE,null),line("R",ONE,null)))));
        var request = new WorkOrderRequest(null,"S","P",ONE,null,null,null,null,null);
        db.update("update md_product set enabled=false where code='Q'");
        rejects(409, () -> outside.saveWorkOrder(request));
        db.update("update md_product set enabled=true, audit_status='DRAFT' where code='Q'");
        rejects(409, () -> outside.saveWorkOrder(request));
        assertThat(str("select count(*) from outsourcing_work_order")).isEqualTo("0");
        db.update("update md_product set audit_status='AUDITED' where code='Q'");
        var no = outside.saveWorkOrder(request).get("billNo").toString();
        protectedBom(b);
        outside.voidDraft("work-orders",no,0L);
        protectedBom(b);
        assertThatThrownBy(() -> app.reverseBom(id(b),rev(b))).hasMessageContaining(no)
            .hasMessageContaining("已作废").hasMessageContaining("停用 / 复制升版");
    }

    @Test void precisionAndCsv() throws Exception {
        for (var line : List.of(line("",ONE,null),line("Q",valueOf(1,5),null)))
            rejects(400, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line))));
        var b = save("P","Q",1);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        for (String suffix : List.of("","/export.csv")) {
            var response = http.perform(get("/api/lists/bom-list"+suffix).header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user))
                .andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(response.getContentAsString()).contains("1.25");
            if (suffix.isEmpty()) assertThat(response.getContentAsString()).contains(rev(b));
            else assertThat(response.getContentAsString()).doesNotContain("revision",rev(b));
        }
    }

    @Test void isolation() {
        var first = audit(save("P","Q",1));
        tenant();
        rejects(404, () -> app.bomDetail(id(first)));
        rejects(409, () -> app.reverseBom(id(first),rev(first)));
        assertThat(app.currentBom("P")).isEmpty();
        assertThat(save("P","Q",2)).containsEntry("versionNo",1);
    }

    @Test void referenceRacesReverse() throws Exception {
        db.update("update md_product set is_subcontract=true where code='P'");
        var b = audit(save("P","Q",1));
        parallel(i -> {
            try {
                if (i == 0) outside.saveWorkOrder(new WorkOrderRequest(null,"S","P",ONE,null,null,null,null,null));
                else app.reverseBom(id(b),rev(b));
            } catch (ResponseStatusException e) {
                assertThat(e.getStatusCode().value()).isEqualTo(i == 0 ? 400 : 409);
            }
        });
        assertThat(str("select audit_status || ':' || (select count(*) from outsourcing_work_order_line) from prod_bom"))
            .isIn("AUDITED:1","DRAFT:0");
    }

    @Test void independentPlanLineReference() {
        audit(save("P","Q",1));
        var other = audit(save("R","Q",1));
        db.update("""
            insert into production_plan(bill_no,bom_id,product_id,warehouse_id,planned_qty)
            select 'PLAN',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where b.code='P' and w.code='CK-001'
            """);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,product_code_snapshot,
                product_name_snapshot,warehouse_id,bom_code_snapshot,bom_version_no,planned_qty)
            select h.id,2,b.id,b.product_id,'R','R',h.warehouse_id,b.code,b.version_no,1
            from production_plan h,prod_bom b where b.code='R'
            """);
        protectedBom(other);
    }

    @Test void pinnedChildCannotDrift() {
        var first = audit(save("Q","R",1));
        var original = audit(parent(first));
        var pending = parent(first);
        var second = audit(save("Q","R",2));
        rejects(409, () -> parent(first));
        rejects(409, () -> audit(pending));
        var disabled = app.setBomEnabled(id(original),rev(original),false);
        rejects(409, () -> app.setBomEnabled(id(original),rev(disabled),true));
        var replacement = audit(parent(second));
        assertThat(replacement.get("lines").toString()).contains("childBomId="+id(second),"childBomVersionNo=2");
    }

    @Test void concurrentProductionPurchaseAndVoidRetry() throws Exception {
        db.update("update md_product set is_produce=false where code='Q'");
        audit(save("P","Q",1));
        var bom=app.currentBom("P");
        var line=new PlanLineRequest(str("select id from md_product where code='P'"),"P","P","CK-001",
            ONE,null,null,false,true,null,(Integer)bom.get("versionNo"),(String)bom.get("bomId"),(String)bom.get("revision"));
        app.createPlan(new PlanRequest(null,null,null,null,null,null,null,null,List.of(line)));
        var no=str("select bill_no from production_plan");
        app.auditPlan(no);
        freezePlan();
        var pids=ConcurrentHashMap.<String>newKeySet();
        var start=new CyclicBarrier(2);
        var conflicts=new java.util.concurrent.atomic.AtomicInteger();
        parallel(i->{
            try {
                new TransactionTemplate(routed).executeWithoutResult(tx->{
                    pids.add(str("select pg_backend_pid()"));
                    try { start.await(10,TimeUnit.SECONDS); }
                    catch(Exception e) { throw new AssertionError(e); }
                    generate(no,true);
                });
            } catch(ResponseStatusException e) {
                assertThat(e.getStatusCode().value()).isEqualTo(409);
                conflicts.incrementAndGet();
            }
        });
        assertThat(pids).hasSize(2);
        assertThat(conflicts.get()).isOne();
        var original=str("select bill_no from purchase_requisition");
        var sourceId=str("select id from purchase_requisition_line limit 1");
        var edit=mapper.createObjectNode().put("billNo",original).put("expectedVersion",Long.parseLong(str("select version from purchase_requisition")));
        var lines=edit.putArray("lines");
        org.assertj.core.api.ThrowableAssert.ThrowingCallable save=()->requisitions.saveDraft(mapper.convertValue(edit,
            com.bld.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest.class));
        rejects(400,()->new com.bld.erp.purchase.application.PurchaseRequisitionAppService.PurchaseRequisitionDraftRequest(
            original,0L,List.of()));
        var changedLine=lines.addObject().put("qty",1);
        rejects(400,save);
        changedLine.put("id",UUID.randomUUID().toString());
        rejects(400,save);
        changedLine.put("id",sourceId).put("productCode","P");
        rejects(400,save);
        changedLine.remove("productCode");
        changedLine.put("qty",999999);
        rejects(409,save);
        rejects(409,()->requisitions.delete(original));
        requisitions.voidBill(original,"采购需求重算");
        generate(no,false);
        generate(no,true);
        assertThat(str("select count(*) from production_task")).isEqualTo("1");
        assertThat(str("select count(*) from purchase_requisition where status<>'VOID'")).isEqualTo("1");
        assertThat(str("select count(*) from purchase_requisition where status='VOID'")).isEqualTo("1");
    }

    @Test void exactMaintenanceKitAndSnapshot() {
        var three = valueOf(3);
        var invalid = new BomLineRequest("Q",ONE,three,ONE,null,null,null,ZERO,ZERO,null,null,null,null,ONE,TEN);
        rejects(400, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(invalid))));
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        var line = new BomLineRequest("Q",ONE,three,ONE,null,null,null,ZERO,ZERO,null);
        var saved = app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(line)));
        db.update("update prod_bom set code='P'");
        audit(app.bomDetail(id(saved)));
        assertThat(str("select qty_numerator||'/'||qty_denominator from prod_bom_line")).isEqualTo("1/3");
        var plan = app.createPlan(planFor(app.currentBom("P")));
        var no = plan.get("billNo").toString();
        db.update("update production_plan_line set planned_qty=3");
        app.auditPlan(no);
        var detail = com.bld.erp.production.application.ProductionKitQuery.rows(db,no,false).getFirst();
        assertThat(detail.get("requiredQty").toString()).isEqualTo("1.0000");
        assertThat(lists.seedRows("kit-analysis-list","header",10).getFirst().get("requiredQty")).isEqualTo("1.0000");
        rejects(409,()->app.createTask(new TaskRequest(null,null,"P","CK-001",three)));
        freezePlan();
        generate(no,false);
        assertThat(str("select required_qty from production_task_material_snapshot")).isEqualTo("1.0000");
        assertThat(str("select policy_version from production_task")).isEqualTo("2");
        assertThat(str("select qty_numerator||'/'||qty_denominator from production_task_material_snapshot")).isEqualTo("1/3");
        db.update("update production_task set policy_version=1");
        db.update("update prod_bom_line set loss_rate=20");
        var task = str("select bill_no from production_task");
        app.createTask(new TaskRequest(task,no,"P","CK-001",three,null,null,"只改备注"));
        audit(save("R","Q",1));
        rejects(409, () -> app.createTask(new TaskRequest(task,null,"R","CK-001",three)));
        app.auditTask(task);
        app.reverseTask(task);
        rejects(409, () -> app.createTask(new TaskRequest(task,null,"P","CK-001",TEN)));
        assertThat(str("select required_qty from production_task_material_snapshot")).isEqualTo("1.0000");
    }

    @Test void kitRowLimitRejectsRatherThanTruncates() {
        audit(save("P","Q",1));
        var no = app.createPlan(planFor(app.currentBom("P"))).get("billNo").toString();
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,n,bom_id,product_id,warehouse_id,1,'P','P','P',1 from production_plan,generate_series(2,20000) n
            """);
        assertThat(com.bld.erp.production.application.ProductionKitQuery.rows(db,no,false)).hasSize(1);
        db.update("""
            insert into production_plan_line(plan_id,line_no,bom_id,product_id,warehouse_id,planned_qty,
                product_code_snapshot,product_name_snapshot,bom_code_snapshot,bom_version_no)
            select id,20001,bom_id,product_id,warehouse_id,1,'P','P','P',1 from production_plan
            """);
        rejects(409, () -> com.bld.erp.production.application.ProductionKitQuery.rows(db,no,false));
    }

    @Test void legacyOrphanCannotRebuild() {
        audit(save("P","Q",1));
        db.update("""
            insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty)
            select 'OLD',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'
            """);
        rejects(409, () -> app.createTask(new TaskRequest("OLD",null,"P","CK-001",TEN)));
        assertThat(str("select count(*) from production_task_material_snapshot")).isEqualTo("0");
    }

    @Test void exactChildRelease() {
        db.update("update md_product set is_produce=false where code='R'");
        db.update("insert into md_production_department(code,name,audit_status) values ('EX','精算','AUDITED')");
        db.update("update md_product set default_workshop_id=(select id from md_production_department where code='EX') where code='Q'");
        audit(save("Q","R",10000));
        var parent = save("P","Q",1);
        db.update("update prod_bom_line set loss_rate=0.004 where bom_id=?::uuid",id(parent));
        audit(app.bomDetail(id(parent)));
        var plan = app.createPlan(planFor(app.currentBom("P")));
        String no = plan.get("billNo").toString();
        db.update("update production_plan_line set expand_multilevel_tasks=true");
        app.auditPlan(no);
        freezePlan();
        generate(no,false);
        assertThat(str("select qty from production_task where source_kind='BOM_CHILD'")).isEqualTo("1.0001");
        assertThat(str("select required_qty from production_task_material_snapshot s join production_task t on t.id=s.task_id where t.source_kind='BOM_CHILD'"))
            .isEqualTo("10000.4000");
    }

    @Test void planRejectsSameCodeDrift() {
        var old = audit(save("P","Q",1));
        var line = new PlanLineRequest((String)old.get("productId"),"P","P","CK-001",ONE,null,null,
            false,false,null,(Integer)app.currentBom("P").get("versionNo"));
        audit(save("P","Q",2));
        var request = new PlanRequest(null,null,null,null,null,null,null,null,List.of(line));
        rejects(409, () -> app.createPlan(request));
        assertThatThrownBy(() -> app.createPlan(request)).hasMessageContaining("重新选择母件");
        assertThat(str("select count(*) from production_plan")).isEqualTo("0");
    }

    @Test void planRejectsReauditWithChangedMaterial() {
        var first = audit(save("P","Q",1));
        var plan = planFor(app.currentBom("P"));
        var draft = app.reverseBom(id(first),rev(first));
        var updated = audit(app.saveBom(new BomRequest(id(draft),rev(draft),"P","P",ONE,null,null,List.of(line("R",ONE,null)))));
        assertThat(updated).containsEntry("id",id(first)).containsEntry("versionNo",1);
        assertThat(rev(updated)).isNotEqualTo(rev(first));
        rejects(409, () -> app.createPlan(plan));
        var fresh = app.createPlan(planFor(app.currentBom("P")));
        assertThat(fresh.get("lines").toString()).contains("bomRevision="+rev(updated),"bomId="+id(updated));
    }

    @Test void planRejectsReusedVersionNumber() {
        var first = audit(save("P","Q",1));
        var lookup = app.currentBom("P");
        var draft = app.reverseBom(id(first),rev(first));
        app.deleteBom(id(draft),rev(draft));
        var replacement = audit(save("P","Q",1));
        assertThat(replacement).containsEntry("versionNo",1);
        assertThat(id(replacement)).isNotEqualTo(id(first));
        rejects(409, () -> app.createPlan(planFor(lookup)));
        lookup.remove("revision");
        rejects(409, () -> app.createPlan(planFor(lookup)));
    }

    @Test void legacyDraftCannotRebindPinnedChild() {
        var first = audit(save("Q","R",1));
        var original = parent(first);
        var same = app.saveBom(new BomRequest(id(original),rev(original),null,"P",ONE,null,"same",List.of(line("Q",ONE,"Q"))));
        assertThat(same.get("lines").toString()).contains("childBomId="+id(first));
        var second = audit(save("Q","R",2));
        rejects(409, () -> app.saveBom(new BomRequest(id(same),rev(same),null,"P",ONE,null,"edit",List.of(line("Q",ONE,"Q")))));
        assertThat(app.bomDetail(id(same))).containsEntry("revision",rev(same));
        var explicit = new BomLineRequest("Q",ONE,ONE,ONE,null,null,null,ZERO,ZERO,"Q",null,id(second),2);
        var rebound = app.saveBom(new BomRequest(id(same),rev(same),null,"P",ONE,null,"edit",List.of(explicit)));
        assertThat(rebound.get("lines").toString()).contains("childBomId="+id(second));
    }
}
