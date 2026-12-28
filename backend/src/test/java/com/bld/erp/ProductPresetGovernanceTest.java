package com.bld.erp;

import com.bld.erp.masterdata.api.MasterDataController;
import com.bld.erp.masterdata.application.MasterDataImportService;
import com.bld.erp.system.application.list.*;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantContext;
import java.io.*;
import java.util.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

class ProductPresetGovernanceTest extends BomTestFixture {


    @Autowired MasterDataController master;
    @Autowired ListQueryService lists;
    @Autowired StubListSeedRowsProvider rows;

    @Test void unitTemplateUsesTheSameIntegerContract() throws Exception {
        try (var input = getClass().getResourceAsStream("/master-data-import/unit.xlsx");
             var book = new XSSFWorkbook(input); var output = new ByteArrayOutputStream()) {
            var sheet = book.getSheet("导入数据");
            sheet.createRow(2).createCell(0).setCellValue("U04DEFAULT");
            var invalid = List.of("-1", "1.5", "2147483648", "abc");
            for (int i = 0; i < invalid.size(); i++) {
                var row = sheet.createRow(3 + i);
                row.createCell(0).setCellValue("U04BAD" + i);
                row.createCell(1).setCellValue(invalid.get(i));
            }
            book.write(output);
            var job = imports.preview("unit", "unit.xlsx", output.size(),
                new ByteArrayInputStream(output.toByteArray()), 1, 20);
            assertThat(job.validRows()).isOne();
            assertThat(job.errorRows()).isEqualTo(invalid.size());
            assertThat(job.rows().getFirst().payload()).containsEntry("decimalPlaces", "0").containsEntry("sortNo", "0");
        }
    }

    @Test void unitAndCategoryIntegerContracts() throws Exception {
        var created = master.create("unit", Map.of("code", "U04", "decimalPlaces", "", "sortNo", ""));
        assertThat(created).containsEntry("decimalPlaces", 0).containsEntry("sortNo", 0).containsEntry("remark", "");
        assertThat(master.create("unit", Map.of("code", "U04B", "decimalPlaces", "2", "sortNo", "7", "remark", "测试")))
            .containsEntry("decimalPlaces", 2).containsEntry("sortNo", 7).containsEntry("remark", "测试");
        assertThat(str("select decimal_places from md_unit where code='U04'")).isEqualTo("0");
        for (var bad : List.of("-1", "1.5", "2147483648", "abc")) {
            rejects(400, () -> master.create("unit", Map.of("code", "BAD", "decimalPlaces", bad)));
        }
        for (var bad : List.of("null", "-1", "1.5", "2147483648", "true", "\"2\"")) {
            rejects(400, () -> master.patch("unit", "U04", mapper.readTree(
                "{\"version\":0,\"changes\":{\"decimalPlaces\":" + bad + "}}")));
        }
        for (var key : List.of("code", "status", "systemNo", "unknown", "sortNo")) {
            var change = mapper.createObjectNode().put("version", 0);
            change.putObject("changes").putNull(key);
            rejects(400, () -> master.patch("unit", "U04", change));
        }
        master.patch("unit", "U04", mapper.readTree("""
            {"version":0,"changes":{"decimalPlaces":3}}
            """));
        assertThat(str("select decimal_places from md_unit where code='U04'")).isEqualTo("3");
        master.create("productCategory", Map.of("code", "CAT04", "name", "测试排序", "sortNo", " "));
        assertThat(str("select sort_no from md_product_category where code='CAT04'")).isEqualTo("0");
        master.patch("productCategory", "CAT04", mapper.readTree("""
            {"version":0,"changes":{"sortNo":9}}
            """));
        master.patch("productCategory", "CAT04", mapper.readTree("""
            {"version":1,"changes":{"sortNo":null}}
            """));
        assertThat(str("select sort_no from md_product_category where code='CAT04'")).isEqualTo("0");
    }

    @Test void referencedDictionaryAndProductChangesRemainProtected() throws Exception {
        presets();
        product("MAT04");
        rejects(409, () -> master.patch("productName", "NAME", mapper.readTree("""
            {"version":1,"changes":{"name":"非法改名"}}
            """)));
        rejects(409, () -> master.delete("productName", "NAME", 1L));
        rejects(409, () -> master.reverseAudit("productName", "NAME", 1L));
        rejects(409, () -> master.patch("product", "MAT04", mapper.readTree("""
            {"version":0,"changes":{"name":"未登记"}}
            """)));
        rejects(400, () -> master.patch("product", "MAT04", mapper.readTree("""
            {"version":0,"changes":{"categoryCode":"NO_SUCH_CATEGORY"}}
            """)));
        assertThat(str("select name from md_product where code='MAT04'")).isEqualTo("球销");
    }

    private String category(String code, String parent) {
        var created=master.create("productCategory", Map.of("code",code,"name","类别"+code,"parentCode",parent));
        master.audit("productCategory",code,0L,id(created));
        return id(created);
    }

