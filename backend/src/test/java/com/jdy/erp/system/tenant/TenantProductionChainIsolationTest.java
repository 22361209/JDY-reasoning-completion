package com.jdy.erp.system.tenant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static com.jdy.erp.testsupport.InventoryTraceAssertions.assertExactLifecycle;
import static com.jdy.erp.testsupport.InventoryTraceAssertions.fact;
import static com.jdy.erp.testsupport.InventoryTraceAssertions.reversal;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import com.jdy.erp.inventory.application.OpeningStockService;
import com.jdy.erp.shared.application.ProductSnapshotService;
import com.jdy.erp.shared.application.ProductSnapshotService.Capability;
import com.jdy.erp.system.application.list.StubListSeedRowsProvider;
import com.jdy.erp.system.application.list.ListQueryRequest;
import com.jdy.erp.system.application.list.ListQueryContractRegistry;
import com.jdy.erp.system.application.list.ListQuerySupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.jdy.erp.masterdata.api.MasterDataController;
import com.jdy.erp.production.application.MaterialIssueAppService;
import com.jdy.erp.production.application.ProductInAppService;
import com.jdy.erp.production.application.ProductionTaskAppService;
import com.jdy.erp.purchase.application.PurchaseRequisitionAppService;
import com.jdy.erp.reports.api.DocumentOutputController;
import com.jdy.erp.system.api.ListStubController;
import com.jdy.erp.system.application.AccountSetManagementService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.testsupport.IsolatedAdminFixture;
import com.jdy.erp.testsupport.InventoryTraceAssertions.SourceDocument;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

@SpringBootTest
class TenantProductionChainIsolationTest {
    private static final String PARENT_CODE = "A119-PROD-FG";
    private static final String COMPONENT_CODE = "A119-PROD-MAT";
    private static final String SUPPLIER_CODE = "A119-PROD-SUP";
    private static final String DEPARTMENT_CODE = "A119-PROD-DEPT";
    private static final String WAREHOUSE_CODE = "CK-001";
    private static final String FINISHED_WAREHOUSE_CODE = "A186-PROD-FINISH";
    private static final String BOM_CODE = "BOM-A119-PROD";
    private static final String CHILD_BOM_CODE = "BOM-A188-CHILD";
    private static final String RAW_COMPONENT_CODE = "A188-PROD-RAW";

    @Autowired
    private AccountSetManagementService accountSetManagementService;

    @Autowired
    private CurrentSessionService currentSessionService;

    @Autowired
    private MasterDataController masterDataController;

    @Autowired
    private OpeningStockService openingStockService;

    @Autowired
    private ProductionTaskAppService productionTaskAppService;

    @Autowired
    private PurchaseRequisitionAppService purchaseRequisitionAppService;

    @Autowired
    private MaterialIssueAppService materialIssueAppService;

    @Autowired
    private ProductInAppService productInAppService;

    @Autowired
    private ListStubController listStubController;

    @Autowired
    private DocumentOutputController documentOutputController;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    @Qualifier("platformJdbcTemplate")
    private JdbcTemplate platformJdbcTemplate;

    @Autowired
    private TenantDataSourceRegistry tenantDataSourceRegistry;

    @Autowired private ProductSnapshotService productSnapshotService;
    @Autowired private StubListSeedRowsProvider candidates;
    @Autowired private PlatformTransactionManager transactionManager;

    private final List<String> createdCodes = new ArrayList<>();
    private final List<String> createdSchemas = new ArrayList<>();
    private IsolatedAdminFixture.Identity fixture;

    @BeforeEach
    void bindRequest() {
        fixture = IsolatedAdminFixture.create(platformJdbcTemplate, "production");
        useTenant("BLD-TEST");
    }

    @AfterEach
    void cleanUp() {
        TenantContext.clear();
        RequestContextHolder.resetRequestAttributes();
        tenantDataSourceRegistry.close();
        for (var schema : createdSchemas) {
            platformJdbcTemplate.execute("DROP SCHEMA IF EXISTS " + quoteIdentifier(schema) + " CASCADE");
        }
        for (var code : createdCodes) {
            platformJdbcTemplate.update("""
                DELETE FROM sys_user_account_set
                WHERE account_set_id IN (SELECT id FROM sys_account_set WHERE code = ?)
                """, code);
            platformJdbcTemplate.update("DELETE FROM sys_account_set WHERE code = ?", code);
        }
        IsolatedAdminFixture.remove(platformJdbcTemplate, fixture);
    }

    @Test
    void sameCodeCapabilitiesAndCandidatesAreReadFromTheSelectedTenantOnly() {
        var publicBefore = platformJdbcTemplate.queryForList("SELECT * FROM md_product WHERE code=?", COMPONENT_CODE);
        var tenantA = createManagedAccountSet("A210CAPA");
        var tenantB = createManagedAccountSet("A210CAPB");
        useTenant(tenantA);
        var emptyRequest = new ListQueryRequest("product-master-list", "", "", 1, 20, "header", "code", "asc",
            "", "", "", "", "", "", "current", "", "", false);
        var emptyPage = candidates.queryPage(emptyRequest,
            new ListQueryContractRegistry().contractFor(emptyRequest.listKey(), emptyRequest.view()),
            new ListQuerySupport(new ObjectMapper()));
        assertThat(emptyPage.total()).isZero();
        assertThat(emptyPage.rows()).isEmpty();
        createProductionSetup("A210 A母件", "A210 A材料", "A210 A供应商");
        var idA = jdbcTemplate.queryForObject("SELECT id::text FROM md_product WHERE code=?", String.class, COMPONENT_CODE);
        jdbcTemplate.update("UPDATE md_product SET is_purchase=FALSE WHERE code=?", COMPONENT_CODE);
        var filter = "{\"status\":{\"operator\":\"等于\",\"value\":\"启用\"},"
            + "\"auditStatus\":{\"operator\":\"等于\",\"value\":\"已审核\"},"
            + "\"isPurchase\":{\"operator\":\"等于\",\"value\":\"是\"}}";
        var request = new ListQueryRequest("product-master-list", COMPONENT_CODE, "", 1, 20, "header", "code", "asc",
            filter, "", "", "", "", "", "current", "", "", false);
        var registry = new ListQueryContractRegistry();
        var support = new ListQuerySupport(new ObjectMapper());
        assertThat(candidates.queryPage(request, registry.contractFor(request.listKey(), request.view()), support).total()).isZero();
        assertThatThrownBy(() -> new TransactionTemplate(transactionManager).execute(status ->
            productSnapshotService.resolveForReference(null, COMPONENT_CODE, "物料", Capability.PURCHASE)))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("可采购");
        useTenant(tenantB);
        createProductionSetup("A210 B母件", "A210 B材料", "A210 B供应商");
        var productB = new TransactionTemplate(transactionManager).execute(status ->
            productSnapshotService.resolveForReference(null, COMPONENT_CODE, "物料", Capability.PURCHASE));
        assertThat(productB.name()).isEqualTo("A210 B材料");
        assertThat(productB.id()).isNotEqualTo(idA);
        var page = candidates.queryPage(request, registry.contractFor(request.listKey(), request.view()), support);
        assertThat(page.total()).isOne();
        assertThat(page.rows().getFirst().get("id")).isEqualTo(productB.id());
        assertThatThrownBy(() -> new TransactionTemplate(transactionManager).execute(status ->
            productSnapshotService.resolveForReference(idA, null, "物料", Capability.PURCHASE)))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("不存在");
        useTenant(tenantA);
        assertThat(candidates.queryPage(request, registry.contractFor(request.listKey(), request.view()), support).total()).isZero();
        assertThat(platformJdbcTemplate.queryForList("SELECT * FROM md_product WHERE code=?", COMPONENT_CODE)).isEqualTo(publicBefore);
    }

