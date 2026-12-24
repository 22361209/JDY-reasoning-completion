package com.jdy.erp;
import com.jdy.erp.production.application.ProductionTaskAppService.*;
import com.jdy.erp.purchase.application.PurchaseReturnAppService.*;
import com.jdy.erp.sales.application.SalesOrderAppService.*;
import com.jdy.erp.outsourcing.application.OutsourcingDocumentAppService.*;
import java.util.concurrent.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static java.math.BigDecimal.*;
import com.jdy.erp.system.security.*;
import com.jdy.erp.system.tenant.*;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.web.context.request.*;

class BomWorkbookTest extends BomTestFixture {
    @Test void workbookPrecisionAndGroups() throws Exception {
        var bytes = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1.23456","ERROR:文本");
            importLine(sheet,5,"Q","R","1.2345E3","真实值");
            importLine(sheet,6,"P","R","99999999999999.9999","上限");
            importLine(sheet,7,"R","P","100000000000000","越界");
        });
        var job = imports.preview("bom","test.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,1);
        assertThat(job.rowTotal()).isEqualTo(3);
        assertThat(job.errorRows()).isEqualTo(2);
        assertThat(job.rows()).extracting(r -> r.rowNo()).containsExactly(3,7);
        assertThat(job.rows().getFirst().errors()).singleElement().satisfies(e -> assertThat(e.field()).isEqualTo("qty"));
        assertThat(job.rows().getLast().payload()).containsEntry("qty","99999999999999.9999");
        assertThat(imports.get(job.id(),2,1).rows().getFirst().payload()).containsEntry("qty","1234.5");
        try (var receipt = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(job.id()).bytes()))) {
            var sheet = receipt.getSheetAt(0);
            assertThat(sheet.getRow(1).getCell(0).toString()).isEqualTo("*子件用量");
            assertThat(sheet.getRow(2).getCell(0).toString()).isEqualTo("1.23456");
            assertThat(sheet.getRow(2).getCell(3).toString()).isEqualTo("ERROR:文本");
            assertThat(sheet.getRow(2).getCell(8).toString()).contains("子件用量");
            assertThat((Object) sheet.getRow(3)).isNull();
            assertThat(sheet.getRow(5).getCell(0).toString()).isEqualTo("1.2345E3");
        }
        var loop = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1","上级");
            importLine(sheet,3,"Q","R","1","环");
            importLine(sheet,4,"R","Q","1","环");
        });
        var errors = imports.preview("bom","cycle.xlsx",loop.length,new java.io.ByteArrayInputStream(loop),1,100);
        assertThat(errors.rows().getLast().errors().getFirst().message()).contains("循环","Q","R");
    }

    @Test void cycleOnlyMarksItsEdges() throws Exception {
        var bytes = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1","上级");
            importLine(sheet,3,"Q","R","1","环");
            importLine(sheet,4,"R","Q","1","环");
        });
        var job = imports.preview("bom","cycle.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.errorRows()).isEqualTo(2);
        assertThat(job.rows().getFirst().valid()).isTrue();
        assertThat(job.rows().getLast().errors().getFirst().message()).contains("Q → R → Q");
    }

    @Test void cycleSkipsUnrelatedSibling() throws Exception {
        var bytes = workbook(sheet -> {
            importLine(sheet,2,"Q","P","1","无关");
            importLine(sheet,3,"Q","R","1","环");
            importLine(sheet,4,"R","Q","1","环");
        });
        var job = imports.preview("bom","sibling.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.rows().stream().filter(r -> !r.valid()).map(r -> r.rowNo())).containsExactly(4,5);
        assertThat(job.canConfirm()).isFalse();
    }

    @Test void ancestorOverflowIsBatchError() throws Exception {
        var bytes = workbook(sheet -> importLine(sheet,2,"Q","R","1","子件"));
        var before = imports.preview("bom","before.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(before.canConfirm()).isTrue();
        db.update("insert into prod_bom(code,product_id) select 'ROOT',id from md_product where code='P'");
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,n,p.id,1 from prod_bom b,md_product p,generate_series(1,500) n
            where b.code='ROOT' and p.code='Q'
            """);
        rejects(409, () -> imports.confirm(before.id(),1,10));
        var stale = imports.get(before.id(),1,10);
        assertThat(stale.status()).isEqualTo("STALE");
        assertThat(stale.batchError()).contains("批次错误","上级","500");
        var job = imports.preview("bom","after.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10);
        assertThat(job.status()).isEqualTo("INVALID");
        assertThat(job.canConfirm()).isFalse();
        assertThat(job.errorRows()).isZero();
        assertThat(job.rows().getFirst().errors()).isEmpty();
        assertThat(job.bomSummary()).contains("错误 1","批次错误").doesNotContain("检查路径");
        assertThat(job.batchError()).contains("批次错误","上级","500","检查路径 P → Q → R","导入行 3");
        try (var receipt = new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(job.id()).bytes()))) {
            assertThat(receipt.getSheetAt(0).getRow(0).getCell(1).toString()).contains("批次错误","P → Q → R","导入行 3");
            assertThat(receipt.getSheetAt(0).getRow(2).getCell(8).toString()).isEmpty();
        }
        assertThat(str("select count(*) from prod_bom")).isEqualTo("1");
    }

    @Test void originalTemplatesAndNumericInputs() throws Exception {
        var registry = new com.jdy.erp.masterdata.application.MasterDataImportDefinitionRegistry();
        var parser = new com.jdy.erp.masterdata.application.MasterDataImportWorkbookService(registry);
        for (var def : registry.all()) {
            if (def.bomImport()) continue;
            try (var input = getClass().getResourceAsStream("/" + def.resourcePath())) {
                var bytes = input.readAllBytes();
                assertThat(parser.parse(def,def.fileName(),bytes.length,new java.io.ByteArrayInputStream(bytes)).type())
                    .isEqualTo(def.type());
            }
        }
        var numeric = workbook(sheet -> {
            importLine(sheet,2,"P","Q","1234","整数");
            importLine(sheet,3,"P","R","1e-4","下限");
            importLine(sheet,4,"Q","R","1e-5","小数超限");
            importLine(sheet,5,"R","P","NaN","非法");
            importLine(sheet,6,"R","Q","1e99999999","异常指数");
        });
        var result = parser.parse("bom","values.xlsx",numeric.length,new java.io.ByteArrayInputStream(numeric));
        assertThat(result.rows().getFirst().payload()).containsEntry("qty","1234");
        assertThat(result.rows().get(1).payload()).containsEntry("qty","0.0001");
        assertThat(result.rows().subList(2,5)).allSatisfy(row -> assertThat(row.errors()).isNotEmpty());
    }

    @Test void sharedStringsBudget() throws Exception {
        var bytes = workbook(sheet -> {
            String repeated = "大".repeat(32767);
            for (int i=2;i<550;i++) sheet.createRow(i).createCell(3).setCellValue(repeated);
        });
        rejects(400, () -> imports.preview("bom","big.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,10));
        assertThat(str("select count(*) from md_import_batch")).isEqualTo("0");
    }

    @Test void importSharedDraftAndRejectExistingDraft() throws Exception {
        byte[] bytes;
        try (var in = getClass().getResourceAsStream("/master-data-import/bom.xlsx");
             var book = new org.apache.poi.xssf.usermodel.XSSFWorkbook(in);
             var out = new java.io.ByteArrayOutputStream()) {
            for (int i=0;i<2;i++) {
                var row = book.getSheetAt(0).createRow(2+i);
                row.createCell(0).setCellValue(i==0 ? "P" : "Q");
                row.createCell(1).setCellValue("R");
                row.createCell(2).setCellValue(1);
                row.createCell(3).setCellValue(3);
            }
            book.write(out);
            bytes = out.toByteArray();
        }
        var job = imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
        assertThat(job.canConfirm()).isTrue();
        assertThat(job.rows().getFirst().payload()).containsEntry("resolved","CK-001");
        db.update("insert into document_number_sequence(document_type,prefix,width,last_number,enabled) values ('bom','BOM',6,0,false)");
        try {
            rejects(409, () -> imports.confirm(job.id(),1,100));
            assertThat(imports.get(job.id(),1,100).status()).isEqualTo("STALE");
            assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        } finally {
            db.update("update document_number_sequence set enabled=true where document_type='bom'");
        }
        var retry = imports.preview("bom","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
        for (int i=0;i<2;i++) assertThat(imports.confirm(retry.id(),1,100).status()).isEqualTo("COMMITTED");
        assertThat(str("select count(*) from prod_bom where audit_status='DRAFT' and not is_current")).isEqualTo("2");
        assertThat(str("select count(*) from prod_bom_line where child_bom_id is null")).isEqualTo("2");
        assertThat(str("select count(*) from prod_bom_line where qty_numerator=1 and qty_denominator=3")).isEqualTo("2");
        var stale = imports.preview("bomUpgrade","bom.xlsx",bytes.length,new java.io.ByteArrayInputStream(bytes),1,100);
        assertThat(stale.errorRows()).isEqualTo(2);
    }

    @Test void emptyBomAndMissingWarehouse() throws Exception {
        rejects(400, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,List.of())));
        db.update("UPDATE md_product SET default_warehouse_id=NULL,default_warehouse_code=NULL WHERE code='Q'");
        var draft = save("P","Q",1);
        rejects(400, () -> audit(draft));
        assertThat(str("select audit_status from prod_bom")).isEqualTo("DRAFT");
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        var response = http.perform(post("/api/production/boms").contentType("application/json")
            .content("{\"productCode\":\"P\",\"qty\":1,\"lines\":[]}")
            .header("X-Account-Set-Id",session.currentAccountSet().get("id"))
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(400);
    }

    @Test void planner() throws Exception {
        var b = audit(save("P","Q",1));
        var role = "PLAN_" + UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        var roleId = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id", UUID.class,role,role);
        try {
            TenantContext.clear();
            registry.update("insert into sys_permission(role_id,permission_code) values (?,'production.task.read')",roleId);
            assertThat(http.perform(get("/api/master-data/import/templates")
                .header("X-Account-Set-Id",session.currentAccountSet().get("id"))
                .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse().getStatus()).isEqualTo(403);
            String path = "/api/production/boms";
            var response = http.perform(get(path+"/current-lookup").param("productCode","P")
                .header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(200);
            assertThat(response.getContentAsString()).contains("versionNo","P","bomId",id(b),"revision",rev(b)).doesNotContain("lines");
            for (var request : List.of(post(path),post(path+"/"+id(b)+"/audit"),get(path+"/"+id(b)),
                    post(path+"/"+id(b)+"/reverse"),post(path+"/"+id(b)+"/enable"),post(path+"/"+id(b)+"/disable"),
                    org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(path+"/"+id(b))))
                assertThat(http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn()
                    .getResponse().getStatus()).isEqualTo(403);
        } finally {
            registry.update("delete from sys_permission where role_id=?",roleId);
            registry.update("delete from sys_role where id=?",roleId);
        }
    }

    @Test void limits() {
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status)
            select 'N'||n,'N'||n,'PCS',unit_id,product_category_id,true,'AUDITED'
            from md_product,generate_series(1,20) n where code='P'
            """);
        db.update("""
            insert into prod_bom(code,product_id,audit_status,is_current)
            select code,id,'AUDITED',true from md_product where code like 'N%'
            """);
        db.update("""
            insert into prod_bom_line(bom_id,line_no,material_id,qty)
            select b.id,1,m.id,1 from prod_bom b join md_product m on m.code='N'||(substring(b.code,2)::int+1)
            """);
        rejects(409, () -> save("P","N1",1));
        db.update("delete from prod_bom_line");
        rejects(409, () -> app.saveBom(new BomRequest(null,null,null,"P",ONE,null,null,
            Collections.nCopies(500,line("N1",ONE,null)))));
    }

    @Test void decimalTextRoundTripsThroughJson() throws Exception {
        String exact = "10000000000000.0001";
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var payload = json.createObjectNode().put("productCode","P").put("qty",exact);
        var row = payload.putArray("lines").addObject().put("materialCode","Q").put("productQty","1").put("materialQty",exact);
        var created = app.saveBom(json.treeToValue(payload,BomRequest.class));
        var detail = json.readTree(json.writeValueAsBytes(app.bomDetail(id(created))));
        assertThat(detail.get("qty").isNumber()).isTrue();
        assertThat(detail.get("qtyText").asText()).isEqualTo(exact);
        payload.put("id",id(created)).put("expectedRevision",rev(created)).put("qty",detail.get("qtyText").asText());
        row.put("materialQty",detail.at("/lines/0/materialQtyText").asText());
        var updated = app.saveBom(json.treeToValue(payload,BomRequest.class));
        assertThat(updated).containsEntry("qtyText",exact);
        assertThat(updated.get("lines").toString()).contains("materialQtyText="+exact,"unitQtyText="+exact);
    }

    @Test void dateFormatsAndEmptyErrors() throws Exception {
        var bytes=workbook(sheet -> {
            int i=2;
            for (var type : List.of("e","b","d")) {
                for (boolean empty : List.of(false,true)) {
                    var cell=sheet.createRow(i++).createCell(0).getCTCell();
                    cell.setT(org.openxmlformats.schemas.spreadsheetml.x2006.main.STCellType.Enum.forString(type));
                    if (empty) cell.setV("");
                }
            }
            importLine(sheet,i++,"P","Q","1.2E1","=1+2");
            for (var fmt : List.of("m/d/yy","yyyy-mm-dd","yyyy年m月d日","0.00E+00")) {
                importLine(sheet,i,"P","Q","46378",fmt);
                var cell=sheet.getRow(i++).getCell(0);
                cell.getCellStyle().setDataFormat(sheet.getWorkbook().createDataFormat().getFormat(fmt));
                if (fmt.contains("-")) cell.getCTCell().unsetT();
            }
            importLine(sheet,i,"Q","R","1","异常");
            sheet.getRow(i).getCell(0).setCellErrorValue(org.apache.poi.ss.usermodel.FormulaError.DIV0.getCode());
        });
        var job=previewBom(bytes);
        assertThat(job.totalRows()).isEqualTo(6);
        assertThat(job.errorRows()).isEqualTo(4);
        assertThat(job.rows().getFirst().rowNo()).isEqualTo(9);
        assertThat(job.rows().getFirst().valid()).isTrue();
        for (var row : job.rows().subList(1,4)) assertThat(row.errors().toString()).contains("DATE_CELL","qty");
        assertThat(job.rows().get(4).valid()).isTrue();
        assertThat(job.rows().getLast().errors().toString()).contains("CELL_ERROR","#DIV/0!");
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        try (var receipt=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(job.id()).bytes()))) {
            var text=receipt.getSheetAt(0).getRow(8).getCell(3);
            assertThat(text.getStringCellValue()).isEqualTo("=1+2");
            assertThat(text.getCellStyle().getDataFormatString()).isEqualTo("@");
        }
    }

    @Test void excelLimitsAndFormula() throws Exception {
        var parser=new com.jdy.erp.masterdata.application.MasterDataImportWorkbookService(
            new com.jdy.erp.masterdata.application.MasterDataImportDefinitionRegistry());
        var formula=workbook(s -> s.createRow(2).createCell(0).setCellFormula("1/0"));
        rejects(400,()->previewBom(formula));
        var wide=workbook(s -> s.createRow(2).createCell(64).setCellValue("x"));
        rejects(400,()->previewBom(wide));
        for (int n : List.of(5000,5001)) {
            var bytes=workbook(s -> {
                s.getRow(1).createCell(63).setCellValue("行号");
                for(int i=0;i<n;i++) {
                    var row=s.createRow(i+2);
                    row.createCell(0).setCellValue(1);
                    row.createCell(2).setCellValue("Q");
                    row.createCell(4).setCellValue("P"+i);
                    row.createCell(63).setCellValue(1);
                }
            });
            if (n==5001) rejects(413,()->previewBom(bytes));
            else {
                var size=10*1024*1024;
                var padded=new byte[size];
                System.arraycopy(bytes,0,padded,0,bytes.length);
                // Insert padding before the central directory and update its EOCD offset.
                var buffer=java.nio.ByteBuffer.wrap(padded).order(java.nio.ByteOrder.LITTLE_ENDIAN);
                int offset=buffer.getInt(bytes.length-6);
                Arrays.fill(padded,offset,size,(byte)0);
                System.arraycopy(bytes,offset,padded,offset+size-bytes.length,bytes.length-offset);
                buffer.putInt(size-6,offset+size-bytes.length);
                assertThat(parser.parse("bom","limit.xlsx",size,new java.io.ByteArrayInputStream(padded)).rows()).hasSize(5000);
                rejects(413,()->previewBom(Arrays.copyOf(padded,size+1)));
            }
        }
        var out=new java.io.ByteArrayOutputStream();
        try(var zip=new java.util.zip.ZipOutputStream(out)) {
            for(int i=0;i<1025;i++) zip.putNextEntry(new java.util.zip.ZipEntry("a"+i+".xml"));
        }
        assertThatThrownBy(()->previewBom(out.toByteArray())).hasMessageContaining("1024");
        assertThat(str("select count(*) from md_import_batch")).isEqualTo("0");
    }

    @Test void textOnlyBomCodes() throws Exception {
        db.update("insert into md_warehouse(code,name,audit_status) values ('12','W12','AUDITED'),('0012','W0012','AUDITED')");
        db.update("""
            insert into md_product(code,name,unit,unit_id,product_category_id,is_produce,audit_status,default_warehouse_id)
            select x,x,'PCS',unit_id,product_category_id,true,'AUDITED',default_warehouse_id
            from md_product,unnest(array['12','0012']) x where code='P'
            """);
        var invalid=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            int n=2;
            for (var format : List.of("0000","0.00E+00","yyyy-mm-dd","boolean","error")) {
                importLine(s,n,"P","Q","1","");
                var row=s.getRow(n++);
                row.createCell(1);
                for(int col : List.of(4,2,1)) {
                    var cell=row.getCell(col);
                    if(format.equals("boolean")) cell.setCellValue(true);
                    else if(format.equals("error")) cell.setCellErrorValue(org.apache.poi.ss.usermodel.FormulaError.DIV0.getCode());
                    else {
                        cell.setCellValue(12);
                        cell.getCTCell().setV("12");
                        if(col==2) cell.getCTCell().unsetT();
                        var style=s.getWorkbook().createCellStyle();
                        style.setDataFormat(s.getWorkbook().createDataFormat().getFormat(format));
                        cell.setCellStyle(style);
                    }
                }
            }
            importLine(s,n,"P","Q","1","合法同行");
        }));
        assertThat(invalid.errorRows()).isEqualTo(5);
        for(var row:invalid.rows().subList(0,5)) {
            assertThat(row.errors()).extracting(e->e.field()).containsExactlyInAnyOrder("code","child","warehouse");
            assertThat(row.errors()).allSatisfy(e->assertThat(e.message()).contains("请设为文本格式"));
            assertThat(row.payload()).doesNotContainKeys("code","child","warehouse","resolved");
        }
        try(var book=new org.apache.poi.xssf.usermodel.XSSFWorkbook(new java.io.ByteArrayInputStream(imports.errorReceipt(invalid.id()).bytes()))) {
            var sheet=book.getSheetAt(0);
            for(int col:List.of(1,2,4)) {
                for(int row=2;row<=4;row++) assertThat(sheet.getRow(row).getCell(col).getStringCellValue()).isEqualTo("12");
                assertThat(sheet.getRow(5).getCell(col).getStringCellValue()).isEqualTo("1");
                assertThat(sheet.getRow(6).getCell(col).getStringCellValue()).isEqualTo("#DIV/0!");
            }
            assertThat(sheet.getRow(2).getCell(8).toString()).contains("B3","C3","E3","请设为文本格式");
        }
        rejects(409,()->imports.confirm(invalid.id(),1,10));
        for (int index : List.of(1,2,4)) {
            var single=previewBom(workbook(s -> {
                s.getRow(1).createCell(1).setCellValue("发料仓库编码");
                importLine(s,2,"P","Q","1","");
                var cell=s.getRow(2).createCell(index);
                cell.setCellValue(12);
                var style=s.getWorkbook().createCellStyle();
                style.setDataFormat(s.getWorkbook().createDataFormat().getFormat("0000"));
                cell.setCellStyle(style);
            }));
            assertThat(single.canConfirm()).isFalse();
            assertThat(single.rows().getFirst().errors()).singleElement().satisfies(e->assertThat(e.code()).isEqualTo("CODE_TYPE"));
            assertThat(single.rows().getFirst().payload()).doesNotContainKey("resolved");
        }
        var formula=workbook(s -> {
            importLine(s,2,"P","Q","1","");
            s.getRow(2).getCell(4).setCellFormula("6*2");
        });
        assertThatThrownBy(()->previewBom(formula)).hasMessageContaining("400").hasMessageContaining("E3").hasMessageContaining("请设为文本格式");
        assertThat(str("select count(*) from prod_bom")).isEqualTo("0");
        assertThat(str("select count(*) from prod_bom_line")).isEqualTo("0");
        assertThat(str("select count(*) from md_import_batch where status='COMMITTED'")).isEqualTo("0");
        var valid=previewBom(workbook(s -> {
            s.getRow(1).createCell(1).setCellValue("发料仓库编码");
            importLine(s,2," 0012 ","R","1","");
            importLine(s,3,"12","R","2","");
            importLine(s,4,"P","0012","3","");
            importLine(s,5,"Q"," 12 ","4","");
            s.getRow(2).createCell(1).setCellValue("0012");
            s.getRow(3).createCell(1).setCellValue(" 12 ");
            s.getRow(4).createCell(1).setBlank();
        }));
        assertThat(imports.confirm(valid.id(),1,10).status()).isEqualTo("COMMITTED");
        assertThat(db.queryForList("""
            select p.code||'/'||c.code||'/'||w.code from prod_bom b join prod_bom_line l on l.bom_id=b.id
            join md_product p on p.id=b.product_id join md_product c on c.id=l.material_id
            join md_warehouse w on w.id=l.issue_warehouse_id order by l.qty
            """,String.class)).containsExactly("0012/R/0012","12/R/12","P/0012/CK-001","Q/12/CK-001");
    }
}