    @Test void catalogDefaultsFollowDescendantsAndBatchRollsBackOnlyInvalidPair() throws Exception {
        category("C437","CPZC");
        var branch=category("G437","C437");
        var other=category("O437","");
        master.create("productName",Map.of("code","ALL437","name","通用测试件"));
        master.create("productName",Map.of("code","ONE437","name","专用测试件","isUniversal","false","categoryIds",branch));
        for (String key:List.of("ALL437","ONE437")) master.audit("productName",key,0L);
        var common=Map.of("unit","PCS","name","通用测试件");
        var values=new HashMap<>(common);
        values.put("categoryId",branch);
        values.put("code","A437");
        var first=master.create("product",values);
        assertThat(first).containsEntry("catalogVisible","是");
        values.put("code","B437");
        values.put("catalogVisible","false");
        assertThat(master.create("product",values)).containsEntry("catalogVisible","否");
        values.remove("catalogVisible");
        values.put("categoryId",other);
        values.put("code","D437");
        var second=master.create("product",values);
        assertThat(second).containsEntry("catalogVisible","否");
        var result=master.attributes(mapper.convertValue(Map.of("requestId",UUID.randomUUID(),"rows",List.of(
            Map.of("id",id(first),"version",0),Map.of("id",id(second),"version",0)),
            "changes",Map.of("name","专用测试件","brand","BLD")),com.bld.erp.masterdata.application.MasterDataPatchService.Batch.class));
        assertThat(result.succeeded()).isOne();
        assertThat(result.skipped()).singleElement().satisfies(row->assertThat(row.code()).isEqualTo("D437"));
        assertThat(str("SELECT name||version FROM md_product WHERE code='D437'")).isEqualTo("通用测试件0");
        assertThat(str("SELECT name||version FROM md_product WHERE code='A437'")).isEqualTo("专用测试件1");
    }

    @Test void categoryTemplateKeepsFalseNullAndReferences() throws Exception {
        var data=Map.of("code","T25","name","专用模板","defaultIsSale","false","defaultIsPurchase","true",
            "defaultUnitCode","PCS","defaultWarehouseCode","CK-001");
        var row=master.create("productCategory",data);
        assertThat(row).containsEntry("defaultIsSale",false).containsEntry("defaultIsPurchase",true)
            .containsEntry("defaultIsProduce",null).containsEntry("defaultUnitCode","PCS");
        var changed=master.patch("productCategory","T25",mapper.readTree("""
            {"version":0,"changes":{"remark":"保留旧模板","defaultIsProduce":false,"defaultUnitCode":null}}
            """));
        assertThat(changed).containsEntry("defaultIsSale",false).containsEntry("defaultIsProduce",false)
            .containsEntry("defaultWarehouseCode","CK-001").containsEntry("defaultUnitCode",null);
        for (var key : List.of("defaultUnitCode","defaultWarehouseCode")) {
            rejects(400,()->master.create("productCategory",Map.of("code","BAD","name","错误",key,"MISSING")));
            rejects(400,()->master.patch("productCategory","T25",mapper.valueToTree(Map.of("version",1,"changes",Map.of(key,"MISSING")))));
        }
        rejects(409,()->master.audit("productCategory","T25",0L,id(row)));
        master.audit("productCategory","T25",1L,id(row));
    }

    @Test void restrictedNamesProtectExistingProductsAndOldRequests() throws Exception {
        presets();
        var a=str("select id from md_product_category where code='CAT'");
        var b=category("CATB","CAT");
        product("LEGACY");
        rejects(409,()->master.patch("productName","NAME",mapper.valueToTree(Map.of("version",1,
            "changes",Map.of("isUniversal",false,"categoryIds",List.of(b))))));
        var row=master.patch("productName","NAME",mapper.valueToTree(Map.of("version",1,
            "changes",Map.of("isUniversal",false,"categoryIds",List.of(a,b)))));
        assertThat(row).containsEntry("isUniversal",false);
        assertThat(row.get("categoryIds").toString().split(",")).containsExactlyInAnyOrder(a,b);
        rejects(409,()->master.patch("productName","NAME",mapper.valueToTree(Map.of("version",2,"changes",Map.of("categoryIds",List.of(b))))));
        rejects(409,()->master.patch("productName","NAME",mapper.valueToTree(Map.of("version",1,"changes",Map.of("isUniversal",true)))));
        master.patch("productName","NAME",mapper.valueToTree(Map.of("version",2,"changes",Map.of("isUniversal",true))));
        assertThat(str("select count(*) from md_product_name_category")).isEqualTo("0");
        master.create("productName",Map.of("code","OLD","name","兼容档","isUniversal","false","categoryIds",b));
        var kept=master.patch("productName","OLD",mapper.valueToTree(Map.of("version",0,"changes",Map.of("remark","仅改备注"))));
        assertThat(kept).containsEntry("categoryIds",b).containsEntry("isUniversal",false);
        rejects(400,()->master.create("productName",Map.of("code","BAD","name","无范围","isUniversal","false")));
        rejects(400,()->master.create("productName",Map.of("code","BAD","name","错误类别","isUniversal","false","categoryIds",UUID.randomUUID().toString())));
    }

