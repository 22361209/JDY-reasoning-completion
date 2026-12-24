package com.jdy.erp;
import com.jdy.erp.production.application.ProductionTaskAppService;
import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.purchase.application.PurchaseOrderAppService;
import com.jdy.erp.purchase.application.PurchaseInAppService;
import com.jdy.erp.purchase.application.PurchaseInAppService.PurchaseInDraftRequest;
import com.jdy.erp.purchase.application.PurchaseInAppService.PurchaseInLineRequest;
import com.jdy.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderDraftRequest;
import com.jdy.erp.purchase.application.PurchaseOrderAppService.PurchaseOrderLineRequest;
import com.fasterxml.jackson.databind.node.LongNode;
import com.jdy.erp.production.application.ProductionTaskAppService.*;
import java.math.BigDecimal;
import com.jdy.erp.purchase.application.PurchaseReturnAppService;
import com.jdy.erp.purchase.application.PurchaseReturnAppService.*;
import com.jdy.erp.sales.application.SalesOrderAppService;
import com.jdy.erp.sales.application.SalesOrderAppService.*;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.jdy.erp.outsourcing.api.OutsourcingController;
import com.jdy.erp.reports.api.ReportQueryController;
import org.springframework.web.server.ResponseStatusException;
import java.util.concurrent.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import com.jdy.erp.system.api.ListStubController;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQuerySupport;
import com.jdy.erp.system.application.list.SourceSelectorListQueryAdapter;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static java.math.BigDecimal.*;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.*;