    @Test
    void productionPlanTaskIssueCompletionAndKitAnalysisAreTenantScoped() {
        var tenantA = createManagedAccountSet("A119PRA");
        var tenantB = createManagedAccountSet("A119PRB");

        useTenant(tenantA);
        createProductionSetup("A119 账套A母件", "A119 账套A子件", "A119 账套A供应商");
        saveComponentOpeningStock(new BigDecimal("30"));
        createAuditedBom("A188-A-材料快照");
        var planNoA = createPlan(new BigDecimal("5"), "A188-A-成品快照");
        assertKitAnalysis(planNoA, "A119 账套A子件", "10.0000", "30.0000", "0.0000");
        var taskBillNoA = pushDownPlanAndAssertPurchaseRequisition(planNoA, "A119 账套A供应商", "10.0000");
        assertTaskRemarkSnapshots(taskBillNoA, "A188-A-成品快照", "A188-A-材料快照");
        var issueNoA = saveAndAuditIssue(taskBillNoA);
        assertTargetLineRemark("production_material_issue", "production_material_issue_line", "issue_id", issueNoA, "A188-A-材料快照");
        assertBalance(COMPONENT_CODE, "20.0000", "0.0000", "20.0000");
        var productInNoA = completeFromIssue(issueNoA, new BigDecimal("5"));
        assertTargetLineRemark("production_completion", "production_completion_line", "completion_id", productInNoA, "A188-A-成品快照");
        assertExactLifecycle(
            jdbcTemplate,
            productInDocument(productInNoA),
            "PRODUCTION_COMPLETION", PARENT_CODE, WAREHOUSE_CODE,
            fact("PRODUCTION_COMPLETE", "AUDIT", "5", "5")
        );
        productInAppService.reverse(productInNoA);
        assertExactLifecycle(
            jdbcTemplate,
            productInDocument(productInNoA),
            "PRODUCTION_COMPLETION", PARENT_CODE, WAREHOUSE_CODE,
            fact("PRODUCTION_COMPLETE", "AUDIT", "5", "5"),
            reversal("PRODUCTION_COMPLETE_REVERSE", "REVERSE", "-5", "0", 0)
        );
        productInAppService.audit(productInNoA);
        assertExactLifecycle(
            jdbcTemplate,
            productInDocument(productInNoA),
            "PRODUCTION_COMPLETION", PARENT_CODE, WAREHOUSE_CODE,
            fact("PRODUCTION_COMPLETE", "AUDIT", "5", "5"),
            reversal("PRODUCTION_COMPLETE_REVERSE", "REVERSE", "-5", "0", 0),
            fact("PRODUCTION_COMPLETE", "AUDIT", "5", "5")
        );
        assertBalance(PARENT_CODE, "5.0000", "0.0000", "5.0000");
        assertKitAnalysis(planNoA, "A119 账套A子件", "10.0000", "20.0000", "0.0000");
        assertListContainsSingle("production-plan-list", "A119 账套A母件", planNoA);
        assertListContainsSingle("production-task-list", taskBillNoA, taskBillNoA);
        assertListContainsSingle("material-issue-list", issueNoA, issueNoA);
        assertListContainsSingle("product-in-list", productInNoA, productInNoA);

        useTenant(tenantB);
        createProductionSetup("A119 账套B母件", "A119 账套B子件", "A119 账套B供应商");
        saveComponentOpeningStock(new BigDecimal("4"));
        createAuditedBom("A188-B-材料快照");
        var planNoB = createPlan(BigDecimal.ONE, "A188-B-成品快照");
        assertKitAnalysis(planNoB, "A119 账套B子件", "2.0000", "4.0000", "0.0000");
        var taskBillNoB = pushDownPlanAndAssertPurchaseRequisition(planNoB, "A119 账套B供应商", "2.0000");
        assertTaskRemarkSnapshots(taskBillNoB, "A188-B-成品快照", "A188-B-材料快照");
        var issueNoB = saveAndAuditIssue(taskBillNoB);
        assertTargetLineRemark("production_material_issue", "production_material_issue_line", "issue_id", issueNoB, "A188-B-材料快照");
        assertBalance(COMPONENT_CODE, "2.0000", "0.0000", "2.0000");
        var productInNoB = completeFromIssue(issueNoB, BigDecimal.ONE);
        assertTargetLineRemark("production_completion", "production_completion_line", "completion_id", productInNoB, "A188-B-成品快照");
        assertExactLifecycle(
            jdbcTemplate,
            productInDocument(productInNoB),
            "PRODUCTION_COMPLETION", PARENT_CODE, WAREHOUSE_CODE,
            fact("PRODUCTION_COMPLETE", "AUDIT", "1", "1")
        );
        assertBalance(PARENT_CODE, "1.0000", "0.0000", "1.0000");
        assertThat(countProductsNamed("A119 账套A母件")).isZero();
        assertThat(countProductsNamed("A119 账套A子件")).isZero();
        assertListContainsSingle("production-plan-list", "A119 账套B母件", planNoB);
        assertListContainsSingle("production-task-list", taskBillNoB, taskBillNoB);

        useTenant(tenantA);
        assertKitAnalysis(planNoA, "A119 账套A子件", "10.0000", "20.0000", "0.0000");
        assertBalance(COMPONENT_CODE, "20.0000", "0.0000", "20.0000");
        assertBalance(PARENT_CODE, "5.0000", "0.0000", "5.0000");
        assertStoredTaskRemarkSnapshots(taskBillNoA, "A188-A-成品快照", "A188-A-材料快照");
        assertTargetLineRemark("production_material_issue", "production_material_issue_line", "issue_id", issueNoA, "A188-A-材料快照");
        assertTargetLineRemark("production_completion", "production_completion_line", "completion_id", productInNoA, "A188-A-成品快照");
        assertThat(countProductsNamed("A119 账套B母件")).isZero();
        assertThat(countProductsNamed("A119 账套B子件")).isZero();
        assertListContainsSingle("production-plan-list", "A119 账套A母件", planNoA);
        assertListContainsSingle("product-in-list", productInNoA, productInNoA);
    }