    @Test void scopeRecheckedOnCreatePatchAndImport() throws Exception {
        presets();
        var a=str("select id from md_product_category where code='CAT'");
        var b=category("CATB","CAT");
        var pending=preview("CATB");
        assertThat(pending.validRows()).as(pending.rows().toString()).isOne();
        master.patch("productName","NAME",mapper.valueToTree(Map.of("version",1,"changes",
            Map.of("isUniversal",false,"categoryIds",List.of(a)))));
        rejects(409,()->imports.confirm(pending.id(),1,20));
        assertThat(preview("CATB").errorRows()).isOne();
        rejects(400,()->master.create("product",Map.of("code","BAD","unit","PCS","categoryId",b,"category","类别CATB","name","球销")));
        product("GOOD");
        rejects(400,()->master.patch("product","GOOD",mapper.valueToTree(Map.of("version",0,"changes",
            Map.of("categoryId",b,"category","类别CATB")))));
        assertThat(str("select category from md_product where code='GOOD'")).isEqualTo("球销");
    }

    @Test void scopeFiltersBeforePagingAndTreeIncludesChildren() throws Exception {
        var a=category("V25A","");
        var b=category("V25B","V25A");
        master.create("productName",Map.of("name","V25专属","code","N1","isUniversal","false","categoryIds",b));
        master.create("productName",Map.of("name","V25通用","code","N2"));
        for (String key : List.of("N1","N2")) master.audit("productName",key,0L);
        master.create("product",Map.of("code","V25SKU","unit","PCS","name","V25专属","category","类别V25B","categoryId",b));
        for (var key : List.of("categoryId","categoryTreeId")) {
            var filter=mapper.writeValueAsString(Map.of(key,Map.of("operator","等于","value",a)));
            var result=lists.query(new ListQueryRequest("product-name-list","V25","",1,1,"header","","",
                filter,"","","","","","","","",false),rows);
            assertThat(result.total()).isEqualTo(key.equals("categoryId")?1:2);
            assertThat(result.rows()).hasSize(1);
            if (key.equals("categoryId")) assertThat(result.rows().getFirst().get("name")).isEqualTo("V25通用");
            else assertThat(lists.query(new ListQueryRequest("product-master-list","V25SKU","",1,1,"header","","",
                filter,"","","","","","","","",false),rows).total()).isOne();
        }
    }

    @Autowired com.bld.erp.masterdata.api.MasterDataImportController downloads;

    @Test void dictionaryWorkbookRoundTrip() throws Exception {
        for (String type : List.of("productCategory","productName")) {
            try (var input=downloads.template(type).getBody().getInputStream();
                 var book=new XSSFWorkbook(input); var bytes=new ByteArrayOutputStream()) {
                var row=book.getSheet("导入数据").createRow(2);
                if (type.equals("productCategory")) {
                    row.createCell(0).setCellValue("IMP25");
                    row.createCell(1).setCellValue("导入模板专用");
                    row.createCell(6).setCellValue("否");
                    row.createCell(11).setCellValue("PCS");
                    row.createCell(12).setCellValue("CK-001");
                } else {
                    row.createCell(0).setCellValue("导入专属名称");
                    row.createCell(2).setCellValue("否");
                    row.createCell(3).setCellValue("IMP25,YCL");
                }
                book.write(bytes);
                var job=imports.preview(type,type+".xlsx",bytes.size(),new ByteArrayInputStream(bytes.toByteArray()),1,20);
                assertThat(job.validRows()).as(job.rows().toString()).isOne();
                assertThat(imports.confirm(job.id(),1,20).committedRows()).isOne();
                if (type.equals("productCategory")) master.audit(type,"IMP25",null);
            }
        }
        assertThat(str("select count(*) from md_product_category where code='IMP25' and not default_is_purchase and default_is_sale is null and default_unit_code='PCS'")).isEqualTo("1");
        assertThat(str("select count(*) from md_product_name_category")).isEqualTo("2");
    }

    @Test void manualCategoryParentGraph() {
        for (String parent : List.of("ROOT","MISSING"))
            rejects(400,()->master.create("productCategory",Map.of("code","ROOT","name","根","parentCode",parent)));
        master.create("productCategory",Map.of("code","ROOT","name","根"));
        master.create("productCategory",Map.of("code","CHILD","name","子","parentCode","ROOT"));
        master.create("productCategory",Map.of("code","LEAF","name","孙","parentCode","CHILD"));
        for (String parent : List.of("ROOT","CHILD","LEAF","MISSING"))
            rejects(400,()->master.patch("productCategory","ROOT",mapper.valueToTree(Map.of(
                "version",0,"changes",Map.of("parentCode",parent)))));
        assertThat(str("select count(*) from md_product_category where code='ROOT' and parent_code is null and version=0")).isEqualTo("1");
    }