class BomHardeningTest extends BomTestFixture {
    @Test void issuePolicyAndTeamConsumption() {
        var main=line("Q",ONE,null);
        var common=new BomLineRequest("R",ONE,ONE,ONE,null,"公用辅料",null,ZERO,ZERO,null);
        for (String value:List.of("不领料","倒冲领料","BACKFLUSH","unknown","实领")) {
            var bad=new BomLineRequest("R",ONE,ONE,ONE,null,value,null,ZERO,ZERO,null,null,null,null,null,null,"COMMON");
            rejects(400,()->app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(main,bad))));
        }
        rejects(409,()->app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(main,common))));
        db.update("update md_product set is_produce=false where code='R'");
        rejects(409,()->app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(common))));
        var saved=app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of(main,common)));
        assertThat(str("select string_agg(issue_strategy||issue_method,',' order by line_no) from prod_bom_line"))
            .isEqualTo("ISSUE实领,COMMON公用辅料");
        db.update("update prod_bom_line set issue_method='按单领料' where line_no=1");
        assertThat(rev(app.bomDetail(id(saved)))).isEqualTo(rev(saved));
        audit(saved);
        var out=other.saveDraft(new com.jdy.erp.inventory.application.OtherStockOutAppService.OtherStockOutDraftRequest(
            null,null,java.time.LocalDate.now().toString(),"焊接",null,"班组领用",List.of(
            new com.jdy.erp.inventory.application.OtherStockOutAppService.OtherStockOutLineRequest(null,"R","CK-001",null,ONE,ZERO,null))));
        other.audit(out.get("billNo").toString());
        assertThat(str("select remark from other_stock_out")).isEqualTo("班组领用");
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("1");
        assertThat(str("select qty_on_hand=9 from inv_stock_balance where product_id=(select id from md_product where code='R')")).isIn("true","t");
        assertThat(str("select count(*) from production_material_issue")).isEqualTo("0");
    }

    @Test void importValidatesLiveBranchesAndStopsAtReplacement() throws Exception {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id,default_warehouse_code)
            select 'S','S',unit,unit_id,product_category_id,false,'AUDITED',default_warehouse_id,default_warehouse_code
            from md_product where code='Q'
            """);
        audit(save("R","S",1));
        audit(save("Q","R",1));
        var bytes=workbook(sheet->importLine(sheet,2,"P","Q","1","上级"));
        var before=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(before.status()).isEqualTo("VALIDATED");
        for (String method:List.of("不领料","倒冲领料","公用辅料")) {
            db.update("update prod_bom_line set issue_method=?,issue_strategy=? where bom_id=(select id from prod_bom where code='R')",
                method,"公用辅料".equals(method)?"COMMON":"ISSUE");
            var bad=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
            assertThat(bad.status()).isEqualTo("INVALID");
            assertThat(bad.batchError()).contains("公用辅料".equals(method)?"无主料":"升版确认");
        }
        rejects(409,()->imports.confirm(before.id(),1,10));
        var upgrade=workbook(sheet->{
            importLine(sheet,2,"P","Q","1","上级");
            importLine(sheet,3,"R","S","1","明确实领");
        });
        var fixed=imports.preview("bomUpgrade","bom.xlsx",upgrade.length,new java.io.ByteArrayInputStream(upgrade),1,10);
        assertThat(fixed.status()).as(fixed.rows().toString()).isEqualTo("VALIDATED");
        assertThat(imports.confirm(fixed.id(),1,10).status()).isEqualTo("COMMITTED");
    }

    @Test void secondGroupFailureRestoresImportFacts() throws Exception {
        var bytes=workbook(sheet->{
            importLine(sheet,2,"P","Q","1","首组");
            importLine(sheet,3,"Q","R","1","次组");
        });
        var job=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.status()).isEqualTo("VALIDATED");
        var raw=new org.springframework.jdbc.core.JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(
            NativeFixture.tenantUrl(str("select current_database()")),
            System.getenv("JDY_MAINTENANCE_DB_USERNAME"),System.getenv("JDY_MAINTENANCE_DB_PASSWORD")));
        raw.execute("""
            create sequence second_group_probe;
            create function reject_second() returns trigger language plpgsql as $$
            begin
                if exists(select from prod_bom_line where bom_id<>new.bom_id) then
                    perform nextval('second_group_probe');
                    raise exception 'second group' using errcode='23514';
                end if;
                return new;
            end $$;
            grant usage on sequence second_group_probe to public;
            create trigger reject_second before insert on prod_bom_line for each row execute function reject_second()
            """);
        try {
            var facts=List.of("prod_bom","prod_bom_line","document_number_sequence","sys_operation_log","production_task_material_snapshot");
            java.util.function.Supplier<List<String>> digest=()->facts.stream().map(table->str(
                "select md5(coalesce(string_agg(to_jsonb(t)::text,',' order by to_jsonb(t)::text),'')) from "+table+" t")).toList();
            var before=digest.get();
            rejects(409,()->imports.confirm(job.id(),1,10));
            assertThat(raw.queryForObject("select is_called from second_group_probe",Boolean.class)).isTrue();
            assertThat(digest.get()).isEqualTo(before);
        } finally {
            raw.execute("drop trigger reject_second on prod_bom_line; drop function reject_second(); drop sequence second_group_probe");
        }
    }

    @Test void auditChecksFrozenStrategyAndDiff() {
        var bom=audit(save("P","Q",1));
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty) select 'T',b.id,b.product_id,w.id,1 from prod_bom b,md_warehouse w where w.code='CK-001'");
        db.update("insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty) select t.id,n,p.id,1,1 from production_task t,md_product p,generate_series(1,2) n where p.code='Q'");
        for (String method:List.of("不领料","倒冲领料","BACKFLUSH","公用辅料")) {
            db.update("update production_task_material_snapshot set issue_strategy=?,issue_method_snapshot=? where line_no=2",
                "BACKFLUSH".equals(method)?method:"ISSUE",method);
            rejects(409,()->app.auditTask("T"));
        }
        db.update("update production_task_material_snapshot set issue_strategy='COMMON',issue_method_snapshot=null where line_no=2");
        app.auditTask("T");
        var alt=new BomLineRequest("Q",ONE,valueOf(125,2),ONE,null,"公用辅料",null,ZERO,ZERO,null);
        var changes=differences.compare(id(bom),null,new BomRequest(null,null,null,"P",ONE,null,null,List.of(alt)));
        assertThat(changes.get("lineDiffs").toString()).contains("MODIFIED","实领","公用辅料");
    }

    @Test void importReportsCommonOnlyAlongsideOtherErrors() throws Exception {
        db.update("update md_product set is_produce=false where code='R'");
        var bytes=workbook(sheet->{
            sheet.getRow(1).createCell(1).setCellValue("发料方式");
            importLine(sheet,2,"P","R","1","辅料");
            sheet.getRow(2).createCell(1).setCellValue("公用辅料");
            importLine(sheet,3,"Q","UNKNOWN","1","其他错误");
        });
        var job=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.errorRows()).isEqualTo(2);
        assertThat(job.rows().getFirst().errors().toString()).contains("INVALID_ENUM");
    }

    @Test void strategyImportRejectsAmbiguousGroupAtomically() throws Exception {
        db.update("update md_product set is_produce=false where code='R'");
        db.update("update md_product set default_warehouse_id=null,default_warehouse_code=null where code='R'");
        for (String method:List.of("倒冲领料","不领料","UNKNOWN","公用辅料","实领")) {
            var bytes=workbook(sheet->{
                sheet.getRow(1).createCell(1).setCellValue("发料方式");
                importLine(sheet,2,"P","Q","1","主料");
                sheet.getRow(2).createCell(1).setCellValue("按单领料");
                importLine(sheet,3,"P","R","1","辅料");
                sheet.getRow(3).createCell(1).setCellValue(method);
                importLine(sheet,4,"Q","R","1","独立组");
                sheet.getRow(1).createCell(5).setCellValue("发料仓库编码");
                sheet.getRow(4).createCell(5).setCellValue("CK-001");
                sheet.getRow(3).createCell(5).setCellValue("CK-001");
            });
            var job=imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
            if ("实领".equals(method)) {
                assertThat(job.errorRows()).as(job.rows().toString()).isZero();
                assertThat(imports.confirm(job.id(),1,100).status()).isEqualTo("COMMITTED");
                assertThat(str("select count(*) from prod_bom_line where line_no=2 and issue_strategy='ISSUE' and issue_warehouse_id is not null")).isEqualTo("1");
                db.update("update prod_bom_line set issue_strategy='COMMON',issue_method='公用辅料',issue_warehouse_id=null where line_no=2");
                assertThat(str("select count(*) from prod_bom_line where issue_strategy='COMMON' and issue_warehouse_id is null")).isEqualTo("1");
            } else {
                assertThat(job.errorRows()).isPositive();
                rejects(409,()->imports.confirm(job.id(),1,100));
                assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
            }
        }
    }

    @ParameterizedTest
    @CsvSource({"outsourcingMaterialReturn,BOM", "outsourcingMaterialReturn,BOM0", "salesOrder,BOM", "salesOrder,BOM0"})
    void virtualBomRuleDoesNotBlockExistingNumbers(String type, String old) {
        // Reproduce V133 before any BOM rule exists, without using the new configuration guard.
        db.update("""
            insert into document_number_sequence(document_type,prefix,width,last_number)
            values (?,?,?,0) on conflict(document_type) do update set prefix=excluded.prefix,width=excluded.width
            """, type,old,9-old.length());
        assertThat(numbers.nextBillNo(type)).isEqualTo("BOM000001");
        assertThatThrownBy(() -> app.saveBom(newDraft(null,"Q")))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
                assertThat(e.getStatusCode().value()).isEqualTo(409);
                assertThat(e.getReason()).contains("另配","BOM 前缀");
            });
        rejects(409, () -> configure("bom","bom",6,0));
        assertThat(str("select count(*) from document_number_sequence where document_type='bom'")).isEqualTo("0");
        assertThat(numbers.nextBillNo(type)).isEqualTo("BOM000002");
        configure("bom","SAFE",6,0);
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","SAFE000001");
        rejects(409, () -> configure(type,"safe0",5,2));
        db.update("update document_number_sequence set prefix='SAFE0',width=5 where document_type=?",type);
        rejects(409, () -> numbers.nextBillNo("bom"));
    }

    @ParameterizedTest
    @ValueSource(booleans = {false,true})
    void deletedCodeSurvivesWidthAndIntermediatePrefixChanges(boolean intermediate) {
        configure("bom","BOM1",5,0);
        var saved = app.saveBom(newDraft(null,"Q"));
        assertThat(saved).containsEntry("code","BOM100001");
        app.deleteBom(id(saved),rev(saved));
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        if (intermediate) configure("bom","ZZ",6,1);
        rejects(409, () -> configure("bom","BOM",6,100000));
        configure("bom","BOM",6,100001);
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM100002");
    }

    @Test void retiredSettlementPrefixCannotReissueAsBom() {
        configure("outsourcingMaterialReturn","BOM0",5,0);
        var supplier = db.queryForObject("select id from md_supplier where code='S'", UUID.class);
        var warehouse = db.queryForObject("select id from md_warehouse where code='CK-001'", UUID.class);
        var material = db.queryForObject("select id from md_product where code='Q'", UUID.class);
        outside.saveSettlement(false,null,new Settlement(null,supplier,null,null,null,
            List.of(new Item(1,warehouse,ONE,null,material,null,null,null))));
        assertThat(str("select bill_no from outsourcing_material_return")).isEqualTo("BOM000001");
        configure("outsourcingMaterialReturn","WWTL",6,1);
        configure("outsourcingMaterialReturn","ZZ",6,1);
        rejects(409, () -> configure("bom","BOM",6,0));
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","BOM000002");
    }

    @Test void legacyRowsAndDeletedDraftsReserveNumbersInBothDirections() {
        db.update("insert into outsourcing_work_order(bill_no,status,supplier_id) select 'OLD000007','DRAFT',id from md_supplier where code='S'");
        rejects(409, () -> configure("bom","OLD",6,6));
        configure("bom","OLD",6,7);
        var saved = app.saveBom(newDraft(null,"Q"));
        assertThat(saved).containsEntry("code","OLD000008");
        app.deleteBom(id(saved),rev(saved));
        configure("bom","ZZ",6,8);
        configure("bom","YY",6,8);
        rejects(409, () -> configure("salesOrder","OLD0",5,7));
        configure("salesOrder","OLD0",5,8);
        assertThat(numbers.nextBillNo("salesOrder")).isEqualTo("OLD000009");
        configure("salesOrder","XSDD",6,9);
        rejects(409, () -> configure("bom","OLD",6,8));
    }

    @Test void deletedBomInEarlierNumericRangeIsStillReserved() {
        configure("bom","OLD",6,99998);
        var saved = app.saveBom(newDraft(null,"Q"));
        assertThat(saved).containsEntry("code","OLD099999");
        app.deleteBom(id(saved),rev(saved));
        // The retired rule snapshot will only contain OLD100000, outside OLD0 + five digits.
        assertThat(app.saveBom(newDraft(null,"Q"))).containsEntry("code","OLD100000");
        configure("bom","ZZ",6,100000);
        rejects(409, () -> configure("salesOrder","OLD0",5,99998));
    }

    @Test void historyIsLocalToTheExclusiveSchema() {
        var first = app.saveBom(newDraft(null,"Q"));
        app.deleteBom(id(first),rev(first));
        configure("bom","ZZ",6,1);
        tenant();
        configure("salesOrder","BOM",6,0);
        assertThat(numbers.nextBillNo("salesOrder")).isEqualTo("BOM000001");
    }
}