    @Test
    void materialIssueDraftKeepsRequestedQtyAndShowsTaskContext() {
        var tenant = createManagedAccountSet("A119PRQ");
        useTenant(tenant);
        createProductionSetup("A119 数量母件", "A119 数量子件", "A119 数量供应商");
        saveComponentOpeningStock(new BigDecimal("30"));
        createAuditedBom();
        var planNo = createPlan(new BigDecimal("5"));
        var taskBillNo = pushDownPlanAndAssertPurchaseRequisition(planNo, "A119 数量供应商", "10.0000");

        @SuppressWarnings("unchecked")
        var previewDocument = (Map<String, Object>) materialIssueAppService.previewFromTask(taskBillNo).get("document");
        assertThat(previewDocument)
            .containsOnlyKeys("sourceOrderNo", "billDate", "department")
            .containsEntry("sourceOrderNo", taskBillNo)
            .containsEntry("department", DEPARTMENT_CODE);
        assertThat(previewDocument.get("billDate"))
            .isEqualTo(jdbcTemplate.queryForObject("SELECT to_char(CURRENT_DATE, 'YYYY-MM-DD')", String.class));

        @SuppressWarnings("unchecked")
        var taskDocument = (Map<String, Object>) productionTaskAppService.taskDetail(taskBillNo).get("document");
        assertThat(taskDocument)
            .containsEntry("billNo", taskBillNo)
            .containsEntry("planNo", planNo)
            .containsEntry("sourceKind", "PLAN_ROOT");
        assertThat(taskDocument.get("planLineNo")).isEqualTo(1);

        var savedIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null,
            taskBillNo,
            WAREHOUSE_CODE,
            List.of(new MaterialIssueAppService.IssueLineRequest(null, null, COMPONENT_CODE, WAREHOUSE_CODE, new BigDecimal("3")))
        ));
        var issueNo = generatedBillNo(savedIssue, "生产领料单");

        var detail = materialIssueAppService.detail(issueNo);
        @SuppressWarnings("unchecked")
        var productInfo = (Map<String, Object>) detail.get("productInfo");
        assertThat(productInfo.get("productCode")).isEqualTo(PARENT_CODE);
        assertDecimal(productInfo.get("taskQty"), "5.0000");
        assertDecimal(productInfo.get("remainingQty"), "5.0000");

        @SuppressWarnings("unchecked")
        var lines = (List<Map<String, Object>>) detail.get("lines");
        assertThat(lines)
            .singleElement()
            .satisfies(row -> {
                assertThat(row.get("productCode")).isEqualTo(COMPONENT_CODE);
                assertDecimal(row.get("remainingQty"), "10.0000");
                assertDecimal(row.get("stockAvailable"), "30.0000");
                assertDecimal(row.get("qty"), "3.0000");
            });
    }

    @Test
    void productionDocumentProductInfoAndCompletionRemarkPersistAcrossLifecycle() {
        var tenant = createManagedAccountSet("A186HDR");
        useTenant(tenant);
        createProductionSetup("A186 产品信息母件", "A186 产品信息子件", "A186 产品信息供应商");
        saveComponentOpeningStock(new BigDecimal("4"));
        createAuditedBom();
        var planNo = createPlan(BigDecimal.ONE);
        jdbcTemplate.update("""
            UPDATE md_product
            SET name = 'A186 主档漂移名称', spec = 'A186-DRIFT', unit = 'BOX'
            WHERE code = ?
            """, PARENT_CODE);
        var taskBillNo = pushDownPlanAndAssertPurchaseRequisition(planNo, "A186 产品信息供应商", "2.0000");
        assertThat(jdbcTemplate.queryForObject(
            "SELECT product_unit_snapshot FROM production_task WHERE bill_no = ?",
            String.class,
            taskBillNo
        )).isEqualTo("PCS");
        try {
            jdbcTemplate.execute("ALTER TABLE production_task DISABLE TRIGGER USER");
            jdbcTemplate.update("""
                UPDATE production_task
                SET product_code_snapshot = '',
                    product_name_snapshot = '',
                    product_unit_snapshot = ''
                WHERE bill_no = ?
                """, taskBillNo);
            assertThat(jdbcTemplate.queryForMap("""
                SELECT product_code_snapshot AS code,
                       product_name_snapshot AS name,
                       product_unit_snapshot AS unit
                FROM production_task
                WHERE bill_no = ?
                """, taskBillNo))
                .containsEntry("code", "")
                .containsEntry("name", "")
                .containsEntry("unit", "");
        } finally {
            jdbcTemplate.execute("ALTER TABLE production_task ENABLE TRIGGER USER");
        }
        assertProductionProductInfo(
            productionTaskAppService.taskDetail(taskBillNo),
            "A186 产品信息母件",
            WAREHOUSE_CODE,
            "1.0000"
        );
        assertProductionProductInfo(
            materialIssueAppService.previewFromTask(taskBillNo),
            "A186 产品信息母件",
            WAREHOUSE_CODE,
            "1.0000"
        );
        var issueLines = List.of(new MaterialIssueAppService.IssueLineRequest(
            null,
            null,
            null,
            WAREHOUSE_CODE,
            null
        ));
        var legacyRequest = new MaterialIssueAppService.IssueDraftRequest(
            null,
            taskBillNo,
            WAREHOUSE_CODE,
            issueLines
        );
        assertThat(legacyRequest.remark()).isNull();
        var legacySaved = materialIssueAppService.issue(
            taskBillNo,
            new MaterialIssueAppService.IssueRequest(null, WAREHOUSE_CODE)
        );
        var legacyIssueNo = generatedBillNo(legacySaved, "旧快捷入口生产领料单");
        assertThat(jdbcTemplate.queryForObject(
            "SELECT remark FROM production_material_issue WHERE bill_no = ?",
            String.class,
            legacyIssueNo
        )).isNull();
        assertHeaderRemark(materialIssueAppService.detail(legacyIssueNo), "");

        var createdIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null,
            taskBillNo,
            WAREHOUSE_CODE,
            "A187 生产领料创建备注",
            issueLines
        ));
        var issueNo = generatedBillNo(createdIssue, "A187 生产领料备注单");
        assertHeaderRemark(materialIssueAppService.detail(issueNo), "A187 生产领料创建备注");
        var updatedIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            "A187 生产领料更新备注",
            issueLines
        ));
        assertThat(updatedIssue.get("id")).isEqualTo(createdIssue.get("id"));
        assertThat(updatedIssue.get("billNo")).isEqualTo(createdIssue.get("billNo"));
        assertHeaderRemark(materialIssueAppService.detail(issueNo), "A187 生产领料更新备注");
        materialIssueAppService.audit(issueNo);
        assertHeaderRemark(materialIssueAppService.detail(issueNo), "A187 生产领料更新备注");

        assertProductionProductInfo(
            materialIssueAppService.detail(issueNo),
            "A186 产品信息母件",
            WAREHOUSE_CODE,
            "1.0000"
        );
        materialIssueAppService.reverse(issueNo);
        assertHeaderRemark(materialIssueAppService.detail(issueNo), "A187 生产领料更新备注");
        materialIssueAppService.audit(issueNo);
        assertHeaderRemark(materialIssueAppService.detail(issueNo), "A187 生产领料更新备注");

        var created = productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            null,
            taskBillNo,
            BigDecimal.ONE,
            "A186 产品入库创建备注",
            null
        ));
        var billNo = generatedBillNo(created, "产品入库单");
        assertCompletionHeader(billNo, "A186 产品入库创建备注", "1.0000");
        var updated = productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            billNo,
            taskBillNo,
            BigDecimal.ONE,
            "A186 产品入库更新备注",
            null
        ));
        assertThat(updated.get("id")).isEqualTo(created.get("id"));
        assertThat(updated.get("billNo")).isEqualTo(created.get("billNo"));
        assertCompletionHeader(billNo, "A186 产品入库更新备注", "1.0000");

        productInAppService.audit(billNo);
        assertCompletionHeader(billNo, "A186 产品入库更新备注", "0.0000");
        productInAppService.reverse(billNo);
        assertCompletionHeader(billNo, "A186 产品入库更新备注", "1.0000");
    }

    @Test
    void taskRemarkSnapshotsUseExactPlanBomChildAndManualSources() {
        var tenant = createManagedAccountSet("A188SRC");
        useTenant(tenant);
        createMultilevelRemarkSetup();

        var savedPlan = productionTaskAppService.createPlan(new ProductionTaskAppService.PlanRequest(
            null,
            null,
            null,
            null,
            null,
            "SELF",
            null,
            null,
            List.of(new ProductionTaskAppService.PlanLineRequest(
                null,
                PARENT_CODE,
                BOM_CODE,
                WAREHOUSE_CODE,
                BigDecimal.ONE,
                DEPARTMENT_CODE,
                "2026-08-31",
                true,
                true,
                "A188-ROOT-PRODUCT"
            ))
        ));
        var planNo = generatedBillNo(savedPlan, "A188 多层生产计划");
        productionTaskAppService.auditPlan(planNo);
        var pushed = productionTaskAppService.pushDownPlan(planNo);
        @SuppressWarnings("unchecked")
        var tasks = (List<Map<String, Object>>) pushed.get("productionTasks");
        assertThat(tasks).hasSize(2);
        var rootTask = tasks.stream()
            .filter(task -> "PLAN_ROOT".equals(String.valueOf(task.get("sourceKind"))))
            .findFirst()
            .orElseThrow();
        var childTask = tasks.stream()
            .filter(task -> "BOM_CHILD".equals(String.valueOf(task.get("sourceKind"))))
            .findFirst()
            .orElseThrow();
        var rootTaskNo = String.valueOf(rootTask.get("billNo"));
        var childTaskNo = String.valueOf(childTask.get("billNo"));
        assertTaskRemarkSnapshots(rootTaskNo, "A188-ROOT-PRODUCT", "A188-CHILD-PRODUCT");
        assertTaskRemarkSnapshots(childTaskNo, "A188-CHILD-PRODUCT", "A188-CHILD-MATERIAL");
        assertThat(jdbcTemplate.queryForObject("""
            SELECT source_bom_line_id::text
            FROM production_task
            WHERE bill_no = ?
            """, String.class, childTaskNo)).isEqualTo(jdbcTemplate.queryForObject("""
            SELECT line.id::text
            FROM prod_bom_line line
            JOIN prod_bom bom ON bom.id = line.bom_id
            WHERE bom.code = ? AND line.line_no = 1
            """, String.class, BOM_CODE));

        var manualDraftId = UUID.randomUUID().toString();
        var manual = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            null,
            null,
            CHILD_BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            null,
            manualDraftId,
            "A188-MANUAL-PRODUCT"
        ));
        var manualTaskNo = generatedBillNo(manual, "A188 手工生产任务");
        assertTaskRemarkSnapshots(manualTaskNo, "A188-MANUAL-PRODUCT", "A188-CHILD-MATERIAL");
        var legacyManualRetry = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            manualTaskNo,
            null,
            CHILD_BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            null,
            manualDraftId
        ));
        assertThat(legacyManualRetry.get("productLineRemark")).isEqualTo("A188-MANUAL-PRODUCT");
        assertTaskRemarkSnapshots(manualTaskNo, "A188-MANUAL-PRODUCT", "A188-CHILD-MATERIAL");
        productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            manualTaskNo,
            null,
            CHILD_BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            null,
            manualDraftId,
            ""
        ));
        assertThat(jdbcTemplate.queryForObject("""
            SELECT product_line_remark_snapshot IS NULL
            FROM production_task
            WHERE bill_no = ?
            """, Boolean.class, manualTaskNo)).isTrue();
        @SuppressWarnings("unchecked")
        var manualProductInfo = (Map<String, Object>) productionTaskAppService.taskDetail(manualTaskNo).get("productInfo");
        assertThat(manualProductInfo.get("productLineRemark")).isEqualTo("");
        productionTaskAppService.auditTask(manualTaskNo);
        var manualIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null, manualTaskNo, WAREHOUSE_CODE, null, null
        ));
        var manualIssueNo = generatedBillNo(manualIssue, "A188 历史空备注领料单");
        materialIssueAppService.audit(manualIssueNo);
        assertProductInSelectorRemark(manualTaskNo, "");
        var manualCompletion = productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            null, manualTaskNo, null, null, null
        ));
        var manualCompletionNo = generatedBillNo(manualCompletion, "A188 历史空备注产品入库单");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", manualCompletionNo))
            .containsExactly((String) null);
        assertDetailLineRemarks(productInAppService.detail(manualCompletionNo), "");

        assertThatThrownBy(() -> productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            rootTaskNo,
            "SCJH-NOT-THE-SOURCE",
            BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            1,
            null,
            "SHOULD-NOT-APPLY"
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("不能更换来源计划");
        assertTaskRemarkSnapshots(rootTaskNo, "A188-ROOT-PRODUCT", "A188-CHILD-PRODUCT");

        jdbcTemplate.update("UPDATE prod_bom_line SET line_remark = 'A188-LATER-SOURCE' WHERE bom_id IN (SELECT id FROM prod_bom WHERE code IN (?, ?))", BOM_CODE, CHILD_BOM_CODE);
        jdbcTemplate.update("UPDATE production_plan_line SET line_remark = 'A188-LATER-PLAN' WHERE plan_id = (SELECT id FROM production_plan WHERE bill_no = ?)", planNo);
        assertTaskRemarkSnapshots(rootTaskNo, "A188-ROOT-PRODUCT", "A188-CHILD-PRODUCT");
        assertTaskRemarkSnapshots(childTaskNo, "A188-CHILD-PRODUCT", "A188-CHILD-MATERIAL");
    }

    @Test
    void productionLineRemarksKeepFrozenSourceExplicitTargetAndIssueTrace() {
        var tenant = createManagedAccountSet("A188LRM");
        useTenant(tenant);
        createProductionSetup("A188 行备注母件", "A188 行备注子件", "A188 行备注供应商");
        createAuditedWarehouse(FINISHED_WAREHOUSE_CODE, "A188 第二完工仓");
        saveComponentOpeningStock(new BigDecimal("4"));
        createAuditedBom("A188-MATERIAL-SNAPSHOT");
        var planNo = createPlan(BigDecimal.ONE, "A188-PRODUCT-SNAPSHOT");
        var taskBillNo = pushDownPlanAndAssertPurchaseRequisition(planNo, "A188 行备注供应商", "2.0000");
        assertTaskRemarkSnapshots(taskBillNo, "A188-PRODUCT-SNAPSHOT", "A188-MATERIAL-SNAPSHOT");

        jdbcTemplate.update("""
            UPDATE production_plan_line line
            SET line_remark = 'A188-PLAN-LATER'
            FROM production_plan plan
            WHERE plan.id = line.plan_id
              AND plan.bill_no = ?
            """, planNo);
        jdbcTemplate.update("UPDATE prod_bom_line SET line_remark = 'A188-BOM-LATER' WHERE bom_id = (SELECT id FROM prod_bom WHERE code = ?)", BOM_CODE);
        assertTaskRemarkSnapshots(taskBillNo, "A188-PRODUCT-SNAPSHOT", "A188-MATERIAL-SNAPSHOT");

        var issue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null, taskBillNo, WAREHOUSE_CODE, null, null
        ));
        var issueNo = generatedBillNo(issue, "A188 生产领料单");
        assertTargetLineRemark("production_material_issue", "production_material_issue_line", "issue_id", issueNo, "A188-MATERIAL-SNAPSHOT");
        assertDetailLineRemarks(materialIssueAppService.detail(issueNo), "A188-MATERIAL-SNAPSHOT");

        var customIssueLine = new MaterialIssueAppService.IssueLineRequest(
            1, 1, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, "A188-ISSUE-CUSTOM"
        );
        materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo, taskBillNo, WAREHOUSE_CODE, null, List.of(customIssueLine)
        ));
        materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
                List.of(new MaterialIssueAppService.IssueLineRequest(1, 1, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE))
        ));
        assertTargetLineRemark("production_material_issue", "production_material_issue_line", "issue_id", issueNo, "A188-ISSUE-CUSTOM");
        materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            null,
            List.of(new MaterialIssueAppService.IssueLineRequest(1, 1, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, ""))
        ));
        assertThat(targetLineRemarks("production_material_issue", "production_material_issue_line", "issue_id", issueNo))
            .containsExactly((String) null);
        assertDetailLineRemarks(materialIssueAppService.detail(issueNo), "");
        assertListDetailLineRemarks("material-issue-list", issueNo, "");
        materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            null,
            List.of(new MaterialIssueAppService.IssueLineRequest(1, 1, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, "A188-ISSUE-FINAL"))
        ));
        materialIssueAppService.audit(issueNo);
        assertDetailLineRemarks(materialIssueAppService.detail(issueNo), "A188-ISSUE-FINAL");
        assertListDetailLineRemarks("material-issue-list", issueNo, "A188-ISSUE-FINAL");
        assertProductionLineRemarkOutput("material-issue", issueNo, "A188-ISSUE-FINAL");
        materialIssueAppService.reverse(issueNo);
        assertDetailLineRemarks(materialIssueAppService.detail(issueNo), "A188-ISSUE-FINAL");
        assertListDetailLineRemarks("material-issue-list", issueNo, "A188-ISSUE-FINAL");
        materialIssueAppService.audit(issueNo);

        var secondIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null, taskBillNo, WAREHOUSE_CODE, null, null
        ));
        var secondIssueNo = generatedBillNo(secondIssue, "A188 第二批生产领料单");
        assertTargetLineRemark(
            "production_material_issue", "production_material_issue_line", "issue_id", secondIssueNo, "A188-MATERIAL-SNAPSHOT"
        );
        materialIssueAppService.audit(secondIssueNo);
        assertProductInSelectorRemark(taskBillNo, "A188-PRODUCT-SNAPSHOT");

        var completion = productInAppService.completeFromIssue(issueNo, new ProductInAppService.CompleteRequest(
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.2"), BigDecimal.ONE, null),
                new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.3"), BigDecimal.ONE, null)
            )
        ));
        var completionNo = generatedBillNo(completion, "A188 产品入库单");
        assertDetailLineRemarks(productInAppService.detail(completionNo), "A188-PRODUCT-SNAPSHOT", "A188-PRODUCT-SNAPSHOT");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-PRODUCT-SNAPSHOT", "A188-PRODUCT-SNAPSHOT");

        var customCompletionLines = List.of(
            new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.2"), BigDecimal.ONE, "A188-COMPLETE-ONE"),
            new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.3"), BigDecimal.ONE, "A188-COMPLETE-TWO")
        );
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo, taskBillNo, null, null, customCompletionLines
        ));
        assertThatThrownBy(() -> productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo, taskBillNo, BigDecimal.ONE, null, null
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("省略分录时不能修改完工数量");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        assertThatThrownBy(() -> productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.4"), BigDecimal.ONE, null, 1
                ),
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.6"), BigDecimal.ONE, null, 1
                )
            )
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("行号必须为不重复的正整数");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.2"), BigDecimal.ONE),
                new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.3"), BigDecimal.ONE)
            )
        ));
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.2"), BigDecimal.ONE, ""),
                new ProductInAppService.CompleteLineRequest(null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.3"), BigDecimal.ONE, "")
            )
        ));
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly(null, null);
        assertDetailLineRemarks(productInAppService.detail(completionNo), "", "");
        assertListDetailLineRemarks("product-in-list", completionNo, "", "");
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo, taskBillNo, null, null, customCompletionLines
        ));
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.6"), BigDecimal.ONE, null, 2
                ),
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.4"), BigDecimal.ONE, null, 1
                )
            )
        ));
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.4"), BigDecimal.ONE, null, null
                ),
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.6"), BigDecimal.ONE, null, 1
                )
            )
        ));
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-PRODUCT-SNAPSHOT");
        assertThatThrownBy(() -> productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(new ProductInAppService.CompleteLineRequest(
                null, PARENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, BigDecimal.ONE, null, 999
            ))
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("未知分录行号");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-PRODUCT-SNAPSHOT");
        assertThatThrownBy(() -> productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.4"), BigDecimal.ONE
                ),
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.6"), BigDecimal.ONE
                )
            )
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("分录结构已变化");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-PRODUCT-SNAPSHOT");
        productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo,
            taskBillNo,
            null,
            null,
            List.of(
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, WAREHOUSE_CODE, new BigDecimal("0.2"), BigDecimal.ONE, "A188-COMPLETE-ONE", 1
                ),
                new ProductInAppService.CompleteLineRequest(
                    null, PARENT_CODE, FINISHED_WAREHOUSE_CODE, new BigDecimal("0.3"), BigDecimal.ONE, "A188-COMPLETE-TWO", null
                )
            )
        ));

        var sourceIdentity = jdbcTemplate.queryForMap("""
            SELECT task_id::text AS "taskId", source_issue_id::text AS "sourceIssueId"
            FROM production_completion
            WHERE bill_no = ?
            """, completionNo);
        assertThat(sourceIdentity.get("sourceIssueId")).isEqualTo(issue.get("id"));

        var secondTask = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            null,
            null,
            BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            null,
            UUID.randomUUID().toString(),
            "A188-SECOND-TASK"
        ));
        var secondTaskNo = generatedBillNo(secondTask, "A188 第二生产任务");
        productionTaskAppService.auditTask(secondTaskNo);
        assertThatThrownBy(() -> productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            completionNo, secondTaskNo, BigDecimal.ONE, null, null
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("不能更换来源任务");
        assertThat(jdbcTemplate.queryForMap("""
            SELECT task_id::text AS "taskId", source_issue_id::text AS "sourceIssueId"
            FROM production_completion
            WHERE bill_no = ?
            """, completionNo)).isEqualTo(sourceIdentity);
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", completionNo))
            .containsExactly("A188-COMPLETE-ONE", "A188-COMPLETE-TWO");

        productInAppService.audit(completionNo);
        assertDetailLineRemarks(productInAppService.detail(completionNo), "A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        var secondCompletion = productInAppService.saveDraft(new ProductInAppService.ProductInDraftRequest(
            null, taskBillNo, null, null, null
        ));
        var secondCompletionNo = generatedBillNo(secondCompletion, "A188 第二批产品入库单");
        assertTargetLineRemark(
            "production_completion", "production_completion_line", "completion_id", secondCompletionNo, "A188-PRODUCT-SNAPSHOT"
        );
        assertDetailLineRemarks(productInAppService.detail(secondCompletionNo), "A188-PRODUCT-SNAPSHOT");
        productInAppService.reverse(completionNo);
        assertDetailLineRemarks(productInAppService.detail(completionNo), "A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        assertListDetailLineRemarks("product-in-list", completionNo, "A188-COMPLETE-ONE", "A188-COMPLETE-TWO");
        assertProductionLineRemarkOutput("product-in", completionNo, "A188-COMPLETE-ONE");
        assertProductionLineRemarkOutput("product-in", completionNo, "A188-COMPLETE-TWO");
    }

    @Test
    void materialIssueDraftMatchesRequestedQtyBySourceLineNoWhenComponentRepeats() {
        var tenant = createManagedAccountSet("A119DUP");
        useTenant(tenant);
        createProductionSetup("A119 重复母件", "A119 重复子件", "A119 重复供应商");
        saveComponentOpeningStock(new BigDecimal("30"));
        createAuditedDuplicateBom();
        var planNo = createPlan(BigDecimal.ONE);
        var result = productionTaskAppService.pushDownPlan(planNo);
        @SuppressWarnings("unchecked")
        var tasks = (List<Map<String, Object>>) result.get("productionTasks");
        var taskBillNo = String.valueOf(tasks.get(0).get("billNo"));
        productionTaskAppService.auditTask(taskBillNo);

        var savedIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null,
            taskBillNo,
            WAREHOUSE_CODE,
            List.of(
                new MaterialIssueAppService.IssueLineRequest(null, 1, COMPONENT_CODE, WAREHOUSE_CODE, new BigDecimal("1")),
                new MaterialIssueAppService.IssueLineRequest(null, 2, COMPONENT_CODE, WAREHOUSE_CODE, new BigDecimal("2"))
            )
        ));
        var issueNo = generatedBillNo(savedIssue, "生产领料单");

        var detail = materialIssueAppService.detail(issueNo);
        @SuppressWarnings("unchecked")
        var lines = (List<Map<String, Object>>) detail.get("lines");
        assertThat(lines).hasSize(2);
        assertThat(lines).allSatisfy(row -> assertThat(row.get("productCode")).isEqualTo(COMPONENT_CODE));
        assertThat(lines.get(0).get("sourceLineNo")).isEqualTo(1);
        assertDecimal(lines.get(0).get("qty"), "1.0000");
        assertThat(lines.get(1).get("sourceLineNo")).isEqualTo(2);
        assertDecimal(lines.get(1).get("qty"), "2.0000");

        materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            null,
            List.of(new MaterialIssueAppService.IssueLineRequest(
                1, 2, COMPONENT_CODE, WAREHOUSE_CODE, new BigDecimal("2"), "A188-ONLY-SECOND"
            ))
        ));
        assertThat(targetLineRemarks("production_material_issue", "production_material_issue_line", "issue_id", issueNo))
            .containsExactly("A188-ONLY-SECOND");
        assertThatThrownBy(() -> materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            null,
            List.of(new MaterialIssueAppService.IssueLineRequest(
                null, 999, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, "SHOULD-NOT-APPLY"
            ))
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("来源行号不存在");
        assertThatThrownBy(() -> materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            null,
            List.of(
                new MaterialIssueAppService.IssueLineRequest(null, 2, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null),
                new MaterialIssueAppService.IssueLineRequest(null, 2, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null)
            )
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("不重复的正整数");
        assertThatThrownBy(() -> materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            issueNo,
            taskBillNo,
            WAREHOUSE_CODE,
            null,
            List.of(
                new MaterialIssueAppService.IssueLineRequest(null, null, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null),
                new MaterialIssueAppService.IssueLineRequest(null, null, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null),
                new MaterialIssueAppService.IssueLineRequest(null, null, COMPONENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null)
            )
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("不能超过任务用料快照行数");
        assertThat(targetLineRemarks("production_material_issue", "production_material_issue_line", "issue_id", issueNo))
            .containsExactly("A188-ONLY-SECOND");
    }

    @Test
    void redReverseCreatesExplicitNullProductionLineRemarks() {
        var tenant = createManagedAccountSet("A188RED");
        useTenant(tenant);
        createProductionSetup("A188 红冲母件", "A188 红冲子件", "A188 红冲供应商");
        saveComponentOpeningStock(new BigDecimal("20"));
        createAuditedBom("A188-RED-SOURCE");

        var issueTask = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            null, null, BOM_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null, UUID.randomUUID().toString(), "A188-RED-PRODUCT"
        ));
        var issueTaskNo = generatedBillNo(issueTask, "A188 红冲领料任务");
        productionTaskAppService.auditTask(issueTaskNo);
        var issue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null,
            issueTaskNo,
            WAREHOUSE_CODE,
            null,
            List.of(new MaterialIssueAppService.IssueLineRequest(
                1, 1, COMPONENT_CODE, WAREHOUSE_CODE, null, "A188-ISSUE-RED-SOURCE"
            ))
        ));
        var issueNo = generatedBillNo(issue, "A188 红冲生产领料单");
        materialIssueAppService.audit(issueNo);
        var redIssue = materialIssueAppService.redReverse(
            issueNo,
            new MaterialIssueAppService.RedReverseRequest(null)
        );
        var redIssueNo = generatedBillNo(redIssue, "A188 生产领料红字单");
        assertThat(targetLineRemarks("production_material_issue", "production_material_issue_line", "issue_id", redIssueNo))
            .containsExactly((String) null);

        var completionTask = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            null, null, BOM_CODE, WAREHOUSE_CODE, BigDecimal.ONE, null, UUID.randomUUID().toString(), "A188-COMPLETE-RED-SNAPSHOT"
        ));
        var completionTaskNo = generatedBillNo(completionTask, "A188 红冲入库任务");
        productionTaskAppService.auditTask(completionTaskNo);
        var sourceIssue = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null, completionTaskNo, WAREHOUSE_CODE, null, null
        ));
        var sourceIssueNo = generatedBillNo(sourceIssue, "A188 红冲入库来源领料单");
        materialIssueAppService.audit(sourceIssueNo);
        var completion = productInAppService.completeFromIssue(sourceIssueNo, new ProductInAppService.CompleteRequest(
            null,
            BigDecimal.ONE,
            List.of(new ProductInAppService.CompleteLineRequest(
                null, PARENT_CODE, WAREHOUSE_CODE, BigDecimal.ONE, BigDecimal.ONE, "A188-COMPLETE-RED-SOURCE"
            ))
        ));
        var completionNo = generatedBillNo(completion, "A188 红冲产品入库单");
        productInAppService.audit(completionNo);
        var redCompletion = productInAppService.redReverse(
            completionNo,
            new MaterialIssueAppService.RedReverseRequest(null)
        );
        var redCompletionNo = generatedBillNo(redCompletion, "A188 产品入库红字单");
        assertThat(targetLineRemarks("production_completion", "production_completion_line", "completion_id", redCompletionNo))
            .containsExactly((String) null);
    }

    @Test
    void materialIssueReverseRestoresTaskIssuedQtyAndInventory() {
        var tenant = createManagedAccountSet("A119RVI");
        useTenant(tenant);
        createProductionSetup("A119 反审母件", "A119 反审子件", "A119 反审供应商");
        saveComponentOpeningStock(new BigDecimal("30"));
        createAuditedBom();
        var planNo = createPlan(new BigDecimal("5"));
        var taskBillNo = pushDownPlanAndAssertPurchaseRequisition(planNo, "A119 反审供应商", "10.0000");

        var issueNo = saveAndAuditIssue(taskBillNo);
        assertTaskIssued(taskBillNo, "5.0000", "AUDITED");
        assertTaskSnapshotIssued(taskBillNo, "10.0000");
        assertBalance(COMPONENT_CODE, "20.0000", "0.0000", "20.0000");

        materialIssueAppService.reverse(issueNo);

        assertTaskIssued(taskBillNo, "0.0000", "AUDITED");
        assertTaskSnapshotIssued(taskBillNo, "0.0000");
        assertBalance(COMPONENT_CODE, "30.0000", "0.0000", "30.0000");
    }

    @Test
    @Timeout(value = 60, unit = TimeUnit.SECONDS)
    void standaloneTaskDraftIdIsIdempotentAndBlankWarehouseUsesProductDefault() throws Exception {
        var tenant = createManagedAccountSet("A186TID");
        useTenant(tenant);
        createAuditedWarehouse(FINISHED_WAREHOUSE_CODE, "A186 成品仓");
        createProductionSetup(
            "A186 幂等母件",
            "A186 幂等子件",
            "A186 幂等供应商",
            FINISHED_WAREHOUSE_CODE
        );
        saveComponentOpeningStock(new BigDecimal("10"));
        createAuditedBom();

        var draftId = UUID.randomUUID().toString();
        var request = new ProductionTaskAppService.TaskRequest(
            null,
            null,
            BOM_CODE,
            "",
            BigDecimal.ONE,
            null,
            draftId
        );
        var first = productionTaskAppService.createTask(request);
        var sequenceAfterFirstSave = productionTaskSequenceNumber();
        var retried = productionTaskAppService.createTask(request);

        assertThat(retried.get("id")).isEqualTo(first.get("id")).isEqualTo(draftId);
        assertThat(retried.get("billNo")).isEqualTo(first.get("billNo"));
        assertThat(jdbcTemplate.queryForObject(
            "SELECT count(*)::int FROM production_task WHERE id = ?::uuid",
            Integer.class,
            draftId
        )).isOne();
        assertTaskWarehouse(String.valueOf(first.get("billNo")), FINISHED_WAREHOUSE_CODE);

        var changed = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            String.valueOf(first.get("billNo")),
            null,
            BOM_CODE,
            WAREHOUSE_CODE,
            new BigDecimal("2"),
            null,
            draftId
        ));
        assertThat(changed.get("billNo")).isEqualTo(first.get("billNo"));
        assertDecimal(changed.get("qty"), "2.0000");
        assertTaskWarehouse(String.valueOf(first.get("billNo")), WAREHOUSE_CODE);
        var restored = productionTaskAppService.createTask(request);
        assertThat(restored.get("billNo")).isEqualTo(first.get("billNo"));
        assertDecimal(restored.get("qty"), "1.0000");
        assertTaskWarehouse(String.valueOf(first.get("billNo")), FINISHED_WAREHOUSE_CODE);
        assertThat(productionTaskSequenceNumber()).isEqualTo(sequenceAfterFirstSave);

        productionTaskAppService.auditTask(String.valueOf(first.get("billNo")));
        assertThatThrownBy(() -> productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            String.valueOf(first.get("billNo")),
            null,
            BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            null,
            draftId
        )))
            .isInstanceOf(ResponseStatusException.class)
            .hasMessageContaining("不可编辑任务");
        assertTaskWarehouse(String.valueOf(first.get("billNo")), FINISHED_WAREHOUSE_CODE);
        var issueNo = saveAndAuditIssue(String.valueOf(first.get("billNo")));
        var productInNo = completeFromIssue(issueNo, BigDecimal.ONE);
        assertCompletionWarehouse(productInNo, FINISHED_WAREHOUSE_CODE);
        assertBalanceAtWarehouse(PARENT_CODE, FINISHED_WAREHOUSE_CODE, "1.0000");
        assertBalanceAtWarehouse(PARENT_CODE, WAREHOUSE_CODE, "0.0000");
        assertCompletionInventoryTrace(productInNo, FINISHED_WAREHOUSE_CODE, "1.0000");

        var explicit = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            null,
            null,
            BOM_CODE,
            WAREHOUSE_CODE,
            BigDecimal.ONE,
            null,
            UUID.randomUUID().toString()
        ));
        assertTaskWarehouse(String.valueOf(explicit.get("billNo")), WAREHOUSE_CODE);

        var concurrentDraftId = UUID.randomUUID().toString();
        var concurrentRequest = new ProductionTaskAppService.TaskRequest(
            null,
            null,
            BOM_CODE,
            "",
            BigDecimal.ONE,
            null,
            concurrentDraftId
        );
        var accountSet = currentSessionService.currentAccountSet();
        var ready = new CountDownLatch(2);
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var firstFuture = executor.submit(() -> createTaskAfter(ready, start, accountSet, concurrentRequest));
            var secondFuture = executor.submit(() -> createTaskAfter(ready, start, accountSet, concurrentRequest));
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var firstConcurrent = firstFuture.get(15, TimeUnit.SECONDS);
            var secondConcurrent = secondFuture.get(15, TimeUnit.SECONDS);
            assertThat(firstConcurrent).isInstanceOf(Map.class);
            assertThat(secondConcurrent).isInstanceOf(Map.class);
            @SuppressWarnings("unchecked")
            var firstConcurrentResult = (Map<String, Object>) firstConcurrent;
            @SuppressWarnings("unchecked")
            var secondConcurrentResult = (Map<String, Object>) secondConcurrent;
            assertThat(firstConcurrentResult.get("id")).isEqualTo(concurrentDraftId);
            assertThat(secondConcurrentResult.get("id")).isEqualTo(concurrentDraftId);
            assertThat(secondConcurrentResult.get("billNo")).isEqualTo(firstConcurrentResult.get("billNo"));
            assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*)::int FROM production_task WHERE id = ?::uuid",
                Integer.class,
                concurrentDraftId
            )).isOne();
        } finally {
            start.countDown();
        }

        var planNo = createPlan(BigDecimal.ONE);
        var planDraftId = UUID.randomUUID().toString();
        var initialPlanTask = productionTaskAppService.createTask(new ProductionTaskAppService.TaskRequest(
            null,
            planNo,
            null,
            "",
            BigDecimal.ONE,
            null,
            planDraftId
        ));
        var planTaskBillNo = String.valueOf(initialPlanTask.get("billNo"));
        var newClientRequest = new ProductionTaskAppService.TaskRequest(
            planTaskBillNo,
            planNo,
            null,
            "",
            BigDecimal.ONE,
            null,
            planDraftId
        );
        var legacyClientRequest = new ProductionTaskAppService.TaskRequest(
            planTaskBillNo,
            planNo,
            null,
            "",
            BigDecimal.ONE
        );
        var mixedReady = new CountDownLatch(2);
        var mixedStart = new CountDownLatch(1);
        try (var mixedExecutor = Executors.newFixedThreadPool(2)) {
            var newClient = mixedExecutor.submit(() -> createTaskAfter(mixedReady, mixedStart, accountSet, newClientRequest));
            var legacyClient = mixedExecutor.submit(() -> createTaskAfter(mixedReady, mixedStart, accountSet, legacyClientRequest));
            assertThat(mixedReady.await(10, TimeUnit.SECONDS)).isTrue();
            mixedStart.countDown();
            assertThat(newClient.get(15, TimeUnit.SECONDS)).isInstanceOf(Map.class);
            assertThat(legacyClient.get(15, TimeUnit.SECONDS)).isInstanceOf(Map.class);
        } finally {
            mixedStart.countDown();
        }
        assertThat(jdbcTemplate.queryForMap("""
            SELECT task.id::text AS id,
                   task.bill_no AS "billNo",
                   task.source_kind AS "sourceKind",
                   plan.bill_no AS "planNo"
            FROM production_task task
            JOIN production_plan plan ON plan.id = task.plan_id
            WHERE task.id = ?::uuid
            """, planDraftId))
            .containsEntry("id", planDraftId)
            .containsEntry("billNo", planTaskBillNo)
            .containsEntry("sourceKind", "PLAN_ROOT")
            .containsEntry("planNo", planNo);
    }


    private String createManagedAccountSet(String prefix) {
        var code = prefix + "-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        createdCodes.add(code);
        var result = accountSetManagementService.createAccountSet(new AccountSetManagementService.AccountSetCreateRequest(
            code,
            code + " 账套",
            "测试",
            null,
            null,
            null,
            null,
            "2026-06",
            "2026-06"
        ));
        @SuppressWarnings("unchecked")
        var row = (Map<String, Object>) result.get("accountSet");
        createdSchemas.add(String.valueOf(row.get("schemaName")));
        return code;
    }

    private void useTenant(String code) {
        TenantContext.clear();
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(new MockHttpServletRequest()));
        currentSessionService.login(fixture.username(), IsolatedAdminFixture.PASSWORD, code);
        TenantContext.setTenant(currentSessionService.currentAccountSet());
    }

    private void createProductionSetup(String parentName, String componentName, String supplierName) {
        createProductionSetup(parentName, componentName, supplierName, WAREHOUSE_CODE);
    }

    private void createMultilevelRemarkSetup() {
        masterDataController.create("productionDepartment", Map.of(
            "code", DEPARTMENT_CODE,
            "name", "A188 多层生产车间"
        ));
        masterDataController.audit("productionDepartment", DEPARTMENT_CODE);
        masterDataController.create("supplier", Map.of(
            "code", SUPPLIER_CODE,
            "name", "A188 多层采购供应商"
        ));
        masterDataController.audit("supplier", SUPPLIER_CODE);

        createAuditedProductName("PN-" + PARENT_CODE, "A188 多层母件");
        createAuditedProductName("PN-" + COMPONENT_CODE, "A188 多层自制子件");
        createAuditedProductName("PN-" + RAW_COMPONENT_CODE, "A188 多层采购原料");
        masterDataController.create("product", Map.ofEntries(
            Map.entry("code", PARENT_CODE),
            Map.entry("name", "A188 多层母件"),
            Map.entry("category", "RAW"),
            Map.entry("unit", "PCS"),
            Map.entry("defaultWarehouseCode", WAREHOUSE_CODE),
            Map.entry("defaultWorkshop", DEPARTMENT_CODE),
            Map.entry("isInventory", "true"),
            Map.entry("isProduce", "true")
        ));
        masterDataController.audit("product", PARENT_CODE);
        masterDataController.create("product", Map.ofEntries(
            Map.entry("code", COMPONENT_CODE),
            Map.entry("name", "A188 多层自制子件"),
            Map.entry("category", "RAW"),
            Map.entry("unit", "PCS"),
            Map.entry("defaultWarehouseCode", WAREHOUSE_CODE),
            Map.entry("defaultWorkshop", DEPARTMENT_CODE),
            Map.entry("isInventory", "true"),
            Map.entry("isProduce", "true")
        ));
        masterDataController.audit("product", COMPONENT_CODE);
        masterDataController.create("product", Map.ofEntries(
            Map.entry("code", RAW_COMPONENT_CODE),
            Map.entry("name", "A188 多层采购原料"),
            Map.entry("category", "RAW"),
            Map.entry("unit", "PCS"),
            Map.entry("defaultWarehouseCode", WAREHOUSE_CODE),
            Map.entry("defaultSupplierCode", SUPPLIER_CODE),
            Map.entry("isInventory", "true"),
            Map.entry("isPurchase", "true")
        ));
        masterDataController.audit("product", RAW_COMPONENT_CODE);

        productionTaskAppService.saveBom(new ProductionTaskAppService.BomRequest(
            CHILD_BOM_CODE,
            COMPONENT_CODE,
            BigDecimal.ONE,
            "生产BOM",
            "A188 子 BOM",
            List.of(new ProductionTaskAppService.BomLineRequest(
                RAW_COMPONENT_CODE,
                new BigDecimal("3"),
                BigDecimal.ONE,
                new BigDecimal("3"),
                new BigDecimal("3"),
                "按单领料",
                WAREHOUSE_CODE,
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                null,
                "A188-CHILD-MATERIAL"
            ))
        ));
        productionTaskAppService.auditBom(CHILD_BOM_CODE);
        productionTaskAppService.saveBom(new ProductionTaskAppService.BomRequest(
            BOM_CODE,
            PARENT_CODE,
            BigDecimal.ONE,
            "生产BOM",
            "A188 根 BOM",
            List.of(new ProductionTaskAppService.BomLineRequest(
                COMPONENT_CODE,
                new BigDecimal("2"),
                BigDecimal.ONE,
                new BigDecimal("2"),
                new BigDecimal("2"),
                "按单领料",
                WAREHOUSE_CODE,
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                CHILD_BOM_CODE,
                "A188-CHILD-PRODUCT"
            ))
        ));
        productionTaskAppService.auditBom(BOM_CODE);
        openingStockService.saveRows(List.of(new OpeningStockService.OpeningStockLineRequest(
            RAW_COMPONENT_CODE,
            WAREHOUSE_CODE,
            new BigDecimal("30"),
            BigDecimal.ONE,
            "A188 multilevel remark snapshot"
        )));
    }

    private void createProductionSetup(String parentName, String componentName, String supplierName, String defaultWarehouseCode) {
        masterDataController.create("productionDepartment", Map.of(
            "code", DEPARTMENT_CODE,
            "name", "A119 生产车间"
        ));
        masterDataController.audit("productionDepartment", DEPARTMENT_CODE);
        masterDataController.create("supplier", Map.of(
            "code", SUPPLIER_CODE,
            "name", supplierName
        ));
        masterDataController.audit("supplier", SUPPLIER_CODE);
        createAuditedProductName("PN-" + PARENT_CODE, parentName);
        createAuditedProductName("PN-" + COMPONENT_CODE, componentName);
        masterDataController.create("product", Map.ofEntries(
            Map.entry("code", PARENT_CODE),
            Map.entry("name", parentName),
            Map.entry("category", "RAW"),
            Map.entry("unit", "PCS"),
            Map.entry("defaultWarehouseCode", defaultWarehouseCode),
            Map.entry("defaultWorkshop", DEPARTMENT_CODE),
            Map.entry("isInventory", "true"),
            Map.entry("isProduce", "true")
        ));
        masterDataController.audit("product", PARENT_CODE);
        masterDataController.create("product", Map.ofEntries(
            Map.entry("code", COMPONENT_CODE),
            Map.entry("name", componentName),
            Map.entry("category", "RAW"),
            Map.entry("unit", "PCS"),
            Map.entry("defaultWarehouseCode", WAREHOUSE_CODE),
            Map.entry("defaultSupplierCode", SUPPLIER_CODE),
            Map.entry("isInventory", "true"),
            Map.entry("isPurchase", "true")
        ));
        masterDataController.audit("product", COMPONENT_CODE);
    }

    private void createAuditedWarehouse(String code, String name) {
        masterDataController.create("warehouse", Map.of(
            "code", code,
            "name", name
        ));
        masterDataController.audit("warehouse", code);
    }

    private void createAuditedProductName(String code, String name) {
        masterDataController.create("productName", Map.of(
            "code", code,
            "name", name
        ));
        masterDataController.audit("productName", code);
    }

    private void saveComponentOpeningStock(BigDecimal qty) {
        openingStockService.saveRows(List.of(new OpeningStockService.OpeningStockLineRequest(
            COMPONENT_CODE,
            WAREHOUSE_CODE,
            qty,
            BigDecimal.ONE,
            "A119-4-5 production chain"
        )));
    }

    private void createAuditedBom() {
        createAuditedBom(null);
    }

    private void createAuditedBom(String lineRemark) {
        productionTaskAppService.saveBom(new ProductionTaskAppService.BomRequest(
            BOM_CODE,
            PARENT_CODE,
            BigDecimal.ONE,
            "生产BOM",
            "",
            List.of(new ProductionTaskAppService.BomLineRequest(
                COMPONENT_CODE,
                new BigDecimal("2"),
                BigDecimal.ONE,
                new BigDecimal("2"),
                new BigDecimal("2"),
                "按单领料",
                WAREHOUSE_CODE,
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                null,
                lineRemark
            ))
        ));
        productionTaskAppService.auditBom(BOM_CODE);
    }

    private void createAuditedDuplicateBom() {
        productionTaskAppService.saveBom(new ProductionTaskAppService.BomRequest(
            BOM_CODE,
            PARENT_CODE,
            BigDecimal.ONE,
            "生产BOM",
            "",
            List.of(
                new ProductionTaskAppService.BomLineRequest(
                    COMPONENT_CODE,
                    new BigDecimal("2"),
                    BigDecimal.ONE,
                    new BigDecimal("2"),
                    new BigDecimal("2"),
                    "按单领料",
                    WAREHOUSE_CODE,
                    BigDecimal.ZERO,
                    BigDecimal.ZERO,
                    null
                ),
                new ProductionTaskAppService.BomLineRequest(
                    COMPONENT_CODE,
                    new BigDecimal("4"),
                    BigDecimal.ONE,
                    new BigDecimal("4"),
                    new BigDecimal("4"),
                    "按单领料",
                    WAREHOUSE_CODE,
                    BigDecimal.ZERO,
                    BigDecimal.ZERO,
                    null
                )
            )
        ));
        productionTaskAppService.auditBom(BOM_CODE);
    }

    private String createPlan(BigDecimal qty) {
        return createPlan(qty, null);
    }

    private String createPlan(BigDecimal qty, String lineRemark) {
        var saved = productionTaskAppService.createPlan(new ProductionTaskAppService.PlanRequest(
            null,
            null,
            null,
            null,
            null,
            "SELF",
            null,
            null,
            List.of(new ProductionTaskAppService.PlanLineRequest(
                null,
                PARENT_CODE,
                null,
                null,
                qty,
                null,
                "2026-07-05",
                false,
                true,
                lineRemark
            ))
        ));
        var planNo = generatedBillNo(saved, "生产计划");
        productionTaskAppService.auditPlan(planNo);
        return planNo;
    }

    @SuppressWarnings("unchecked")
    private void assertTaskRemarkSnapshots(String taskBillNo, String productRemark, String materialRemark) {
        assertStoredTaskRemarkSnapshots(taskBillNo, productRemark, materialRemark);

        var issuePreview = materialIssueAppService.previewFromTask(taskBillNo);
        var previewLines = (List<Map<String, Object>>) issuePreview.get("lines");
        assertThat(previewLines).singleElement().satisfies(line -> assertThat(line.get("lineRemark")).isEqualTo(materialRemark));
    }

    @SuppressWarnings("unchecked")
    private void assertStoredTaskRemarkSnapshots(String taskBillNo, String productRemark, String materialRemark) {
        var snapshots = jdbcTemplate.queryForMap("""
            SELECT task.product_line_remark_snapshot AS "productRemark",
                   material.line_remark_snapshot AS "materialRemark"
            FROM production_task task
            JOIN production_task_material_snapshot material ON material.task_id = task.id
            WHERE task.bill_no = ?
              AND material.line_no = 1
            """, taskBillNo);
        assertThat(snapshots)
            .containsEntry("productRemark", productRemark)
            .containsEntry("materialRemark", materialRemark);

        var taskDetail = productionTaskAppService.taskDetail(taskBillNo);
        var productInfo = (Map<String, Object>) taskDetail.get("productInfo");
        var taskLines = (List<Map<String, Object>>) taskDetail.get("lines");
        assertThat(productInfo.get("productLineRemark")).isEqualTo(productRemark);
        assertThat(taskLines).singleElement().satisfies(line -> assertThat(line.get("lineRemark")).isEqualTo(materialRemark));
    }

    private void assertTargetLineRemark(
        String headerTable,
        String lineTable,
        String lineHeaderColumn,
        String billNo,
        String expectedRemark
    ) {
        assertThat(targetLineRemarks(headerTable, lineTable, lineHeaderColumn, billNo))
            .containsExactly(expectedRemark);
    }

    private List<String> targetLineRemarks(
        String headerTable,
        String lineTable,
        String lineHeaderColumn,
        String billNo
    ) {
        assertThat(headerTable).isIn("production_material_issue", "production_completion");
        assertThat(lineTable).isIn("production_material_issue_line", "production_completion_line");
        assertThat(lineHeaderColumn).isIn("issue_id", "completion_id");
        return jdbcTemplate.query(
            "SELECT line.line_remark FROM " + lineTable + " line JOIN " + headerTable
                + " header ON header.id = line." + lineHeaderColumn
                + " WHERE header.bill_no = ? ORDER BY line.line_no",
            (row, rowNum) -> row.getString(1),
            billNo
        );
    }

    @SuppressWarnings("unchecked")
    private void assertDetailLineRemarks(Map<String, Object> detail, String... expectedRemarks) {
        var lines = (List<Map<String, Object>>) detail.get("lines");
        var actualRemarks = lines.stream()
            .map(line -> line.get("lineRemark") == null ? null : String.valueOf(line.get("lineRemark")))
            .toList();
        assertThat(actualRemarks).containsExactly(expectedRemarks);
    }

    @SuppressWarnings("unchecked")
    private void assertListDetailLineRemarks(String listKey, String billNo, String... expectedRemarks) {
        var rows = (List<Map<String, Object>>) listStubController.rows(
            listKey,
            billNo,
            "",
            1,
            200,
            "detail",
            "",
            "asc",
            "",
            "",
            "",
            "",
            "",
            "",
            ""
        ).get("rows");
        assertThat(rows)
            .extracting(row -> String.valueOf(row.get("lineRemark")))
            .containsExactly(expectedRemarks);
    }

    @SuppressWarnings("unchecked")
    private void assertProductInSelectorRemark(String taskBillNo, String expectedRemark) {
        var rows = (List<Map<String, Object>>) listStubController.rows(
            "product-in-task-source-selector",
            taskBillNo,
            "",
            1,
            200,
            "header",
            "",
            "asc",
            "",
            "",
            "",
            "",
            "",
            "",
            ""
        ).get("rows");
        assertThat(rows)
            .filteredOn(row -> taskBillNo.equals(String.valueOf(row.get("billNo"))))
            .singleElement()
            .satisfies(row -> assertThat(row.get("productLineRemark")).isEqualTo(expectedRemark));
    }

    private void assertProductionLineRemarkOutput(String documentType, String billNo, String lineRemark) {
        assertThat(documentOutputController.exportCsv(documentType, billNo).getBody())
            .contains(lineRemark);
        var pdf = documentOutputController.printPdf(documentType, billNo).getBody();
        assertThat(pdf).isNotNull().startsWith("%PDF".getBytes(StandardCharsets.US_ASCII));
        assertThat(new String(pdf, StandardCharsets.ISO_8859_1))
            .contains(utf16Hex("    备注：" + lineRemark));
    }

    private String utf16Hex(String value) {
        var bytes = value.getBytes(StandardCharsets.UTF_16BE);
        var result = new StringBuilder(bytes.length * 2);
        for (var valueByte : bytes) {
            result.append(String.format("%02X", valueByte & 0xff));
        }
        return result.toString();
    }

    private String pushDownPlanAndAssertPurchaseRequisition(String planNo, String supplierName, String qty) {
        var result = productionTaskAppService.pushDownPlan(planNo);
        @SuppressWarnings("unchecked")
        var tasks = (List<Map<String, Object>>) result.get("productionTasks");
        assertThat(tasks).singleElement().satisfies(row -> assertDecimal(row.get("qty"), qty.equals("10.0000") ? "5.0000" : "1.0000"));
        @SuppressWarnings("unchecked")
        var requisitions = (List<Map<String, Object>>) result.get("purchaseRequisitions");
        assertThat(requisitions)
            .singleElement()
            .satisfies(row -> assertThat(row.get("supplier")).isEqualTo(supplierName));
        var requisitionNo = String.valueOf(requisitions.get(0).get("billNo"));
        assertListContainsSingle("purchase-requisition-list", supplierName, requisitionNo);
        purchaseRequisitionAppService.audit(requisitionNo);
        @SuppressWarnings("unchecked")
        var plans = (List<Map<String, Object>>) purchaseRequisitionAppService.pushDown(requisitionNo).get("purchasePlans");
        assertThat(plans)
            .singleElement()
            .satisfies(row -> {
                assertThat(row.get("supplierName")).isEqualTo(supplierName);
                assertDecimal(row.get("totalQty"), qty);
            });
        var taskBillNo = String.valueOf(tasks.get(0).get("billNo"));
        productionTaskAppService.auditTask(taskBillNo);
        return taskBillNo;
    }

    private String saveAndAuditIssue(String taskBillNo) {
        var saved = materialIssueAppService.saveDraft(new MaterialIssueAppService.IssueDraftRequest(
            null,
            taskBillNo,
            WAREHOUSE_CODE,
            List.of(new MaterialIssueAppService.IssueLineRequest(null, null, null, WAREHOUSE_CODE, null))
        ));
        var issueNo = generatedBillNo(saved, "生产领料单");
        materialIssueAppService.audit(issueNo);
        return issueNo;
    }

    private String completeFromIssue(String issueNo, BigDecimal qty) {
        var saved = productInAppService.completeFromIssue(issueNo, new ProductInAppService.CompleteRequest(
            null,
            qty,
            null
        ));
        var productInNo = generatedBillNo(saved, "产品入库单");
        jdbcTemplate.update("""
            UPDATE production_completion
            SET created_at = TIMESTAMPTZ '2026-07-13 16:30:00+00'
            WHERE bill_no = ?
            """, productInNo);
        productInAppService.audit(productInNo);
        @SuppressWarnings("unchecked")
        var document = (Map<String, Object>) productInAppService.detail(productInNo).get("document");
        assertThat(document.get("billDate")).isEqualTo("2026-07-14");
        return productInNo;
    }

    private void assertKitAnalysis(String planNo, String productName, String requiredQty, String availableQty, String shortageQty) {
        var rows = productionTaskAppService.kitAnalysis(planNo);
        assertThat(rows)
            .singleElement()
            .satisfies(row -> {
                assertThat(row.get("materialName")).isEqualTo(productName);
                assertDecimal(row.get("requiredQty"), requiredQty);
                assertDecimal(row.get("availableQty"), availableQty);
                assertDecimal(row.get("shortageQty"), shortageQty);
            });
        assertListContainsSingleField("kit-analysis-list", productName, "planNo", planNo);
    }

    private void assertBalance(String productCode, String onHand, String reserved, String available) {
        var row = jdbcTemplate.queryForMap("""
            SELECT b.qty_on_hand AS "onHand",
                   b.qty_reserved AS reserved,
                   b.qty_available AS available
            FROM inv_stock_balance b
            JOIN md_product p ON p.id = b.product_id
            JOIN md_warehouse w ON w.id = b.warehouse_id
            WHERE p.code = ?
              AND w.code = ?
            """, productCode, WAREHOUSE_CODE);
        assertDecimal(row.get("onHand"), onHand);
        assertDecimal(row.get("reserved"), reserved);
        assertDecimal(row.get("available"), available);
    }

    private void assertTaskIssued(String taskBillNo, String issuedQty, String status) {
        var row = jdbcTemplate.queryForMap("""
            SELECT issued_qty AS "issuedQty", status
            FROM production_task
            WHERE bill_no = ?
            """, taskBillNo);
        assertDecimal(row.get("issuedQty"), issuedQty);
        assertThat(row.get("status")).isEqualTo(status);
    }

    private void assertTaskSnapshotIssued(String taskBillNo, String issuedQty) {
        var row = jdbcTemplate.queryForMap("""
            SELECT COALESCE(SUM(snapshot.issued_qty), 0) AS "issuedQty"
            FROM production_task_material_snapshot snapshot
            JOIN production_task task ON task.id = snapshot.task_id
            WHERE task.bill_no = ?
            """, taskBillNo);
        assertDecimal(row.get("issuedQty"), issuedQty);
    }

    @SuppressWarnings("unchecked")
    private void assertTaskWarehouse(String taskBillNo, String warehouseCode) {
        var detail = productionTaskAppService.taskDetail(taskBillNo);
        var productInfo = (Map<String, Object>) detail.get("productInfo");
        assertThat(productInfo.get("warehouseCode")).isEqualTo(warehouseCode);
    }

    @SuppressWarnings("unchecked")
    private void assertCompletionWarehouse(String billNo, String warehouseCode) {
        var detail = productInAppService.detail(billNo);
        assertProductionProductInfo(detail, null, warehouseCode, null);
        var lines = (List<Map<String, Object>>) detail.get("lines");
        assertThat(lines)
            .singleElement()
            .satisfies(line -> assertThat(line.get("warehouseCode")).isEqualTo(warehouseCode));
    }

    @SuppressWarnings("unchecked")
    private void assertCompletionHeader(String billNo, String remark, String remainingQty) {
        var detail = productInAppService.detail(billNo);
        var document = (Map<String, Object>) detail.get("document");
        assertThat(document.get("remark")).isEqualTo(remark);
        assertProductionProductInfo(detail, "A186 产品信息母件", WAREHOUSE_CODE, remainingQty);
    }

    @SuppressWarnings("unchecked")
    private void assertHeaderRemark(Map<String, Object> detail, String expectedRemark) {
        var document = (Map<String, Object>) detail.get("document");
        assertThat(document.get("remark")).isEqualTo(expectedRemark);
    }

    @SuppressWarnings("unchecked")
    private void assertProductionProductInfo(
        Map<String, Object> detail,
        String expectedProductName,
        String warehouseCode,
        String remainingQty
    ) {
        var productInfo = (Map<String, Object>) detail.get("productInfo");
        assertThat(productInfo)
            .containsEntry("productCode", PARENT_CODE)
            .containsEntry("spec", "")
            .containsEntry("unit", "PCS")
            .containsEntry("warehouseCode", warehouseCode)
            .containsEntry("bomCode", BOM_CODE);
        assertThat(String.valueOf(productInfo.get("bomVersionNo"))).isEqualTo("1");
        assertDecimal(productInfo.get("taskQty"), "1.0000");
        if (expectedProductName != null) {
            assertThat(productInfo.get("productName")).isEqualTo(expectedProductName);
        }
        if (remainingQty != null) {
            assertDecimal(productInfo.get("remainingQty"), remainingQty);
        }
    }

    private void assertBalanceAtWarehouse(String productCode, String warehouseCode, String expectedQty) {
        var qty = jdbcTemplate.queryForObject("""
            SELECT COALESCE(sum(balance.qty_on_hand), 0)
            FROM inv_stock_balance balance
            JOIN md_product product ON product.id = balance.product_id
            JOIN md_warehouse warehouse ON warehouse.id = balance.warehouse_id
            WHERE product.code = ?
              AND warehouse.code = ?
            """, BigDecimal.class, productCode, warehouseCode);
        assertDecimal(qty, expectedQty);
    }

    private long productionTaskSequenceNumber() {
        return jdbcTemplate.queryForObject("""
            SELECT last_number
            FROM document_number_sequence
            WHERE document_type = 'productionTask'
            """, Long.class);
    }

    private void assertCompletionInventoryTrace(String billNo, String warehouseCode, String expectedQty) {
        var row = jdbcTemplate.queryForMap("""
            SELECT warehouse.code AS "warehouseCode",
                   txn.qty_delta AS "qtyDelta",
                   txn.qty_on_hand_after AS "qtyOnHandAfter"
            FROM inv_stock_txn txn
            JOIN md_warehouse warehouse ON warehouse.id = txn.warehouse_id
            WHERE txn.source_bill_no = ?
              AND txn.source_bill_type = 'PRODUCTION_COMPLETION'
              AND txn.posting_action = 'AUDIT'
            """, billNo);
        assertThat(row.get("warehouseCode")).isEqualTo(warehouseCode);
        assertDecimal(row.get("qtyDelta"), expectedQty);
        assertDecimal(row.get("qtyOnHandAfter"), expectedQty);
    }

    private Object createTaskAfter(
        CountDownLatch ready,
        CountDownLatch start,
        Map<String, Object> accountSet,
        ProductionTaskAppService.TaskRequest request
    ) {
        try {
            var servletRequest = new MockHttpServletRequest();
            servletRequest.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, fixture.username());
            RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(servletRequest));
            TenantContext.setTenant(accountSet);
            ready.countDown();
            if (!start.await(10, TimeUnit.SECONDS)) {
                return new IllegalStateException("并发生产任务闸门超时");
            }
            return productionTaskAppService.createTask(request);
        } catch (Exception exception) {
            return exception;
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private void assertListContainsSingle(String listKey, String keyword, String billNo) {
        assertListContainsSingleField(listKey, keyword, "billNo", billNo);
    }

    private void assertListContainsSingleField(String listKey, String keyword, String field, String value) {
        @SuppressWarnings("unchecked")
        var rows = (List<Map<String, Object>>) listStubController.rows(
            listKey,
            keyword,
            "",
            1,
            200,
            "header",
            "",
            "asc",
            "",
            "",
            "",
            "",
            "",
            "",
            ""
        ).get("rows");
        assertThat(rows)
            .singleElement()
            .satisfies(row -> assertThat(row.get(field)).isEqualTo(value));
    }

    private String generatedBillNo(Map<String, Object> saved, String label) {
        var billNo = (String) saved.get("billNo");
        assertThat(billNo).as(label + "系统生成单号").isNotBlank();
        return billNo;
    }

    private SourceDocument productInDocument(String billNo) {
        return new SourceDocument(
            "production_completion",
            "production_completion_line",
            "completion_id",
            "created_at",
            billNo
        );
    }

    private int countProductsNamed(String name) {
        return jdbcTemplate.queryForObject(
            "SELECT count(*)::int FROM md_product WHERE name = ?",
            Integer.class,
            name
        );
    }

    private void assertDecimal(Object actual, String expected) {
        assertThat(new BigDecimal(String.valueOf(actual).replace(",", ""))).isEqualByComparingTo(expected);
    }

    private String quoteIdentifier(String identifier) {
        return "\"" + identifier.replace("\"", "\"\"") + "\"";
    }
}