    @Test void universalRejectsBindingsUnlessCleared() {
        var id=category("SCOPE","");
        for (String field : List.of("categoryIds","categoryCodes")) {
            var input=new HashMap<>(Map.of("code","UNIV","name","测试范围",field,field.equals("categoryIds")?id:"SCOPE"));
            rejects(400,()->master.create("productName",input));
            input.put("isUniversal","true");
            rejects(400,()->master.create("productName",input));
        }
        master.create("productName",Map.of("code","UNIV","name","测试范围","isUniversal","false","categoryIds",id+","+id));
        rejects(400,()->master.update("productName","UNIV",mapper.valueToTree(Map.of(
            "version",0,"name","测试范围","isUniversal",true,"categoryCodes","SCOPE"))));
        rejects(400,()->master.patch("productName","UNIV",mapper.valueToTree(Map.of("version",0,
            "changes",Map.of("isUniversal",true,"categoryIds",List.of(id))))));
        assertThat(str("select count(*) from md_product_name_category")).isEqualTo("1");
        master.patch("productName","UNIV",mapper.valueToTree(Map.of("version",0,"changes",Map.of("isUniversal",true))));
        assertThat(str("select count(*) from md_product_name_category")).isEqualTo("0");
    }

    @Test void narrowingRacesCreateAndPatch() throws Exception {
        presets();
        var allowed=category("R2A","");
        var other=str("select id from md_product_category where code='CAT'");
        for (boolean patch : List.of(false,true)) {
            var code=patch?"EDIT":"NEW";
            var name="名称"+code;
            master.create("productName",Map.of("name",name,"code",code));
            master.audit("productName",code,0L);
            if (patch) master.create("product",Map.of("code",code,"name",name,"unit","PCS","categoryId",allowed,"category","类别R2A"));
            var succeeded=new java.util.concurrent.atomic.AtomicInteger();
            parallel(i -> { // BomTestFixture.parallel enters two tenant sessions through a CyclicBarrier.
                try {
                    if (i==0) master.patch("productName",code,mapper.valueToTree(Map.of("version",1,
                        "changes",Map.of("isUniversal",false,"categoryIds",List.of(allowed)))));
                    else if (patch) master.patch("product",code,mapper.valueToTree(Map.of("version",0,
                        "changes",Map.of("categoryId",other,"category","球销"))));
                    else master.create("product",Map.of("code",code,"name",name,"unit","PCS","categoryId",other,"category","球销"));
                    succeeded.incrementAndGet();
                } catch (org.springframework.web.server.ResponseStatusException e) {
                    assertThat(e.getStatusCode().value()).isEqualTo(i==0?409:400);
                }
            });
            assertThat(succeeded.get()).isOne();
            assertThat(str("""
                SELECT count(*) FROM md_product p JOIN md_product_name n ON n.name=p.name
                WHERE NOT n.is_universal AND NOT EXISTS(SELECT 1 FROM md_product_name_category l
                  WHERE l.name_id=n.id AND l.category_id=p.product_category_id)
                """)).isEqualTo("0");
        }
    }

    void presets() {
        master.create("productCategory", Map.of("code", "CAT", "name", "球销"));
        master.audit("productCategory", "CAT", null);
        master.create("productName", Map.of("code", "NAME", "name", "球销"));
        master.audit("productName", "NAME", 0L);
    }

    void product(String code) {
        master.create("product", Map.of("code", code, "name", "球销", "category", "球销", "unit", "PCS"));
    }

    MasterDataImportService.JobView preview() throws Exception {
        return preview("CAT");
    }

    MasterDataImportService.JobView preview(String... categories) throws Exception {
        try (var input = getClass().getResourceAsStream("/master-data-import/product.xlsx");
             var book = new XSSFWorkbook(input); var output = new ByteArrayOutputStream()) {
            for (int i = 0; i < categories.length; i++) {
                var row = book.getSheet("导入数据").createRow(2 + i);
                row.createCell(0).setCellValue(i == 0 ? "IM" : "IM" + i);
                row.createCell(1).setCellValue("球销");
                row.createCell(2).setCellValue(categories[i]);
                row.createCell(4).setCellValue("PCS");
            }
            book.write(output);
            return imports.preview("product", "product.xlsx", output.size(), new ByteArrayInputStream(output.toByteArray()), 1, 20);
        }
    }

