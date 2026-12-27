package com.bld.erp;

import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import com.bld.erp.outsourcing.application.OutsourcingDocumentAppService;
import com.bld.erp.production.application.ProductionTaskAppService.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;

class BomUpgradeTest extends BomTestFixture {
    @Autowired OutsourcingDocumentAppService outside;
    @Autowired com.bld.erp.production.application.BomQueryService queries;
    @Autowired com.bld.erp.production.application.BomDiffService differences;
    @Autowired com.bld.erp.production.application.MaterialIssueAppService issues;

    String historicalSnapshots() {
        return str("""
            select jsonb_build_array(to_jsonb(t),to_jsonb(s),to_jsonb(w),to_jsonb(c))::text
            from production_task t join production_task_material_snapshot s on s.task_id=t.id
            join outsourcing_work_order_line w on w.bom_id=t.bom_id
            join outsourcing_work_order_component c on c.work_order_id=w.work_order_id
            join prod_bom_line l on l.bom_id=t.bom_id and l.id=s.source_bom_line_id and l.id=c.source_bom_line_id
            where t.bom_version_no=1 and w.bom_version_no=1
            """);
    }

    void caseMasters() {
        db.update("insert into md_warehouse(code,name,audit_status) values ('wh-i','Depot','AUDITED')");
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,
                default_warehouse_id,default_warehouse_code)
            select x,x||'Mixed',p.unit,p.unit_id,p.product_category_id,true,'AUDITED',w.id,w.code
            from md_product p cross join md_warehouse w cross join unnest(array['a01','Ab01','i02','straße']) x
            where p.code='P' and w.code='wh-i'
            """);
    }

    byte[] mixedCodes() throws Exception {
        return workbook(s -> {
            var header=s.getRow(1);
            header.createCell(1).setCellValue("发料仓库编码");
            header.createCell(5).setCellValue("母件名称");
            header.createCell(6).setCellValue("子件名称");
            header.createCell(7).setCellValue("BOM 分类");
            var parents=List.of(" a01 ","A01","a01","aB01","AB01");
            var children=List.of("i02","I02","i02","sTraße","STRASSE");
            var warehouses=List.of(" wh-i ","Wh-I","CK-001","WH-I","");
            for(int j=0;j<parents.size();j++) {
                importLine(s,j+2,parents.get(j),children.get(j),"1.2345","MixEd"+j);
                var row=s.getRow(j+2);
                row.createCell(1).setCellValue(warehouses.get(j));
                row.createCell(5).setCellValue(j<3?"a01Mixed":"Ab01Mixed");
                row.createCell(6).setCellValue(j<3?"i02Mixed":"straßeMixed");
                row.createCell(7).setCellValue("PartType");
            }
        });
    }

    @Test void upgradePreservesHistoricalSnapshots() throws Exception {
        db.update("update md_product set is_subcontract=true where code='P'");
        audit(save("P","Q",1));
        var plan=app.createPlan(planFor(app.currentBom("P")));
        var planNo=plan.get("billNo").toString();
        app.auditPlan(planNo);
        freezePlan();
        generate(planNo,false);
        outside.saveWorkOrder(new WorkOrderRequest(null,"S","P",ONE,null,null,null,null,null,"VENDOR_POOL"));
        var snapshots=historicalSnapshots();
        var oldHeader=str("select to_jsonb(b)::text from prod_bom b");
        var oldLine=str("select to_jsonb(l)::text from prod_bom_line l");
        // A retired higher version must not be reused just because V1 is still current.
        db.update("""
            insert into prod_bom(code,product_id,version_no,enabled,is_current,audit_status)
            select 'P-HISTORY',id,4,false,false,'AUDITED' from md_product where code='P'
            """);
        var bytes=workbook(s -> importLine(s,2,"P","R","2.1234","新版"));
        var job=imports.preview("bomUpgrade","upgrade.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("select to_jsonb(b)::text from prod_bom b where version_no=1 and is_current")).isEqualTo(oldHeader);
        assertThat(str("select to_jsonb(l)::text from prod_bom_line l join prod_bom b on l.bom_id=b.id where version_no=1")).isEqualTo(oldLine);
        var draft=str("""
            select b.id from prod_bom b join prod_bom_line l on b.id=l.bom_id join md_product p on p.id=l.material_id
            where b.version_no=5 and b.audit_status='DRAFT' and not b.is_current and l.line_no=1 and p.code='R'
            and l.unit_qty=2.1234 and l.material_qty=2.1234 and l.issue_warehouse_code='CK-001'
            and l.line_remark='新版' and l.child_bom_id is null
            """);
        assertThat(str("select count(*) from prod_bom_line")).isEqualTo("2");
        app.auditBom(draft,new BomAuditRequest(rev(app.bomDetail(draft)),true,"P-HISTORY","4"));
        assertThat(str("select id from prod_bom where is_current and enabled and audit_status='AUDITED'")).isEqualTo(draft);
        assertThat(str("select to_jsonb(l)::text from prod_bom_line l join prod_bom b on l.bom_id=b.id where version_no=1 and not is_current")).isEqualTo(oldLine);
        assertThat(historicalSnapshots()).isEqualTo(snapshots);
    }

    @Test void concurrentImportAndImplicitDag() throws Exception {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id)
            select 'S','S','PCS',unit_id,product_category_id,true,'AUDITED',default_warehouse_id from md_product where code='P'
            """);
        var job=previewBom(workbook(s -> {
            importLine(s,2,"P","Q","1","");
            importLine(s,3,"S","Q","2","");
            importLine(s,4,"Q","R","3","");
        }));
        parallel(i -> assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED"));
        assertThat(str("select count(*) from sys_operation_log where action_code='CONFIRM_MASTER_DATA_IMPORT'")).isEqualTo("1");
        assertThat(str("select count(*) from prod_bom")).isEqualTo("3");
        assertThat(str("select count(*) from prod_bom_line where child_bom_id is null")).isEqualTo("3");
        for(var code:List.of("Q","P","S")) {
            var id=str("select b.id from prod_bom b join md_product p on p.id=b.product_id where p.code='"+code+"'");
            audit(app.bomDetail(id));
            if(!code.equals("Q")) assertThat(queries.query(false,id,null,null,"current",ONE).nodes())
                .extracting(n -> n.get("linkType")).containsExactly("IMPLICIT","LEAF");
        }
        var swap=workbook(s -> {
            importLine(s,2,"Q","P","1","");
            importLine(s,3,"P","R","1","");
        });
        assertThat(previewBom(swap).bomSummary()).contains("升版 0");
        var upgrade=imports.preview("bomUpgrade","swap.xlsx",swap.length,new java.io.ByteArrayInputStream(swap),1,10);
        assertThat(upgrade.canConfirm()).isTrue();
        assertThat(imports.confirm(upgrade.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("select count(*) from prod_bom where version_no=2 and audit_status='DRAFT' and not is_current")).isEqualTo("2");
    }

    @Test void historicNonProducerAndDepth() throws Exception {
        db.update("insert into prod_bom(code,product_id) select 'HIST',id from md_product where code='Q'");
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,n,p.id,1 from prod_bom b,md_product p,generate_series(1,500) n
            where b.code='HIST' and p.code='R'
            """);
        var bytes=workbook(s -> importLine(s,2,"P","Q","2",""));
        assertThat(previewBom(bytes).canConfirm()).isFalse();
        db.update("update md_product set is_produce=false where code='Q'");
        assertThat(previewBom(bytes).canConfirm()).isTrue();
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id)
            select 'N'||n,'N'||n,'PCS',unit_id,product_category_id,true,'AUDITED',default_warehouse_id
            from md_product,generate_series(1,22) n where code='P'
            """);
        for(int n:List.of(20,21)) {
            var job=previewBom(workbook(s -> {
                for(int i=1;i<=n;i++) importLine(s,i+1,"N"+i,"N"+(i+1),"1","");
            }));
            assertThat(job.canConfirm()).isEqualTo(n==20);
            if(n==21) assertThat(job.batchError()).contains("N1 → N2","20层");
        }
    }

    @ParameterizedTest @ValueSource(strings={"name='new'","unit='new'","enabled=false","default_warehouse_id=null","warehouse","draft","active"})
    void staleImport(String change) throws Exception {
        var job=previewBom(workbook(s -> importLine(s,2,"P","Q","1","")));
        assertThat(job.canConfirm()).isTrue();
        switch(change) {
            case "warehouse" -> db.update("update md_warehouse set enabled=false where code='CK-001'");
            case "draft" -> save("P","R",1);
            case "active" -> audit(save("P","R",1));
            default -> db.update("update md_product set "+change+" where code='Q'");
        }
        rejects(409,()->imports.confirm(job.id(),1,10));
        var stale=imports.get(job.id(),1,10);
        assertThat(stale.status()).isEqualTo("STALE");
        assertThat(stale.errorRows()).isOne();
        assertThat(stale.bomSummary()).contains("错误 1","升版 0");
        assertThat(imports.list(1,10).jobs().getFirst().bomSummary()).isEqualTo(stale.bomSummary());
        assertThat(str("select count(*) from prod_bom_line where material_id=(select id from md_product where code='Q')")).isEqualTo("0");
    }

    @Test void issueWarehouseAndEmptyDiff() throws Exception {
        rejects(400,()->differences.compare(null,null,new BomRequest(null,null,null,"P",ONE,null,null,List.of())));
        audit(save("P","Q",1));
        db.update("insert into production_task(bill_no,bom_id,product_id,warehouse_id,qty,status) select 'T',b.id,b.product_id,w.id,1,'AUDITED' from prod_bom b,md_warehouse w where w.code='CK-001'");
        db.update("insert into production_task_material_snapshot(task_id,line_no,product_id,unit_qty,required_qty) select t.id,1,p.id,1,1 from production_task t,md_product p where p.code='Q'");
        rejects(400,()->issues.previewFromTask("T"));
        rejects(400,()->issues.issue("T",null));
        assertThat(str("select count(*) from production_material_issue")).isEqualTo("0");
        db.update("update production_task_material_snapshot set issue_warehouse_id=(select id from md_warehouse where code='CK-001')");
        issues.issue("T",null);
        var bill=str("select bill_no from production_material_issue");
        db.update("update md_warehouse set enabled=false where code='CK-001'");
        rejects(400,()->issues.previewFromTask("T"));
        rejects(400,()->issues.issue("T",null));
        assertThat(issues.detail(bill).toString()).contains("CK-001");
        rejects(400,()->issues.audit(bill));
        assertThat(str("select count(*) from inv_stock_txn")).isEqualTo("0");
    }

    @Test void missingCodeAndControlCharacters() throws Exception {
        var job=previewBom(workbook(s -> importLine(s,2,"","Q","1","文字\t换行\n")));
        assertThat(job.bomSummary()).contains("母件 0","新建 0","升版 0","错误 1");
        assertThat(job.canConfirm()).isFalse();
        assertThat(job.rowTotal()).isZero();
        var original=workbook(s -> importLine(s,2,"P","Q","1","CONTROL"));
        // XSSFWorkbook sanitizes illegal characters on write. Inject one in the actual XML.
        var output=new java.io.ByteArrayOutputStream();
        try(var input=new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(original));
            var zip=new java.util.zip.ZipOutputStream(output)) {
            for(var entry=input.getNextEntry();entry!=null;entry=input.getNextEntry()) {
                zip.putNextEntry(new java.util.zip.ZipEntry(entry.getName()));
                var data=input.readAllBytes();
                if(entry.getName().equals("xl/sharedStrings.xml"))
                    data=new String(data,java.nio.charset.StandardCharsets.UTF_8).replace("CONTROL","非法"+(char)1)
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8);
                zip.write(data);
            }
        }
        rejects(400,()->previewBom(output.toByteArray()));
    }

    @Test void rootLocaleCodesAndLegacyMasters() throws Exception {
        caseMasters();
        var bytes=mixedCodes();
        var original=Locale.getDefault();
        com.bld.erp.masterdata.application.MasterDataImportService.JobView job;
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            job=previewBom(bytes);
        } finally {
            Locale.setDefault(original);
        }
        assertThat(job.canConfirm()).as(job.rows().toString()).isTrue();
        assertThat(job.rowTotal()).isEqualTo(2);
        assertThat(job.bomSummary()).contains("母件 2","新建 2","告警 3");
        assertThat(job.rows()).extracting(r -> r.businessCode()).containsExactly("A01","A01","A01","AB01","AB01");
        assertThat(job.rows().getFirst().payload()).containsEntry("warehouse","WH-I").containsEntry("child","I02")
            .containsEntry("name","a01Mixed").containsEntry("childName","i02Mixed").containsEntry("remark","MixEd0");
        assertThat(job.rows().getLast().payload()).containsEntry("resolved","WH-I").containsEntry("child","STRASSE");
        for(int n=0;n<2;n++) assertThat(imports.confirm(job.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("select count(*) from prod_bom where bom_category='PartType'")).isEqualTo("2");
        assertThat(db.queryForList("""
            select p.code||'/'||c.code||'/'||w.code||'/'||l.line_remark
            from prod_bom b join md_product p on p.id=b.product_id
            join prod_bom_line l on l.bom_id=b.id join md_product c on c.id=l.material_id
            join md_warehouse w on w.id=l.issue_warehouse_id and w.code=l.issue_warehouse_code
            where l.unit_qty=1.2345 order by l.line_remark
            """,String.class)).containsExactly("a01/i02/wh-i/MixEd0","a01/i02/wh-i/MixEd1","a01/i02/CK-001/MixEd2",
                "Ab01/straße/wh-i/MixEd3","Ab01/straße/wh-i/MixEd4");
        var next=workbook(s -> importLine(s,2," A01 ","r","1","vTwo"));
        var rejected=imports.preview("bomUpgrade","upgrade.xlsx",next.length,new java.io.ByteArrayInputStream(next),1,10);
        assertThat(rejected.rows().getFirst().errors().toString()).contains("草稿");
        var id=str("select b.id from prod_bom b join md_product p on p.id=b.product_id where p.code='a01'");
        audit(app.bomDetail(id));
        assertThat(previewBom(next).canConfirm()).isFalse();
        var upgrade=imports.preview("bomUpgrade","upgrade.xlsx",next.length,new java.io.ByteArrayInputStream(next),1,10);
        assertThat(upgrade.bomSummary()).contains("升版 1");
        assertThat(imports.confirm(upgrade.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(str("""
            select p.code from prod_bom b join md_product p on p.id=b.product_id
            where b.version_no=2 and b.audit_status='DRAFT' and not b.is_current
            """)).isEqualTo("a01");
    }

    @Test void normalizedDuplicateAndGraph() throws Exception {
        caseMasters();
        var duplicate=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            importLine(s,2,"A01","I02","1","same");
            importLine(s,3," a01 ","i02","1","same");
            s.getRow(3).createCell(1).setCellValue(" Wh-i ");
        }));
        assertThat(duplicate.rowTotal()).isOne();
        assertThat(duplicate.rows().getLast().errors().toString()).contains("重复");
        try(var receipt=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(duplicate.id()).bytes()))) {
            var row=receipt.getSheetAt(0).getRow(3);
            assertThat(row.getCell(4).getStringCellValue()).isEqualTo(" a01 ");
            assertThat(row.getCell(2).getStringCellValue()).isEqualTo("i02");
            assertThat(row.getCell(1).getStringCellValue()).isEqualTo(" Wh-i ");
        }
        var head=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("BOM 分类");
            s.getRow(1).createCell(5).setCellValue("母件名称");
            importLine(s,2,"A01","Q","1","");
            importLine(s,3,"a01","R","1","");
            s.getRow(2).createCell(1).setCellValue("Ab");
            s.getRow(3).createCell(1).setCellValue("AB");
            s.getRow(2).createCell(5).setCellValue("a01Mixed");
            s.getRow(3).createCell(5).setCellValue("A01MIXED");
        }));
        assertThat(head.rows().getLast().errors().toString()).contains("分类不一致","名称与物料主档不一致");
        var self=previewBom(workbook(s -> importLine(s,2,"a01","A01","1","")));
        assertThat(self.rows().getFirst().errors().toString()).contains("A01 → A01");
        audit(save("a01","Ab01",1));
        var loop=previewBom(workbook(s -> importLine(s,2,"aB01","A01","1","")));
        assertThat(loop.rows().getFirst().errors().toString()).contains("AB01 → A01 → AB01");
    }

    @ParameterizedTest @ValueSource(strings={"bom","bomUpgrade"})
    void onlyResolvableParentsHaveVersions(String type) throws Exception {
        caseMasters();
        audit(save("P","R",1));
        save("Q","R",1);
        var bytes=workbook(s -> {
            importLine(s,2,"a01","i02","1","");
            importLine(s,3,"missing","R","1","");
            importLine(s,4,"P","R","1","");
            importLine(s,5,"Q","R","1","");
        });
        var job=imports.preview(type,"mixed.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.status()).isEqualTo("INVALID");
        var upgrade=type.equals("bomUpgrade");
        assertThat(job.bomSummary()).contains("母件 4 · 新建 1 · 升版 "+(upgrade?1:0));
        assertThat(job.rows()).extracting(row -> row.payload().get("next"))
            .containsExactly("1",null,upgrade?"2":null,null);
        assertThat(str("select count(*) from prod_bom")).isEqualTo("2");
    }

    @ParameterizedTest @ValueSource(strings={"code","child","warehouse","default"})
    void ambiguousMasterStopsConfirmation(String field) throws Exception {
        caseMasters();
        var bytes=workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            importLine(s,2,"A01","i02","1","");
            if (!field.equals("default")) s.getRow(2).createCell(1).setCellValue("wh-I");
        });
        var before=previewBom(bytes);
        assertThat(before.canConfirm()).isTrue();
        if(field.equals("warehouse") || field.equals("default"))
            db.update("insert into md_warehouse(code,name,audit_status) values ('WH-I','Other','AUDITED')");
        else db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,enabled)
            select ?,'Other',unit,unit_id,product_category_id,true,'AUDITED',false from md_product where code='P'
            """,field.equals("code")?"A01":"I02");
        rejects(409,()->imports.confirm(before.id(),1,10));
        var stale=imports.get(before.id(),1,10);
        assertThat(stale.status()).isEqualTo("STALE");
        var invalid=previewBom(bytes);
        assertThat(invalid.status()).isEqualTo("INVALID");
        for(var job:List.of(stale,invalid)) {
            if (field.equals("code")) {
                assertThat(job.bomSummary()).contains("母件 1 · 新建 0 · 升版 0");
                assertThat(job.rows().getFirst().payload()).doesNotContainKey("next");
            } else {
                assertThat(job.bomSummary()).contains("母件 1 · 新建 1 · 升版 0");
                assertThat(job.rows().getFirst().payload()).containsEntry("next","1");
            }
            assertThat(job.canConfirm()).isFalse();
            assertThat(job.rows().getFirst().errors()).anyMatch(e -> e.field().equals(field.equals("default")?"warehouse":field)
                && e.message().contains("编码大小写归一后歧义"));
        }
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        assertThat(str("select count(*) from prod_bom_line")).isEqualTo("0");
    }
}