    @Test void exactWeightsOnCreatePatchAndImport() throws Exception {
        presets();
        var payload=new java.util.HashMap<>(Map.of("code","WEIGHT","name","球销","category","球销","unit","PCS",
            "netWeight","0.00125","grossWeight","0.001"));
        rejects(400,()->master.create("product",payload));
        payload.put("grossWeight","9999999999999999.12345678");
        for (String bad:List.of("1e99999999","0.123456789","10000000000000000")) {
            payload.put("netWeight",bad);
            rejects(400,()->master.create("product",payload));
        }
        payload.put("netWeight","0.00125");
        payload.put("unitVolumeCbm","0.123456789");
        rejects(400,()->master.create("product",payload));
        payload.put("unitVolumeCbm","0.12345678");
        payload.put("defaultSalePrice","100.000001");
        payload.put("taxRate","0");
        payload.put("remark","原样保留");
        master.create("product",payload);
        assertThat(str("SELECT remark FROM md_product WHERE code='WEIGHT' AND tax_rate=0 AND unit_volume_cbm=0.12345678 AND default_sale_price=100.000001"))
            .isEqualTo("原样保留");
        for (String bad:List.of("1e99999999","0.123456789","0.001"))
            rejects(400,()->master.patch("product","WEIGHT",mapper.valueToTree(Map.of("version",0,"changes",Map.of("grossWeight",bad)))));
        master.patch("product","WEIGHT",mapper.readTree("{\"version\":0,\"changes\":{\"netWeight\":\"0.00000001\"}}"));
        master.patch("product","WEIGHT",mapper.valueToTree(Map.of("version",1,"changes",
            Map.of("unitVolumeCbm","0.00000001","remark","调整体积","defaultSalePrice","0.000001"))));
        assertThat(str("SELECT remark FROM md_product WHERE code='WEIGHT' AND unit_volume_cbm=0.00000001 AND default_sale_price=0.000001"))
            .isEqualTo("调整体积");
        assertThat(str("SELECT net_weight_kg::text FROM md_product WHERE code='WEIGHT'")).isEqualTo("0.00000001");
        try (var in=getClass().getResourceAsStream("/master-data-import/product.xlsx");
             var book=new XSSFWorkbook(in); var out=new ByteArrayOutputStream()) {
            var row=book.getSheet("导入数据").createRow(2);
            String[] fields={"INVALID","球销","CAT","","PCS","0.00125","0.001"};
            for (int i=0;i<fields.length;i++) row.createCell(i).setCellValue(fields[i]);
            book.write(out);
            var job=imports.preview("product","weight.xlsx",out.size(),new ByteArrayInputStream(out.toByteArray()),1,20);
            assertThat(job.errorRows()).isOne();
            assertThat(job.rows().toString()).contains("毛重不能小于净重");
        }
    }

    @Test void previewCannotRebindToAnotherCategoryWithTheSameText() throws Exception {
        master.create("productName", Map.of("code", "N", "name", "球销"));
        master.audit("productName", "N", 0L);
        master.create("productCategory", Map.of("code", "A", "name", "球销"));
        master.audit("productCategory", "A", null);
        var pending = preview("YCL", "球销");
        assertThat(pending.validRows()).isEqualTo(2);
        assertThat(pending.rows().getLast().payload()).containsEntry("category", "球销")
            .containsEntry("categoryId", str("select id from md_product_category where code='A'"))
            .containsEntry("categoryCode", "A").containsEntry("categoryName", "球销");
        master.reverseAudit("productCategory", "A", null);
        master.patch("productCategory", "A", mapper.valueToTree(Map.of("version", 2, "changes", Map.of("name", "旧球销"))));
        master.audit("productCategory", "A", null);
        master.create("productCategory", Map.of("code", "球销", "name", "其他"));
        master.audit("productCategory", "球销", null);
        rejects(409, () -> imports.confirm(pending.id(), 1, 20));
        assertThat(imports.get(pending.id(), 1, 20).status()).isEqualTo("STALE");
        assertThat(str("select count(*) from md_product where code in ('IM','IM1')")).isEqualTo("0");
    }

    @Test void previewRequiresOriginalIdEvenWhenCodeAndNameMatch() throws Exception {
        presets();
        var job = preview();
        assertThat(job.validRows()).isOne();
        db.update("update md_product_category set id=gen_random_uuid() where code='CAT'");
        rejects(409, () -> imports.confirm(job.id(), 1, 20));
        assertThat(str("select count(*) from md_product where code='IM'")).isEqualTo("0");
    }

    @Test void categoryIdentityAndAmbiguousLegacyText() throws Exception {
        master.create("productName", Map.of("code", "N", "name", "球销"));
        master.audit("productName", "N", 0L);
        master.create("productCategory", Map.of("code", "A", "name", "球销"));
        master.audit("productCategory", "A", null);
        var id = str("select id from md_product_category where code='A'");
        var pending = preview("球销");
        assertThat(pending.validRows()).isOne();
        master.create("productCategory", Map.of("code", "球销", "name", "其他"));
        master.audit("productCategory", "球销", null);
        rejects(409, () -> imports.confirm(pending.id(), 1, 20));
        var ambiguous = preview("球销");
        assertThat(ambiguous.errorRows()).isOne();
        assertThat(ambiguous.rows().toString()).contains("歧义");
        rejects(400, () -> product("BAD"));
        rejects(400, () -> master.create("product", Map.of("code", "BAD", "unit", "PCS", "name", "球销",
            "categoryCode", "球销", "category", "球销")));
        var created = master.create("product", Map.of("code", "MAN", "unit", "PCS", "name", "球销",
            "categoryCode", "A", "category", "球销"));
        assertThat(created).containsEntry("categoryId", id).containsEntry("category", "球销");
        for (var fields : List.of(Map.of("category", "球销"), Map.of("categoryId", id, "category", "其他"),
            Map.of("categoryId", id, "categoryCode", "球销"), Map.of("categoryId", "", "category", "其他"))) {
            rejects(400, () -> master.patch("product", "MAN", mapper.valueToTree(Map.of("version", 0, "changes", fields))));
        }
        master.patch("product", "MAN", mapper.valueToTree(Map.of("version", 0, "changes", Map.of("category", "其他"))));
        assertThat(str("select category from md_product where code='MAN'")).isEqualTo("其他");
        master.patch("product", "MAN", mapper.valueToTree(Map.of("version", 1, "changes",
            Map.of("categoryId", id, "category", "球销"))));
        master.audit("product", "MAN", null);
        assertThat(imports.confirm(preview("A").id(), 1, 20).committedRows()).isOne();
        assertThat(db.queryForObject("select count(*) from md_product where code in ('MAN','IM') and category='球销' and product_category_id=?::uuid", Integer.class, id)).isEqualTo(2);
        assertThat(str("select count(*) from md_product where code='BAD'")).isEqualTo("0");
    }

    @Test void sameTextDistinctDictionaries() throws Exception {
        presets();
        product("MAN");
        master.patch("product", "MAN", mapper.readTree("""
            {"version":0,"changes":{"category":"球销","name":"球销","spec":"S"}}
            """));
        var job = preview();
        assertThat(job.validRows()).as(job.rows().toString()).isOne();
        assertThat(imports.confirm(job.id(), 1, 20).committedRows()).isOne();
        for (var code : List.of("MAN", "IM")) master.audit("product", code, null);
        db.update("update md_product set name='球销' where code='P'");
        db.update("update md_product set category='球销' where code='Q'");
        var filters = """
            {"category":{"operator":"等于","value":"球销"},"name":{"operator":"等于","value":"球销"}}
            """;
        var result = lists.query(new ListQueryRequest("product-master-list", "", "", 1, 20, "header", "", "",
            filters, "", "", "", "", "", "", "", "", false), rows);
        assertThat(result.rows()).extracting(row -> row.get("code").toString()).containsExactlyInAnyOrder("MAN", "IM");
        db.update("update md_product set is_produce=false,is_subcontract=(code='IM') where code in ('MAN','IM')");
        var parents = lists.query(new ListQueryRequest("product-master-selector", "", "", 1, 1, "header", "", "",
            filters.trim().replace("}}", "},\"bomParent\":{\"operator\":\"等于\",\"value\":\"是\"}}"),
            "", "", "", "", "", "", "", "", false), rows);
        assertThat(parents.total()).isEqualTo(1);
        assertThat(parents.rows().getFirst().get("code")).isEqualTo("IM");
        tenant();
        rejects(400, () -> product("MAN"));
        assertThat(preview().errorRows()).isOne();
        presets();
        product("MAN");
    }

    @Test void rejectUnavailablePresetsAndRecheckConfirmation() throws Exception {
        presets();
        product("MAN");
        for (var table : List.of("md_product_name", "md_product_category")) {
            for (var invalid : List.of("enabled=false", "audit_status='DRAFT'", "name='已移走'")) {
                var job = preview();
                assertThat(job.canConfirm()).isTrue();
                db.update("update " + table + " set " + invalid + " where name='球销'");
                // Import resolves categories by code, so simulate a missing category code as well.
                if (table.equals("md_product_category") && invalid.startsWith("name")) {
                    db.update("update md_product_category set code='MOVED' where code='CAT'");
                }
                rejects(400, () -> product("BAD"));
                assertThat(preview().errorRows()).isOne();
                rejects(409, () -> imports.confirm(job.id(), 1, 20));
                var changedField = table.equals("md_product_name") ? "name" : "category";
                var patch = mapper.createObjectNode().put("version", 0);
                patch.putObject("changes").put(changedField, "球销");
                rejects(changedField.equals("name") ? 409 : 400, () -> master.patch("product", "MAN", patch));
                rejects(409, () -> master.patch("product", "MAN", mapper.readTree("""
                    {"version":0,"changes":{"spec":"bad"}}
                    """)));
                rejects(409, () -> master.audit("product", "MAN", null));
                assertThat(str("select audit_status from md_product where code='MAN'")).isEqualTo("DRAFT");
                db.update("update " + table + " set enabled=true, audit_status='AUDITED', name='球销', code=? where code in ('CAT','MOVED','NAME')",
                    table.equals("md_product_name") ? "NAME" : "CAT");
            }
        }
        assertThat(str("select count(*) from md_product where code in ('BAD','IM')")).isEqualTo("0");
    }

    @Test void nameVersionAndReferenceProtection() throws Exception {
        presets();
        rejects(400, () -> master.reverseAudit("productName", "NAME", null));
        rejects(409, () -> master.audit("productName", "NAME", 0L));
        rejects(409, () -> master.reverseAudit("productName", "NAME", 0L));
        rejects(409, () -> master.delete("productName", "NAME", 0L));
        for (var status : List.of("启用", "禁用"))
            rejects(409, () -> master.updateStatus("productName", "NAME", Map.of("status", status), 0L));
        master.reverseAudit("productName", "NAME", 1L);
        rejects(409, () -> master.update("productName", "NAME", mapper.readTree("""
            {"name":"改名","expectedVersion":1}
            """)));
        rejects(409, () -> master.patch("productName", "NAME", mapper.readTree("""
            {"version":1,"changes":{"remark":"旧修改"}}
            """)));
        master.patch("productName", "NAME", mapper.readTree("""
            {"version":2,"changes":{"remark":"当前修改"}}
            """));
        master.audit("productName", "NAME", 3L);
        product("MAN");
        rejects(409, () -> master.update("productName", "NAME", mapper.readTree("""
            {"name":"改名","expectedVersion":4}
            """)));
        rejects(409, () -> master.reverseAudit("productName", "NAME", 4L));
        rejects(409, () -> master.delete("productName", "NAME", 4L));
        rejects(409, () -> master.updateStatus("productName", "NAME", Map.of("status", "禁用"), 4L));
        assertThat(str("select name from md_product_name where version=4 and enabled and audit_status='AUDITED'")).isEqualTo("球销");
    }

    @Test void httpCategoryAuditChecksCreatedIdentityAndVersion() throws Exception {
        var fresh = master.create("productCategory", Map.of("code", "NEW", "name", "转向件"));
        assertThat(master.audit("productCategory", "NEW", 0L, id(fresh)))
            .containsEntry("id", id(fresh)).containsEntry("auditStatus", "已审核");

        var draft = master.create("productCategory", Map.of("code", "INLINE", "name", "底盘件"));
        var id = id(draft);
        var version = draft.get("version").toString();
        assertThat(version).isEqualTo("0");
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);

        assertThat(categoryAudit(UUID.randomUUID().toString(), version)).isEqualTo(409);
        assertThat(categoryAudit(id, null)).isEqualTo(400);
        assertThat(categoryAudit(id, "-1")).isEqualTo(400);
        var state = "select audit_status || ':' || version from md_product_category where code='INLINE'";
        assertThat(str(state)).isEqualTo("DRAFT:0");

        master.patch("productCategory", "INLINE", mapper.readTree("""
            {"version":0,"changes":{"remark":"另一维护人的修改"}}
            """));
        assertThat(categoryAudit(id, version)).isEqualTo(409);
        assertThat(categoryAudit(null, version)).isEqualTo(409);
        assertThat(str(state)).isEqualTo("DRAFT:1");
        assertThat(categoryAudit(id, "1")).isEqualTo(200);
        assertThat(str(state)).isEqualTo("AUDITED:2");
    }

    private int categoryAudit(String expectedId, String expectedVersion) throws Exception {
        var request = post("/api/master-data/productCategory/INLINE/audit")
            .header("X-Account-Set-Id", firstTenant.get("id"))
            .sessionAttr(CurrentSessionService.SESSION_USERNAME, user);
        if (expectedId != null) request.param("expectedId", expectedId);
        if (expectedVersion != null) request.param("expectedVersion", expectedVersion);
        TenantContext.clear();
        try {
            return http.perform(request).andReturn().getResponse().getStatus();
        } finally {
            TenantContext.setTenant(firstTenant);
            login();
        }
    }

    @Test void httpLifecycleChecksDisplayedVersion() throws Exception {
        presets();
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        var path = "/api/master-data/productName/NAME";
        for (var request : List.of(post(path + "/reverse"), post(path + "/audit"), delete(path),
            patch(path + "/status").contentType("application/json").content("{\"status\":\"禁用\"}"))) {
            assertThat(http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME, user)
                .param("expectedVersion", "0")).andReturn().getResponse().getStatus()).isEqualTo(409);
        }
        var response = http.perform(post(path + "/reverse").header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME, user)
            .param("expectedVersion", "1")).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(mapper.readTree(response.getContentAsByteArray()).path("version").asLong()).isEqualTo(2);
    }

    @Test void inventoryCanReadBothButCannotWrite() throws Exception {
        presets();
        var role = "READ_" + UUID.randomUUID();
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        var id = registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id", UUID.class, role, role);
        try {
            TenantContext.clear();
            registry.update("insert into sys_permission(role_id,permission_code) values (?,'inventory.stock.view')", id);
            for (var prefix : List.of("product-category", "product-name")) {
                for (var suffix : List.of("-selector", "-selector/export.csv", "-list", "-list/export.csv")) {
                    var key = prefix + suffix;
                    var response = http.perform(get("/api/lists/" + key)
                        .header("X-Account-Set-Id", session.currentAccountSet().get("id"))
                        .sessionAttr(CurrentSessionService.SESSION_USERNAME, user)).andReturn().getResponse();
                    boolean selector = suffix.equals("-selector");
                    assertThat(response.getStatus()).as(key).isEqualTo(selector ? 200 : 403);
                    if (selector) {
                        assertThat(mapper.readTree(response.getContentAsByteArray()).path("rows").toString()).contains("球销");
                    }
                }
            }
            var path = "/api/master-data/productName/NAME";
            for (var request : List.of(post("/api/master-data/productCategory"), post("/api/master-data/productName"),
                post(path + "/audit"), post(path + "/reverse"), patch(path), put(path), patch(path + "/status"), delete(path))) {
                assertThat(http.perform(request.header("X-Account-Set-Id",session.currentAccountSet().get("id")).sessionAttr(CurrentSessionService.SESSION_USERNAME, user)
                    .contentType("application/json").content("{}")).andReturn().getResponse().getStatus()).isEqualTo(403);
            }
        } finally {
            registry.update("delete from sys_permission where role_id=?", id);
            registry.update("delete from sys_role where id=?", id);
        }
    }

    @Test void selectorDoesNotGrantProductLedger() throws Exception {
        db.update("UPDATE md_product SET enabled=false WHERE code='Q'");
        db.update("UPDATE md_product SET audit_status='DRAFT' WHERE code='R'");
        var role="PICK_"+UUID.randomUUID();
        var roleId=registry.queryForObject("insert into sys_role(code,name) values (?,?) returning id",UUID.class,role,role);
        when(session.currentRoleCode()).thenReturn(role);
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        TenantContext.clear();
        try {
            for (String grant:List.of("purchase.order.create","sales.order.read","production.document.create",
                    "inventory.stock_transfer.read","inventory.opening_stock.manage","master.data.manage",
                    "master.customerMaterialPrice.manage","master.product.write")) {
                registry.update("delete from sys_permission where role_id=?",roleId);
                registry.update("insert into sys_permission(role_id,permission_code) values (?,?)",roleId,grant);
                for (String key:List.of("product-master-selector","product-master-selector/export.csv","product-master-list")) {
                    var res=http.perform(get("/api/lists/"+key).header("X-Account-Set-Id",firstTenant.get("id"))
                        .sessionAttr(CurrentSessionService.SESSION_USERNAME,user)).andReturn().getResponse();
                    boolean pick=key.equals("product-master-selector");
                    assertThat(res.getStatus()).as(grant+" "+key).isEqualTo(pick?200:403);
                    if (!pick) continue;
                    var options=mapper.readTree(res.getContentAsByteArray()).path("rows");
                    assertThat(options.size()).isOne();
                    assertThat(options.get(0).path("code").asText()).isEqualTo("P");
                    assertThat(options.toString()).doesNotContain("costPrice","purchasePrice","remark","drawingFileName","version");
                }
            }
        } finally {
            registry.update("delete from sys_permission where role_id=?",roleId);
            registry.update("delete from sys_role where id=?",roleId);
        }
    }

    @Test void dictionaryDraftDeletionAndNameConflict() throws Exception {
        var row=master.create("productCategory",Map.of("code","CAT391","name","测试391"));
        org.assertj.core.api.Assertions.assertThatThrownBy(()->master.create("productCategory",Map.of("code","CAT392","name","测试391")))
            .hasMessageContaining("名称“测试391”已存在");
        master.audit("productCategory","CAT391",0L,id(row));
        rejects(409,()->master.delete("productCategory","CAT391",1L));
        master.reverseAudit("productCategory","CAT391",1L);
        master.create("warehouse",Map.of("code","W391","name","测试仓391"));
        db.update("UPDATE md_product_category SET default_warehouse_code='W391' WHERE code='CAT391'");
        assertThatThrownBy(()->master.delete("warehouse","W391",0L)).isInstanceOfSatisfying(
            org.springframework.web.server.ResponseStatusException.class, failure->{
                assertThat(failure.getStatusCode().value()).isEqualTo(409);
                assertThat(failure.getReason()).contains("该资料已被业务引用，无法删除，请改用停用");
            });
        master.delete("productCategory","CAT391",2L);
        assertThat(str("SELECT count(*) FROM md_product_category WHERE code='CAT391'")).isEqualTo("0");
        rejects(400,()->master.delete("warehouse","W391",null));
        rejects(409,()->master.delete("warehouse","W391",1L));
        master.delete("warehouse","W391",0L);
        assertThat(str("SELECT count(*) FROM sys_operation_log WHERE action_code='DELETE' AND target_no='W391' AND success")).isEqualTo("1");
        master.create("productCategory",Map.of("code","DUP1","name","同名校验"));
        master.create("productCategory",Map.of("code","DUP2","name","原名校验"));
        when(session.currentAccountSet()).thenReturn(firstTenant);
        when(session.isAuthenticated()).thenReturn(true);
        assertThat(str("SELECT count(*) FROM md_warehouse WHERE code='W391'")).isEqualTo("0");
        TenantContext.clear();
        var conflict=http.perform(patch("/api/master-data/productCategory/DUP2").header("X-Account-Set-Id",firstTenant.get("id"))
            .sessionAttr(CurrentSessionService.SESSION_USERNAME,user).contentType("application/json")
            .content(mapper.writeValueAsBytes(Map.of("version",0,"changes",Map.of("name","同名校验"))))).andReturn().getResponse();
        assertThat(conflict.getStatus()).isEqualTo(409);
        assertThat(mapper.readTree(conflict.getContentAsByteArray()).path("message").asText()).contains("名称","同名校验").doesNotContain("编码");
    }
}
