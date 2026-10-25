package com.jdy.erp.inventory.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.jdy.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.jdy.erp.reports.api.DocumentOutputController;
import com.jdy.erp.sales.application.DeliveryNoticeAppService;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.system.tenant.TenantContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class InventoryFormalPostingTraceIntegrationTest {
    private static final LocalDate BUSINESS_DATE = LocalDate.of(2026, 7, 14);

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private OtherStockInAppService otherStockInAppService;

    @Autowired
    private OtherStockOutAppService otherStockOutAppService;

    @Autowired
    private StockCountGainAppService stockCountGainAppService;

    @Autowired
    private StockCountLossAppService stockCountLossAppService;

    @Autowired
    private StockTransferAppService stockTransferAppService;

    @Autowired
    private StockCountAppService stockCountAppService;

    @Autowired
    private OpeningStockService openingStockService;

    @Autowired
    private InventoryPostingService inventoryPostingService;

    @Autowired
    private DeliveryNoticeAppService deliveryNoticeAppService;

    @Autowired
    private DocumentOutputController documentOutputController;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private CurrentSessionService currentSessionService;

    private Map<String, Object> accountSet;
    private String accountSetId;
    private String productId;
    private String productCode;
    private String sourceWarehouseId;
    private String sourceWarehouseCode;
    private String targetWarehouseId;
    private String targetWarehouseCode;
    private String customerId;
    private String customerCode;
    private String runPrefix;
    private String isolatedAccountSetId;
    private String nonInventoryProductId;

    @BeforeEach
    void setUp() {
        var ownedAccountCode = "A214-TRACE-" + UUID.randomUUID().toString().substring(0, 8);
        accountSet = jdbcTemplate.queryForMap("""
            INSERT INTO public.sys_account_set (code, name, database_name, schema_name)
            VALUES (?, '独立库存追溯验收账套', current_database(), 'public')
            RETURNING id::text AS id, code, name, database_name AS "databaseName", schema_name AS "schemaName"
            """, ownedAccountCode);
        accountSetId = String.valueOf(accountSet.get("id"));
        when(currentSessionService.isAuthenticated()).thenReturn(true);
        when(currentSessionService.currentAccountSet()).thenReturn(accountSet);
        when(currentSessionService.currentAccountSetId()).thenReturn(accountSetId);
        when(currentSessionService.currentRoleCode()).thenReturn("ADMIN");
        when(currentSessionService.currentUserId()).thenReturn(jdbcTemplate.queryForObject(
            "SELECT id::text FROM public.sys_user WHERE username = 'admin'",
            String.class
        ));
        when(currentSessionService.currentDisplayName()).thenReturn("A147 验收员");
        bindTenant();
        createFixture();
    }

    @AfterEach
    void tearDown() {
        try {
            cleanFixture();
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    @Test
    void a86OtherStockInSaveAuditReversePreservesExactStockAndSourceFacts() {
        // The session is mocked by setUp; this covers real service transactions and DB facts,
        // not the original A86 login, HTTP, or browser obligations.
        assertA86TargetStock("0", 1, 0);
        assertThat(jdbcTemplate.update("""
            DELETE FROM inv_stock_balance
            WHERE account_set_id = ?::uuid AND product_id = ?::uuid AND warehouse_id = ?::uuid
              AND qty_on_hand = 0 AND qty_available = 0 AND qty_reserved = 0
            """, accountSetId, productId, targetWarehouseId)).isEqualTo(1);
        assertA86TargetStock("0", 0, 0);
        var inventoryBeforeSave = capabilityInventorySnapshot();
        var fixtureKey = runPrefix + "-A86";
        var saved = otherStockInAppService.saveDraft(new OtherStockInAppService.OtherStockInDraftRequest(
            null, null, BUSINESS_DATE.toString(), fixtureKey, "A86 验收员", fixtureKey,
            List.of(new OtherStockInAppService.OtherStockInLineRequest(
                null, productCode, targetWarehouseCode, null, new BigDecimal("7"), BigDecimal.ONE, fixtureKey))
        ));
        var billId = (String) saved.get("id");
        var billNo = (String) saved.get("billNo");
        assertThat(UUID.fromString(billId)).isNotNull();
        assertThat(billNo).matches("QTRK\\d{6}");
        var headerSql = """
            SELECT id::text AS id, bill_no AS "billNo", to_char(bill_date, 'YYYY-MM-DD') AS "billDate",
                   department, business_type AS "businessType", total_amount AS "totalAmount", remark
            FROM other_stock_in WHERE id = ?::uuid
            """;
        var savedHeader = jdbcTemplate.queryForMap(headerSql, billId);
        assertThat(savedHeader)
            .containsEntry("id", billId)
            .containsEntry("billNo", billNo)
            .containsEntry("billDate", BUSINESS_DATE.toString())
            .containsEntry("department", fixtureKey)
            .containsEntry("businessType", "其他入库")
            .containsEntry("remark", fixtureKey);
        assertThat((BigDecimal) savedHeader.get("totalAmount")).isEqualByComparingTo("7");
        var lineSql = """
            SELECT id::text AS id, bill_id::text AS "billId", line_no AS "lineNo",
                   product_id::text AS "productId", warehouse_id::text AS "warehouseId",
                   qty, unit_price AS "unitPrice", amount, line_remark AS "lineRemark"
            FROM other_stock_in_line WHERE bill_id = ?::uuid ORDER BY line_no
            """;
        var savedLines = jdbcTemplate.queryForList(lineSql, billId);
        assertThat(savedLines).hasSize(1);
        var savedLine = savedLines.getFirst();
        var savedLineId = (String) savedLine.get("id");
        assertThat(UUID.fromString(savedLineId)).isNotNull();
        assertThat(savedLine)
            .containsEntry("billId", billId)
            .containsEntry("lineNo", 1)
            .containsEntry("productId", productId)
            .containsEntry("warehouseId", targetWarehouseId)
            .containsEntry("lineRemark", fixtureKey);
        assertThat((BigDecimal) savedLine.get("qty")).isEqualByComparingTo("7");
        assertThat((BigDecimal) savedLine.get("unitPrice")).isEqualByComparingTo("1");
        assertThat((BigDecimal) savedLine.get("amount")).isEqualByComparingTo("7");
        var document = new DocumentFixture(billId, savedLineId, billNo, "OTHER_STOCK_IN");
        assertThat(otherStockInStatus(document)).isEqualTo("DRAFT");
        assertThat(((Map<?, ?>) otherStockInAppService.detail(billNo).get("document")).get("status"))
            .isEqualTo("DRAFT");
        assertThat(capabilityInventorySnapshot()).as("saving a draft must not post stock").isEqualTo(inventoryBeforeSave);
        assertA86TargetStock("0", 0, 0);
        assertThat(a86DocumentFacts(document)).isEmpty();

        assertThat(otherStockInAppService.audit(billNo))
            .containsEntry("id", billId).containsEntry("billNo", billNo).containsEntry("status", "AUDITED");
        assertThat(otherStockInStatus(document)).isEqualTo("AUDITED");
        assertThat(((Map<?, ?>) otherStockInAppService.detail(billNo).get("document")).get("status"))
            .isEqualTo("AUDITED");
        assertThat(jdbcTemplate.queryForMap(headerSql, billId)).isEqualTo(savedHeader);
        assertThat(jdbcTemplate.queryForList(lineSql, billId)).isEqualTo(savedLines);
        assertA86TargetStock("7", 1, 1);
        assertBalanceAndLedger(targetWarehouseId, "7");
        var auditFacts = a86DocumentFacts(document);
        assertThat(auditFacts).hasSize(1);
        var auditFact = auditFacts.getFirst();
        assertA86FormalFact(auditFact, document, "OTHER_STOCK_IN", "AUDIT", "7", "7", null);
        var completeAuditFact = jdbcTemplate.queryForMap(
            "SELECT * FROM inv_stock_txn WHERE id = ?::uuid", auditFact.get("id")
        );

        assertThat(otherStockInAppService.reverse(billNo))
            .containsEntry("id", billId).containsEntry("billNo", billNo).containsEntry("status", "DRAFT");
        assertThat(otherStockInStatus(document)).isEqualTo("DRAFT");
        assertThat(((Map<?, ?>) otherStockInAppService.detail(billNo).get("document")).get("status"))
            .isEqualTo("DRAFT");
        assertThat(jdbcTemplate.queryForMap(headerSql, billId)).isEqualTo(savedHeader);
        assertThat(jdbcTemplate.queryForList(lineSql, billId)).isEqualTo(savedLines);
        assertA86TargetStock("0", 1, 2);
        assertBalanceAndLedger(targetWarehouseId, "0");
        assertBalanceAndLedger(sourceWarehouseId, "100");
        var reverseFacts = a86DocumentFacts(document);
        assertThat(reverseFacts).hasSize(2);
        var persistedAudit = reverseFacts.stream().filter(row -> "AUDIT".equals(row.get("postingAction"))).toList();
        var reversal = reverseFacts.stream().filter(row -> "REVERSE".equals(row.get("postingAction"))).toList();
        assertThat(persistedAudit).containsExactly(auditFact);
        assertThat(jdbcTemplate.queryForMap("SELECT * FROM inv_stock_txn WHERE id = ?::uuid", auditFact.get("id")))
            .as("reversal preserves the complete original audit fact").isEqualTo(completeAuditFact);
        assertThat(reversal).hasSize(1);
        assertA86FormalFact(persistedAudit.getFirst(), document, "OTHER_STOCK_IN", "AUDIT", "7", "7", null);
        assertA86FormalFact(reversal.getFirst(), document, "OTHER_STOCK_IN_REVERSE", "REVERSE", "-7", "0", (String) auditFact.get("id"));
        assertThat(reversal.getFirst().get("id")).isNotEqualTo(auditFact.get("id"));
    }

    @Test
    void formalInventoryDocumentsPersistExactSourceFieldsAndReversalLinks() {
        var otherIn = insertWarehouseDocument("other_stock_in", "other_stock_in_line", "QTRK-IN", new BigDecimal("10"));
        otherStockInAppService.audit(otherIn.billNo());
        otherStockInAppService.reverse(otherIn.billNo());
        assertReversibleTrace(otherIn, "OTHER_STOCK_IN", "OTHER_STOCK_IN_REVERSE", sourceWarehouseId, "10", "-10");

        var otherOut = insertWarehouseDocument("other_stock_out", "other_stock_out_line", "QTRK-OUT", new BigDecimal("5"));
        otherStockOutAppService.audit(otherOut.billNo());
        otherStockOutAppService.reverse(otherOut.billNo());
        assertReversibleTrace(otherOut, "OTHER_STOCK_OUT", "OTHER_STOCK_OUT_REVERSE", sourceWarehouseId, "-5", "5");

        var countGain = insertWarehouseDocument("stock_count_gain", "stock_count_gain_line", "QTRK-GAIN", new BigDecimal("3"));
        stockCountGainAppService.audit(countGain.billNo());
        stockCountGainAppService.reverse(countGain.billNo());
        assertReversibleTrace(countGain, "STOCK_COUNT_GAIN", "STOCK_COUNT_GAIN_REVERSE", sourceWarehouseId, "3", "-3");

        var countLoss = insertWarehouseDocument("stock_count_loss", "stock_count_loss_line", "QTRK-LOSS", new BigDecimal("2"));
        stockCountLossAppService.audit(countLoss.billNo());
        stockCountLossAppService.reverse(countLoss.billNo());
        assertReversibleTrace(countLoss, "STOCK_COUNT_LOSS", "STOCK_COUNT_LOSS_REVERSE", sourceWarehouseId, "-2", "2");

        var transfer = insertTransferDocument(new BigDecimal("4"));
        stockTransferAppService.audit(transfer.billNo());
        stockTransferAppService.reverse(transfer.billNo());
        assertReversibleTrace(transfer, "STOCK_TRANSFER_OUT", "STOCK_TRANSFER_OUT_REVERSE", sourceWarehouseId, "-4", "4");
        assertReversibleTrace(transfer, "STOCK_TRANSFER_IN", "STOCK_TRANSFER_IN_REVERSE", targetWarehouseId, "4", "-4");

        assertBalanceAndLedger(sourceWarehouseId, "100");
        assertBalanceAndLedger(targetWarehouseId, "0");
    }

    @Test
    void a210InventoryDraftsRejectBothCodeAndUuidAndKeepExistingRowsUnchanged() {
        for (var kind : CapabilityDocument.values()) {
            var billNo = runPrefix + "-A210-SAVE-" + kind.name();
            seedCapabilityDraftHeader(kind, billNo);
            setInventoryCapability(false);
            var emptyDraft = capabilityDocumentSnapshot(kind, billNo);
            assertInventoryCapabilityRejected(() -> saveCapabilityDraft(kind, billNo, false));
            assertThat(capabilityDocumentSnapshot(kind, billNo)).as("%s code save rollback", kind).isEqualTo(emptyDraft);
            assertInventoryCapabilityRejected(() -> saveCapabilityDraft(kind, billNo, true));
            assertThat(capabilityDocumentSnapshot(kind, billNo)).as("%s UUID save rollback", kind).isEqualTo(emptyDraft);

            setInventoryCapability(true);
            saveCapabilityDraft(kind, billNo, true);
            var existing = capabilityDocumentSnapshot(kind, billNo);
            setInventoryCapability(false);
            assertInventoryCapabilityRejected(() -> saveCapabilityDraft(kind, billNo, false));
            assertThat(capabilityDocumentSnapshot(kind, billNo)).as("%s replacement rollback", kind).isEqualTo(existing);
        }
    }

    @Test
    void a210StoredInventoryDraftsRecheckCapabilityBeforeStateStockOrLogsChange() {
        for (var kind : CapabilityDocument.values()) {
            setInventoryCapability(true);
            var billNo = runPrefix + "-A210-AUDIT-" + kind.name();
            seedCapabilityDraftHeader(kind, billNo);
            saveCapabilityDraft(kind, billNo, true);
            var before = capabilityDocumentSnapshot(kind, billNo);
            setInventoryCapability(false);

            assertInventoryCapabilityRejected(() -> auditCapabilityDraft(kind, billNo));

            assertThat(capabilityDocumentSnapshot(kind, billNo)).as("%s audit rollback", kind).isEqualTo(before);
        }
    }

    @Test
    void a210InventoryOnlyProductsAuditAndReverseAfterCapabilityIsRemoved() {
        jdbcTemplate.update("""
            UPDATE md_product
            SET is_purchase = FALSE, is_sale = FALSE, is_produce = FALSE, is_subcontract = FALSE
            WHERE id = ?::uuid
            """, productId);
        for (var kind : CapabilityDocument.values()) {
            setInventoryCapability(true);
            var billNo = runPrefix + "-A210-REVERSE-" + kind.name();
            seedCapabilityDraftHeader(kind, billNo);
            saveCapabilityDraft(kind, billNo, false);
            var quantities = inventoryQuantities();
            auditCapabilityDraft(kind, billNo);
            assertThat(jdbcTemplate.queryForObject(
                "SELECT status FROM " + kind.table + " WHERE bill_no = ?", String.class, billNo
            )).as("%s audit", kind).isEqualTo("AUDITED");

            setInventoryCapability(false);
            reverseCapabilityDraft(kind, billNo);

            assertThat(jdbcTemplate.queryForObject(
                "SELECT status FROM " + kind.table + " WHERE bill_no = ?", String.class, billNo
            )).as("%s reverse remains available", kind).isEqualTo("DRAFT");
            assertThat(inventoryQuantities()).as("%s reverse restores both warehouses", kind).isEqualTo(quantities);
        }
    }

    @Test
    void a210OpeningStockRejectsNonInventoryProductAndRollsBackEarlierRows() {
        var blockedCode = productCode + "-NONSTOCK";
        nonInventoryProductId = jdbcTemplate.queryForObject("""
            INSERT INTO md_product (
                code, name, spec, unit, product_category_id, unit_id, enabled, audit_status, is_inventory
            )
            SELECT ?, ?, spec, unit, product_category_id, unit_id, TRUE, 'AUDITED', FALSE
            FROM md_product WHERE id = ?::uuid
            RETURNING id::text
            """, String.class, blockedCode, runPrefix + " 不可库存", productId);
        var before = capabilityInventorySnapshot();

        assertInventoryCapabilityRejected(() -> openingStockService.saveRows(List.of(
            openingLine("120"),
            new OpeningStockService.OpeningStockLineRequest(blockedCode, sourceWarehouseCode, BigDecimal.ONE, BigDecimal.ONE, null)
        )));

        assertThat(capabilityInventorySnapshot()).isEqualTo(before);
        for (var table : List.of("inv_stock_balance", "inv_stock_txn", "inv_stock_opening")) {
            assertThat(jdbcTemplate.queryForObject(
                "SELECT count(*) FROM " + table + " WHERE product_id = ?::uuid", Integer.class, nonInventoryProductId
            )).as("%s has no rejected opening row", table).isZero();
        }
        setInventoryCapability(false);
        assertInventoryCapabilityRejected(() -> openingStockService.saveRows(List.of(openingLine("120"))));
        assertThat(capabilityInventorySnapshot()).isEqualTo(before);
    }

    @Test
    void stockCountLossDraftAndAuditedDocumentsCanExportAndPrint() {
        var countLoss = insertWarehouseDocument(
            "stock_count_loss",
            "stock_count_loss_line",
            "QTRK-LOSS",
            new BigDecimal("2")
        );

        assertStockCountLossOutputs(countLoss.billNo(), "DRAFT");
        stockCountLossAppService.audit(countLoss.billNo());
        assertStockCountLossOutputs(countLoss.billNo(), "AUDITED");

        jdbcTemplate.update("UPDATE stock_count_loss SET status = 'VOID' WHERE bill_no = ?", countLoss.billNo());
        assertThatThrownBy(() -> documentOutputController.exportCsv("stock-count-loss", countLoss.billNo()))
            .isInstanceOfSatisfying(ResponseStatusException.class, exception -> {
                assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(exception.getReason()).contains("状态不允许输出");
            });
        assertThatThrownBy(() -> documentOutputController.exportCsv("stock-count-loss", runPrefix + "-MISSING"))
            .isInstanceOfSatisfying(ResponseStatusException.class, exception ->
                assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    @Test
    void migratedHeaderOnlyPostingCanBeReversedWithoutGuessingItsOldLine() {
        var document = insertWarehouseDocument(
            "other_stock_in", "other_stock_in_line", "QTRK-IN", new BigDecimal("5")
        );
        markOtherStockInAudited(document);
        var historicalId = insertMigratedHeaderOnlyFact(
            document, accountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "105", 1
        );
        setSourceBalance("105");

        otherStockInAppService.reverse(document.billNo());

        var reverse = fact(document, "OTHER_STOCK_IN_REVERSE", sourceWarehouseId);
        assertExactSource(reverse, document, "REVERSE", "-5");
        assertThat(reverse.get("reversalOfTxnId")).isEqualTo(historicalId);
        assertThat(jdbcTemplate.queryForMap("""
            SELECT source_bill_line_id::text AS "sourceBillLineId",
                   trace_quality AS "traceQuality",
                   reversal_of_txn_id::text AS "reversalOfTxnId"
            FROM inv_stock_txn
            WHERE id = ?::uuid
            """, historicalId))
            .containsEntry("sourceBillLineId", null)
            .containsEntry("traceQuality", "HEADER_ONLY")
            .containsEntry("reversalOfTxnId", null);
        assertThat(otherStockInStatus(document)).isEqualTo("DRAFT");
        assertBalanceAndLedger(sourceWarehouseId, "100");
    }

    @Test
    void migratedHeaderOnlyReservationUsesItsLegacyDeliveryPrefix() {
        var document = insertDeliveryDocument("5");
        markDeliveryAudited(document);
        var historicalId = insertMigratedHeaderOnlyFactWithPrefix(
            document, accountSetId,
            "DELIVERY_NOTICE_RESERVE", "DELIVERY_NOTICE",
            "RESERVE", "0", "100", 1
        );
        setSourceReservation("5");

        deliveryNoticeAppService.reverse(document.billNo());

        var release = fact(document, "DELIVERY_NOTICE_RESERVE_REVERSE", sourceWarehouseId);
        assertExactSource(release, document, "RELEASE", "0");
        assertThat(release.get("reversalOfTxnId")).isEqualTo(historicalId);
        assertThat(deliveryStatus(document)).isEqualTo("DRAFT");
        assertThat(stockTriple())
            .containsEntry("onHand", new BigDecimal("100.0000"))
            .containsEntry("reserved", new BigDecimal("0.0000"))
            .containsEntry("available", new BigDecimal("100.0000"));
        assertBalanceAndLedger(sourceWarehouseId, "100");
    }

    @Test
    void migratedReservationAlreadyFollowedByLegacyReleaseIsNotReleasedTwice() {
        var document = insertDeliveryDocument("5");
        markDeliveryAudited(document);
        insertMigratedHeaderOnlyFactWithPrefix(
            document, accountSetId,
            "DELIVERY_NOTICE_RESERVE", "DELIVERY_NOTICE",
            "RESERVE", "0", "100", 1
        );
        insertMigratedHeaderOnlyFactWithPrefix(
            document, accountSetId,
            "DELIVERY_NOTICE_RESERVE_REVERSE", "DELIVERY_NOTICE_REVERSE",
            "RELEASE", "0", "100", 2
        );
        setSourceReservation("5");

        assertThatThrownBy(() -> deliveryNoticeAppService.reverse(document.billNo()))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT))
            .hasMessageContaining("未找到可关联的原库存流水");

        assertThat(deliveryStatus(document)).isEqualTo("AUDITED");
        assertThat(stockTriple())
            .containsEntry("reserved", new BigDecimal("5.0000"))
            .containsEntry("available", new BigDecimal("95.0000"));
        assertThat(jdbcTemplate.queryForObject("""
            SELECT count(*)::int
            FROM inv_stock_txn
            WHERE source_bill_id = ?::uuid
              AND txn_type = 'DELIVERY_NOTICE_RESERVE_REVERSE'
            """, Integer.class, document.billId())).isEqualTo(1);
    }

    @Test
    void ambiguousMigratedHeaderOnlyPostingsFailClosedAndRollbackTheDocument() {
        var document = insertWarehouseDocument(
            "other_stock_in", "other_stock_in_line", "QTRK-IN", new BigDecimal("5")
        );
        markOtherStockInAudited(document);
        insertMigratedHeaderOnlyFact(document, accountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "105", 1);
        insertMigratedHeaderOnlyFact(document, accountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "110", 2);
        setSourceBalance("110");

        assertThatThrownBy(() -> otherStockInAppService.reverse(document.billNo()))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT))
            .hasMessageContaining("存在歧义");

        assertThat(otherStockInStatus(document)).isEqualTo("AUDITED");
        assertThat(reverseFactCount(document)).isZero();
        assertBalanceAndLedger(sourceWarehouseId, "110");
    }

    @Test
    void migratedHeaderOnlyFallbackNeverCrossesAccountSetScope() {
        var document = insertWarehouseDocument(
            "other_stock_in", "other_stock_in_line", "QTRK-IN", new BigDecimal("5")
        );
        markOtherStockInAudited(document);
        isolatedAccountSetId = insertIsolatedAccountSet();
        var foreignHistoricalId = insertMigratedHeaderOnlyFact(
            document, isolatedAccountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "5", 1
        );

        assertThatThrownBy(() -> otherStockInAppService.reverse(document.billNo()))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT))
            .hasMessageContaining("未找到可关联的原库存流水");

        assertThat(otherStockInStatus(document)).isEqualTo("AUDITED");
        assertThat(reverseFactCount(document)).isZero();
        assertThat(jdbcTemplate.queryForObject("""
            SELECT count(*)::int
            FROM inv_stock_txn
            WHERE reversal_of_txn_id = ?::uuid
            """, Integer.class, foreignHistoricalId)).isZero();
        assertBalanceAndLedger(sourceWarehouseId, "100");
    }

    @Test
    void exactPostingRemainsPreferredOverAmbiguousMigratedHistory() {
        var document = insertWarehouseDocument(
            "other_stock_in", "other_stock_in_line", "QTRK-IN", new BigDecimal("5")
        );
        otherStockInAppService.audit(document.billNo());
        var exactId = String.valueOf(fact(document, "OTHER_STOCK_IN", sourceWarehouseId).get("id"));
        insertMigratedHeaderOnlyFact(document, accountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "110", 1);
        insertMigratedHeaderOnlyFact(document, accountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "115", 2);
        setSourceBalance("115");

        otherStockInAppService.reverse(document.billNo());

        var reverse = fact(document, "OTHER_STOCK_IN_REVERSE", sourceWarehouseId);
        assertThat(reverse.get("reversalOfTxnId")).isEqualTo(exactId);
        assertThat(otherStockInStatus(document)).isEqualTo("DRAFT");
        assertBalanceAndLedger(sourceWarehouseId, "110");
    }

    @Test
    void migratedForwardAlreadyFollowedByHistoricalReverseIsNotReversedTwice() {
        var document = insertWarehouseDocument(
            "other_stock_in", "other_stock_in_line", "QTRK-IN", new BigDecimal("5")
        );
        markOtherStockInAudited(document);
        insertMigratedHeaderOnlyFact(document, accountSetId, "OTHER_STOCK_IN", "AUDIT", "5", "105", 1);
        insertMigratedHeaderOnlyFact(
            document, accountSetId, "OTHER_STOCK_IN_REVERSE", "REVERSE", "-5", "100", 2
        );

        assertThatThrownBy(() -> otherStockInAppService.reverse(document.billNo()))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode())
                .isEqualTo(HttpStatus.CONFLICT))
            .hasMessageContaining("未找到可关联的原库存流水");

        assertThat(otherStockInStatus(document)).isEqualTo("AUDITED");
        assertThat(reverseFactCount(document)).isEqualTo(1);
        assertBalanceAndLedger(sourceWarehouseId, "100");
    }

    @Test
    void concurrentAbsoluteOpeningSavesSerializeBalanceAndLedger() throws Exception {
        var start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var first = executor.submit(() -> saveOpeningAfter(start, "120"));
            var second = executor.submit(() -> saveOpeningAfter(start, "140"));
            start.countDown();
            assertThat(first.get(10, TimeUnit.SECONDS)).isInstanceOf(Map.class);
            assertThat(second.get(10, TimeUnit.SECONDS)).isInstanceOf(Map.class);
        } finally {
            executor.shutdownNow();
        }

        var balance = jdbcTemplate.queryForObject("""
            SELECT qty_on_hand
            FROM inv_stock_balance
            WHERE account_set_id = ?::uuid
              AND product_id = ?::uuid
              AND warehouse_id = ?::uuid
            """, BigDecimal.class, accountSetId, productId, sourceWarehouseId);
        assertThat(balance).isIn(new BigDecimal("120.0000"), new BigDecimal("140.0000"));

        var facts = jdbcTemplate.queryForList("""
            SELECT qty_delta AS "qtyDelta",
                   qty_on_hand_after AS "qtyOnHandAfter"
            FROM inv_stock_txn
            WHERE account_set_id = ?::uuid
              AND product_id = ?::uuid
              AND warehouse_id = ?::uuid
            ORDER BY occurred_at, id
            """, accountSetId, productId, sourceWarehouseId);
        assertThat(facts).hasSize(3);
        var cumulative = BigDecimal.ZERO;
        for (var fact : facts) {
            cumulative = cumulative.add((BigDecimal) fact.get("qtyDelta"));
            assertThat((BigDecimal) fact.get("qtyOnHandAfter")).isEqualByComparingTo(cumulative);
        }
        assertThat(cumulative).isEqualByComparingTo(balance);
        assertBalanceAndLedger(sourceWarehouseId, balance.toPlainString());
    }

    @Test
    void postingFactClockFollowsBalanceSerializationNotTransactionStart() throws Exception {
        var firstSourceId = UUID.randomUUID();
        var secondSourceId = UUID.randomUUID();
        var first = InventoryPostingCommand.document(
            productCode, sourceWarehouseCode, new BigDecimal("7"),
            "A147_CLOCK", "A147_CLOCK", firstSourceId, UUID.randomUUID(),
            runPrefix + "-CLOCK-A", BUSINESS_DATE, PostingAction.AUDIT
        );
        var second = InventoryPostingCommand.document(
            productCode, sourceWarehouseCode, new BigDecimal("11"),
            "A147_CLOCK", "A147_CLOCK", secondSourceId, UUID.randomUUID(),
            runPrefix + "-CLOCK-B", BUSINESS_DATE, PostingAction.AUDIT
        );
        var transactionStarted = new CountDownLatch(1);
        var firstCommitted = new CountDownLatch(1);
        var executor = Executors.newSingleThreadExecutor();
        try {
            var blockedSecond = executor.submit(() -> {
                bindTenant();
                try {
                    return new TransactionTemplate(transactionManager).execute(status -> {
                        jdbcTemplate.queryForObject("SELECT now()", java.sql.Timestamp.class);
                        transactionStarted.countDown();
                        try {
                            assertThat(firstCommitted.await(10, TimeUnit.SECONDS)).isTrue();
                        } catch (InterruptedException exception) {
                            Thread.currentThread().interrupt();
                            throw new IllegalStateException(exception);
                        }
                        return inventoryPostingService.post(second);
                    });
                } finally {
                    TenantContext.clear();
                    RequestContextHolder.resetRequestAttributes();
                }
            });
            assertThat(transactionStarted.await(10, TimeUnit.SECONDS)).isTrue();
            inventoryPostingService.post(first);
            firstCommitted.countDown();
            assertThat(blockedSecond.get(10, TimeUnit.SECONDS)).isInstanceOf(Map.class);
        } finally {
            firstCommitted.countDown();
            executor.shutdownNow();
        }

        var facts = jdbcTemplate.queryForList("""
            SELECT source_bill_id::text AS "sourceBillId",
                   qty_delta AS "qtyDelta",
                   qty_on_hand_after AS "qtyOnHandAfter"
            FROM inv_stock_txn
            WHERE source_bill_type = 'A147_CLOCK'
              AND source_bill_id IN (?::uuid, ?::uuid)
            ORDER BY occurred_at, id
            """, firstSourceId, secondSourceId);
        assertThat(facts).extracting(row -> row.get("sourceBillId"))
            .containsExactly(firstSourceId.toString(), secondSourceId.toString());
        assertThat((BigDecimal) facts.get(0).get("qtyOnHandAfter")).isEqualByComparingTo("107");
        assertThat((BigDecimal) facts.get(1).get("qtyOnHandAfter")).isEqualByComparingTo("118");
        assertBalanceAndLedger(sourceWarehouseId, "118");
    }

    @Test
    void openingPreservesReservationsUsesShanghaiFactDateAndRejectsBelowReserved() {
        jdbcTemplate.update("""
            UPDATE inv_stock_balance
            SET qty_reserved = 30, qty_available = 70
            WHERE account_set_id = ?::uuid
              AND product_id = ?::uuid
              AND warehouse_id = ?::uuid
            """, accountSetId, productId, sourceWarehouseId);

        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbcTemplate.execute("SET LOCAL TIME ZONE 'America/Los_Angeles'");
            openingStockService.saveRows(List.of(openingLine("120")));
        });
        assertThat(stockTriple()).containsEntry("onHand", new BigDecimal("120.0000"))
            .containsEntry("reserved", new BigDecimal("30.0000"))
            .containsEntry("available", new BigDecimal("90.0000"));
        assertThat(jdbcTemplate.queryForObject("""
            SELECT source_bill_date = (occurred_at AT TIME ZONE 'Asia/Shanghai')::date
            FROM inv_stock_txn
            WHERE product_id = ?::uuid
              AND warehouse_id = ?::uuid
              AND txn_type = 'OPENING_STOCK'
            ORDER BY occurred_at DESC, id DESC
            LIMIT 1
            """, Boolean.class, productId, sourceWarehouseId)).isTrue();

        inventoryPostingService.shipReserved(InventoryPostingCommand.test(
            productCode,
            sourceWarehouseCode,
            new BigDecimal("5"),
            "A147_RESERVED_SHIP",
            "A147_TEST",
            UUID.randomUUID(),
            UUID.randomUUID(),
            runPrefix + "-RESERVED-SHIP",
            BUSINESS_DATE,
            PostingAction.AUDIT
        ));
        assertThat(stockTriple()).containsEntry("onHand", new BigDecimal("115.0000"))
            .containsEntry("reserved", new BigDecimal("25.0000"))
            .containsEntry("available", new BigDecimal("90.0000"));

        var before = stockAndOpeningSnapshot();
        assertThatThrownBy(() -> openingStockService.saveRows(List.of(openingLine("24"))))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode()).isEqualTo(HttpStatus.CONFLICT))
            .hasMessageContaining("期初数量不能小于已预留数量");
        assertThat(stockAndOpeningSnapshot()).isEqualTo(before);
    }

    @Test
    void reversedDraftLineReplacementDowngradesOldFactsWithoutRetargeting() throws Exception {
        var firstRequest = otherStockInRequest(null, "10");
        var saved = otherStockInAppService.saveDraft(firstRequest);
        var billId = String.valueOf(saved.get("id"));
        var billNo = String.valueOf(saved.get("billNo"));
        var oldLineId = lineId("other_stock_in_line", billId);
        otherStockInAppService.audit(billNo);

        var auditedSnapshot = inventoryDocumentSnapshot("other_stock_in", "other_stock_in_line", billId);
        var failureLogBaseline = endpointFailureLogIds("POST /api/other-stock-ins/draft");
        try {
            var session = new MockHttpSession();
            session.setAttribute(CurrentSessionService.SESSION_USERNAME, "admin");
            mockMvc.perform(post("/api/other-stock-ins/draft")
                    .session(session)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsBytes(otherStockInRequest(billNo, "12"))))
                .andExpect(status().isConflict());

            bindTenant();
            assertThat(inventoryDocumentSnapshot("other_stock_in", "other_stock_in_line", billId))
                .as("HTTP 409 must preserve header, lines, balance, ledger and successful business logs")
                .isEqualTo(auditedSnapshot);
            var failureLogs = newEndpointFailureLogs("POST /api/other-stock-ins/draft", failureLogBaseline);
            assertThat(failureLogs).singleElement().satisfies(log -> assertThat(log)
                .containsEntry("module", "SECURITY")
                .containsEntry("action", "WRITE_FAILED")
                .containsEntry("targetType", "http_endpoint")
                .containsEntry("targetNo", "POST /api/other-stock-ins/draft")
                .containsEntry("success", false));
            assertThat(failureLogs.getFirst().get("targetId")).isNull();
            assertThat(failureLogs.getFirst().get("beforeState")).isNull();
            assertThat(failureLogs.getFirst().get("afterState")).isNull();
            assertThat(String.valueOf(failureLogs.getFirst().get("reason")))
                .contains("只有草稿")
                .doesNotContain(billNo);
        } finally {
            bindTenant();
            deleteEndpointFailureLogs("POST /api/other-stock-ins/draft", failureLogBaseline);
        }

        otherStockInAppService.reverse(billNo);
        var immutableBeforeReplacement = oldFactBusinessFields(billId);
        assertThat(immutableBeforeReplacement).hasSize(2);
        otherStockInAppService.saveDraft(otherStockInRequest(billNo, "12"));
        var newLineId = lineId("other_stock_in_line", billId);
        assertThat(newLineId).isNotEqualTo(oldLineId);
        assertThat(oldFactBusinessFields(billId)).isEqualTo(immutableBeforeReplacement);
        assertThat(jdbcTemplate.queryForList("""
            SELECT source_bill_line_id::text AS "sourceBillLineId",
                   trace_quality AS "traceQuality"
            FROM inv_stock_txn
            WHERE source_bill_id = ?::uuid
            ORDER BY occurred_at, id
            """, billId))
            .allSatisfy(row -> assertThat(row)
                .containsEntry("sourceBillLineId", null)
                .containsEntry("traceQuality", "HEADER_ONLY"));

        otherStockInAppService.audit(billNo);
        var currentFacts = jdbcTemplate.queryForList("""
            SELECT source_bill_line_id::text AS "sourceBillLineId",
                   trace_quality AS "traceQuality",
                   qty_delta AS "qtyDelta"
            FROM inv_stock_txn
            WHERE source_bill_id = ?::uuid
            ORDER BY occurred_at, id
            """, billId);
        assertThat(currentFacts).hasSize(3);
        assertThat(currentFacts.subList(0, 2)).allSatisfy(row -> assertThat(row)
            .containsEntry("sourceBillLineId", null)
            .containsEntry("traceQuality", "HEADER_ONLY"));
        assertThat(currentFacts.get(2))
            .containsEntry("sourceBillLineId", newLineId)
            .containsEntry("traceQuality", "EXACT");
        assertThat((BigDecimal) currentFacts.get(2).get("qtyDelta")).isEqualByComparingTo("12");
        assertBalanceAndLedger(sourceWarehouseId, "112");
    }

    @Test
    void auditedDeliverySaveIsZeroMutationAndPostingHistoryBlocksPhysicalDelete() {
        var request = deliveryRequest(null, "8");
        var saved = deliveryNoticeAppService.saveDraft(request);
        var billId = String.valueOf(saved.get("id"));
        var billNo = String.valueOf(saved.get("billNo"));
        deliveryNoticeAppService.audit(billNo);

        var audited = deliverySnapshot(billId);
        assertThatThrownBy(() -> deliveryNoticeAppService.saveDraft(deliveryRequest(billNo, "9")))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode()).isEqualTo(HttpStatus.CONFLICT));
        assertThat(deliverySnapshot(billId)).isEqualTo(audited);

        deliveryNoticeAppService.reverse(billNo);
        assertThatThrownBy(() -> deliveryNoticeAppService.delete(billNo))
            .isInstanceOf(ResponseStatusException.class)
            .satisfies(error -> assertThat(((ResponseStatusException) error).getStatusCode()).isEqualTo(HttpStatus.CONFLICT))
            .hasMessageContaining("已有库存过账历史");
        assertThat(jdbcTemplate.queryForObject(
            "SELECT status FROM delivery_notice WHERE id = ?::uuid",
            String.class,
            billId
        )).isEqualTo("DRAFT");
        assertThat(jdbcTemplate.queryForObject(
            "SELECT count(*)::int FROM inv_stock_txn WHERE source_bill_id = ?::uuid",
            Integer.class,
            billId
        )).isEqualTo(2);
    }

    @Test
    void deliveryDeleteVersusAuditNeverLeavesOrphanInventoryHistory() throws Exception {
        var saved = deliveryNoticeAppService.saveDraft(deliveryRequest(null, "6"));
        var billId = String.valueOf(saved.get("id"));
        var billNo = String.valueOf(saved.get("billNo"));
        var start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        Object auditOutcome;
        Object deleteOutcome;
        try {
            var audit = executor.submit(() -> deliveryActionAfter(start, () -> deliveryNoticeAppService.audit(billNo)));
            var delete = executor.submit(() -> deliveryActionAfter(start, () -> deliveryNoticeAppService.delete(billNo)));
            start.countDown();
            auditOutcome = audit.get(10, TimeUnit.SECONDS);
            deleteOutcome = delete.get(10, TimeUnit.SECONDS);
            assertThat(List.of(auditOutcome, deleteOutcome).stream().filter(Map.class::isInstance)).hasSize(1);
        } finally {
            executor.shutdownNow();
        }

        var headerRows = jdbcTemplate.queryForList(
            "SELECT status FROM delivery_notice WHERE id = ?::uuid", billId
        );
        var factCount = jdbcTemplate.queryForObject(
            "SELECT count(*)::int FROM inv_stock_txn WHERE source_bill_id = ?::uuid", Integer.class, billId
        );
        var locked = jdbcTemplate.queryForObject(
            "SELECT inventory_opening_locked FROM public.sys_account_set WHERE id = ?::uuid", Boolean.class, accountSetId
        );
        if (auditOutcome instanceof Map) {
            assertThat(deleteOutcome).isInstanceOfSatisfying(ResponseStatusException.class, exception -> {
                assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(exception.getReason()).isEqualTo("只有草稿发货通知单可以删除");
            });
            assertThat(headerRows).singleElement().satisfies(row -> assertThat(row.get("status")).isEqualTo("AUDITED"));
            assertThat(factCount).isEqualTo(1);
            assertThat(stockTriple()).containsEntry("onHand", new BigDecimal("100.0000"))
                .containsEntry("reserved", new BigDecimal("6.0000"))
                .containsEntry("available", new BigDecimal("94.0000"));
            assertThat(locked).isTrue();
        } else {
            assertThat(deleteOutcome).isInstanceOf(Map.class);
            // requireForBill locks the header before auditing. A committed deletion
            // therefore fails there with 404, before transition or stock posting.
            assertThat(auditOutcome).isInstanceOfSatisfying(ResponseStatusException.class, exception -> {
                assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
                assertThat(exception.getReason()).isEqualTo("单据不存在");
            });
            assertThat(headerRows).isEmpty();
            assertThat(factCount).isZero();
            assertThat(stockTriple()).containsEntry("onHand", new BigDecimal("100.0000"))
                .containsEntry("reserved", new BigDecimal("0.0000"))
                .containsEntry("available", new BigDecimal("100.0000"));
            assertThat(locked).isFalse();
        }
        assertThat(jdbcTemplate.queryForObject("""
            SELECT count(*)::int
            FROM inv_stock_txn txn
            LEFT JOIN delivery_notice header ON header.id = txn.source_bill_id
            WHERE txn.source_bill_id = ?::uuid
              AND header.id IS NULL
            """, Integer.class, billId)).isZero();
    }

    private void bindTenant() {
        TenantContext.setTenant(accountSet);
        var request = new MockHttpServletRequest();
        request.getSession(true).setAttribute(CurrentSessionService.SESSION_USERNAME, "admin");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }

    private Object saveOpeningAfter(CountDownLatch start, String quantity) {
        bindTenant();
        try {
            start.await();
            return openingStockService.saveRows(List.of(openingLine(quantity)));
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return exception;
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private Object postWithTenant(InventoryPostingCommand command) {
        bindTenant();
        try {
            return inventoryPostingService.post(command);
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private OpeningStockService.OpeningStockLineRequest openingLine(String quantity) {
        return new OpeningStockService.OpeningStockLineRequest(
            productCode,
            sourceWarehouseCode,
            new BigDecimal(quantity),
            BigDecimal.ONE,
            null
        );
    }

    private void setInventoryCapability(boolean enabled) {
        jdbcTemplate.update("UPDATE md_product SET is_inventory = ? WHERE id = ?::uuid", enabled, productId);
    }

    private void assertInventoryCapabilityRejected(Runnable action) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(ResponseStatusException.class, exception -> {
            assertThat(exception.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(exception.getReason()).contains("可库存");
        });
    }

    private Map<String, Object> capabilityInventorySnapshot() {
        return Map.of(
            "balances", jdbcTemplate.queryForList("SELECT * FROM inv_stock_balance WHERE product_id = ?::uuid ORDER BY id", productId),
            "facts", jdbcTemplate.queryForList("SELECT * FROM inv_stock_txn WHERE product_id = ?::uuid ORDER BY id", productId),
            "opening", jdbcTemplate.queryForList("SELECT * FROM inv_stock_opening WHERE product_id = ?::uuid ORDER BY id", productId)
        );
    }

    private List<Map<String, Object>> inventoryQuantities() {
        return jdbcTemplate.queryForList("""
            SELECT warehouse_id, qty_on_hand, qty_available, qty_reserved
            FROM inv_stock_balance WHERE product_id = ?::uuid ORDER BY warehouse_id
            """, productId);
    }

    private Map<String, Object> capabilityDocumentSnapshot(CapabilityDocument kind, String billNo) {
        return Map.of(
            "header", jdbcTemplate.queryForList("SELECT * FROM " + kind.table + " WHERE bill_no = ?", billNo),
            "lines", jdbcTemplate.queryForList("SELECT line.* FROM " + kind.table + "_line line JOIN "
                + kind.table + " bill ON bill.id = line.bill_id WHERE bill.bill_no = ? ORDER BY line.line_no", billNo),
            "inventory", capabilityInventorySnapshot(),
            "logs", jdbcTemplate.queryForList("SELECT * FROM sys_operation_log WHERE target_no = ? ORDER BY id", billNo),
            "gain", jdbcTemplate.queryForList("SELECT * FROM stock_count_gain WHERE bill_no = ?", "PY-" + billNo),
            "loss", jdbcTemplate.queryForList("SELECT * FROM stock_count_loss WHERE bill_no = ?", "PK-" + billNo)
        );
    }

    private void seedCapabilityDraftHeader(CapabilityDocument kind, String billNo) {
        // The formal API accepts an explicit number only for an existing draft. Keep the
        // owned number for precise cleanup, then exercise actual save/replace/audit services.
        assertThat(jdbcTemplate.update("INSERT INTO " + kind.table
            + " (bill_no, bill_date, status) VALUES (?, ?, 'DRAFT')", billNo, BUSINESS_DATE)).isEqualTo(1);
    }

    private void saveCapabilityDraft(CapabilityDocument kind, String billNo, boolean byId) {
        var id = byId ? productId : null;
        var date = BUSINESS_DATE.toString();
        var qty = new BigDecimal("2");
        switch (kind) {
            case IN -> otherStockInAppService.saveDraft(new OtherStockInAppService.OtherStockInDraftRequest(
                billNo, null, date, "A210", "A210", List.of(new OtherStockInAppService.OtherStockInLineRequest(
                    id, productCode, sourceWarehouseCode, null, qty, BigDecimal.ONE, null))));
            case OUT -> otherStockOutAppService.saveDraft(new OtherStockOutAppService.OtherStockOutDraftRequest(
                billNo, null, date, "A210", "A210", List.of(new OtherStockOutAppService.OtherStockOutLineRequest(
                    id, productCode, sourceWarehouseCode, null, qty, BigDecimal.ONE, null))));
            case TRANSFER -> stockTransferAppService.saveDraft(new StockTransferAppService.StockTransferDraftRequest(
                billNo, null, date, "A210", "A210", List.of(new StockTransferAppService.StockTransferLineRequest(
                    id, productCode, sourceWarehouseCode, targetWarehouseCode, null, qty, BigDecimal.ONE, null))));
            case COUNT -> {
                var mutation = countMutationRequest(billNo);
                stockCountAppService.saveDraft(new StockCountAppService.StockCountDraftRequest(
                    billNo, null, date, "A210", "A210", null, List.of(new StockCountAppService.StockCountLineRequest(
                        id, productCode, sourceWarehouseCode, null, new BigDecimal("100"), BigDecimal.ONE, null)),
                    mutation.documentId(), mutation.version(), mutation.expectedAccountSetId()));
            }
            case GAIN -> stockCountGainAppService.saveDraft(new StockCountGainAppService.StockCountGainDraftRequest(
                billNo, null, date, "A210", "A210", List.of(new StockCountGainAppService.StockCountGainLineRequest(
                    id, productCode, sourceWarehouseCode, null, qty, BigDecimal.ONE, null))));
            case LOSS -> stockCountLossAppService.saveDraft(new StockCountLossAppService.StockCountLossDraftRequest(
                billNo, null, date, "A210", "A210", List.of(new StockCountLossAppService.StockCountLossLineRequest(
                    id, productCode, sourceWarehouseCode, null, qty, BigDecimal.ONE, null))));
        }
    }

    private StockCountBaselineService.MutationRequest countMutationRequest(String billNo) {
        var header = jdbcTemplate.queryForMap("SELECT id::text AS id,version::text AS version FROM stock_count WHERE bill_no=?", billNo);
        return new StockCountBaselineService.MutationRequest(String.valueOf(header.get("id")),
            String.valueOf(header.get("version")), currentSessionService.currentAccountSetId());
    }

    private void auditCapabilityDraft(CapabilityDocument kind, String billNo) {
        switch (kind) {
            case IN -> otherStockInAppService.audit(billNo);
            case OUT -> otherStockOutAppService.audit(billNo);
            case TRANSFER -> stockTransferAppService.audit(billNo);
            case COUNT -> stockCountAppService.audit(billNo, countMutationRequest(billNo));
            case GAIN -> stockCountGainAppService.audit(billNo);
            case LOSS -> stockCountLossAppService.audit(billNo);
        }
    }

    private void reverseCapabilityDraft(CapabilityDocument kind, String billNo) {
        switch (kind) {
            case IN -> otherStockInAppService.reverse(billNo);
            case OUT -> otherStockOutAppService.reverse(billNo);
            case TRANSFER -> stockTransferAppService.reverse(billNo);
            case COUNT -> {
                var detail = stockCountAppService.detail(billNo);
                assertThat(((Map<?, ?>) detail.get("document")).get("hasDownstream")).isEqualTo(false);
                stockCountAppService.reverse(billNo, countMutationRequest(billNo));
            }
            case GAIN -> stockCountGainAppService.reverse(billNo);
            case LOSS -> stockCountLossAppService.reverse(billNo);
        }
    }

    private Map<String, Object> stockTriple() {
        return jdbcTemplate.queryForMap("""
            SELECT qty_on_hand AS "onHand",
                   qty_reserved AS reserved,
                   qty_available AS available
            FROM inv_stock_balance
            WHERE account_set_id = ?::uuid
              AND product_id = ?::uuid
              AND warehouse_id = ?::uuid
            """, accountSetId, productId, sourceWarehouseId);
    }

    private String stockAndOpeningSnapshot() {
        return jdbcTemplate.queryForObject("""
            SELECT concat_ws('|',
                balance.qty_on_hand::text,
                balance.qty_reserved::text,
                balance.qty_available::text,
                balance.amount::text,
                opening.qty::text,
                opening.unit_cost::text,
                opening.amount::text,
                (SELECT count(*)::text FROM inv_stock_txn txn
                 WHERE txn.product_id = balance.product_id
                   AND txn.warehouse_id = balance.warehouse_id)
            )
            FROM inv_stock_balance balance
            JOIN inv_stock_opening opening
              ON opening.account_set_id = balance.account_set_id
             AND opening.product_id = balance.product_id
             AND opening.warehouse_id = balance.warehouse_id
            WHERE balance.account_set_id = ?::uuid
              AND balance.product_id = ?::uuid
              AND balance.warehouse_id = ?::uuid
            """, String.class, accountSetId, productId, sourceWarehouseId);
    }

    private OtherStockInAppService.OtherStockInDraftRequest otherStockInRequest(String billNo, String quantity) {
        return new OtherStockInAppService.OtherStockInDraftRequest(
            billNo,
            null,
            BUSINESS_DATE.toString(),
            "A147",
            "A147 验收员",
            List.of(new OtherStockInAppService.OtherStockInLineRequest(
                productId,
                productCode,
                sourceWarehouseCode,
                null,
                new BigDecimal(quantity),
                BigDecimal.ONE,
                null
            ))
        );
    }

    private DeliveryNoticeAppService.DeliveryNoticeDraftRequest deliveryRequest(String billNo, String quantity) {
        return new DeliveryNoticeAppService.DeliveryNoticeDraftRequest(
            billNo,
            null,
            customerCode,
            BUSINESS_DATE.toString(),
            "A147",
            "A147 验收员",
            null,
            "CNY",
            List.of(new DeliveryNoticeAppService.DeliveryNoticeLineRequest(
                productId,
                productCode,
                sourceWarehouseCode,
                null,
                1,
                new BigDecimal(quantity),
                BigDecimal.ONE,
                BigDecimal.ZERO,
                null,
                null,
                null,
                null
            ))
        );
    }

    private Object deliveryActionAfter(
        CountDownLatch start,
        Supplier<Map<String, Object>> action
    ) {
        bindTenant();
        try {
            start.await();
            return action.get();
        } catch (ResponseStatusException exception) {
            return exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return exception;
        } finally {
            TenantContext.clear();
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private String lineId(String lineTable, String billId) {
        return jdbcTemplate.queryForObject(
            "SELECT id::text FROM %s WHERE bill_id = ?::uuid".formatted(lineTable),
            String.class,
            billId
        );
    }

    private List<Map<String, Object>> oldFactBusinessFields(String billId) {
        return jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   account_set_id::text AS "accountSetId",
                   txn_type AS "txnType",
                   product_id::text AS "productId",
                   warehouse_id::text AS "warehouseId",
                   qty_delta AS "qtyDelta",
                   source_bill_type AS "sourceBillType",
                   source_bill_id::text AS "sourceBillId",
                   source_bill_no AS "sourceBillNo",
                   source_bill_date AS "sourceBillDate",
                   posting_action AS "postingAction",
                   qty_on_hand_after AS "qtyOnHandAfter",
                   reversal_of_txn_id::text AS "reversalOfTxnId",
                   unit_cost AS "unitCost",
                   amount,
                   occurred_at AS "occurredAt"
            FROM inv_stock_txn
            WHERE source_bill_id = ?::uuid
            ORDER BY occurred_at, id
            """, billId);
    }

    private Map<String, Object> inventoryDocumentSnapshot(String headerTable, String lineTable, String billId) {
        return Map.of(
            "header", jdbcTemplate.queryForList(
                "SELECT id::text, bill_no, bill_date, status, total_amount, version, updated_at FROM %s WHERE id = ?::uuid".formatted(headerTable),
                billId
            ),
            "lines", jdbcTemplate.queryForList(
                "SELECT * FROM %s WHERE bill_id = ?::uuid ORDER BY line_no".formatted(lineTable),
                billId
            ),
            "facts", jdbcTemplate.queryForList(
                "SELECT * FROM inv_stock_txn WHERE source_bill_id = ?::uuid ORDER BY occurred_at, id",
                billId
            ),
            "stock", stockTriple(),
            "successLogs", jdbcTemplate.queryForList("""
                SELECT id::text AS id,
                       module_code AS module,
                       action_code AS action,
                       target_type AS "targetType",
                       target_id::text AS "targetId",
                       target_no AS "targetNo",
                       before_state::text AS "beforeState",
                       after_state::text AS "afterState"
                FROM sys_operation_log
                WHERE target_id = ?::uuid
                  AND success = TRUE
                ORDER BY operated_at, id
                """, billId)
        );
    }

    private List<String> endpointFailureLogIds(String endpoint) {
        return jdbcTemplate.queryForList("""
            SELECT id::text
            FROM sys_operation_log
            WHERE target_type = 'http_endpoint'
              AND target_no = ?
            ORDER BY operated_at, id
            """, String.class, endpoint);
    }

    private List<Map<String, Object>> newEndpointFailureLogs(String endpoint, List<String> baselineIds) {
        return jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   module_code AS module,
                   action_code AS action,
                   target_type AS "targetType",
                   target_id::text AS "targetId",
                   target_no AS "targetNo",
                   before_state::text AS "beforeState",
                   after_state::text AS "afterState",
                   failure_reason AS reason,
                   success
            FROM sys_operation_log
            WHERE target_type = 'http_endpoint'
              AND target_no = ?
            ORDER BY operated_at, id
            """, endpoint).stream()
            .filter(row -> !baselineIds.contains(String.valueOf(row.get("id"))))
            .toList();
    }

    private void deleteEndpointFailureLogs(String endpoint, List<String> baselineIds) {
        newEndpointFailureLogs(endpoint, baselineIds).forEach(row -> jdbcTemplate.update(
            "DELETE FROM sys_operation_log WHERE id = ?::uuid",
            row.get("id")
        ));
    }

    private Map<String, Object> deliverySnapshot(String billId) {
        return Map.of(
            "header", jdbcTemplate.queryForList(
                "SELECT id::text, bill_no, bill_date, status, total_amount, version, updated_at FROM delivery_notice WHERE id = ?::uuid",
                billId
            ),
            "lines", jdbcTemplate.queryForList(
                "SELECT * FROM delivery_notice_line WHERE bill_id = ?::uuid ORDER BY line_no",
                billId
            ),
            "facts", jdbcTemplate.queryForList(
                "SELECT * FROM inv_stock_txn WHERE source_bill_id = ?::uuid ORDER BY occurred_at, id",
                billId
            ),
            "stock", stockTriple()
        );
    }

    private void createFixture() {
        runPrefix = "A147TRC-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase();
        productCode = "CP-" + runPrefix;
        sourceWarehouseCode = "CK-S-" + runPrefix;
        targetWarehouseCode = "CK-T-" + runPrefix;
        productId = jdbcTemplate.queryForObject("""
            INSERT INTO md_product (
                code, name, spec, unit, product_category_id, unit_id, enabled, audit_status, is_sale
            )
            SELECT ?, ?, '', unit.code, category.id, unit.id, TRUE, 'AUDITED', TRUE
            FROM md_product_category category
            CROSS JOIN md_unit unit
            WHERE category.code = 'YCL' AND unit.code = 'PCS'
            RETURNING id::text
            """, String.class, productCode, runPrefix + " 追溯物料");
        sourceWarehouseId = insertWarehouse(sourceWarehouseCode, runPrefix + " 源仓");
        targetWarehouseId = insertWarehouse(targetWarehouseCode, runPrefix + " 目标仓");
        customerCode = "KH-" + runPrefix;
        customerId = jdbcTemplate.queryForObject(
            "INSERT INTO md_customer (code, name, enabled, audit_status) VALUES (?, ?, TRUE, 'AUDITED') RETURNING id::text",
            String.class,
            customerCode,
            runPrefix + " 客户"
        );

        jdbcTemplate.update("""
            INSERT INTO inv_stock_balance (
                account_set_id, product_id, warehouse_id,
                qty_on_hand, qty_available, qty_reserved
            )
            VALUES (?::uuid, ?::uuid, ?::uuid, 100, 100, 0),
                   (?::uuid, ?::uuid, ?::uuid, 0, 0, 0)
            """, accountSetId, productId, sourceWarehouseId, accountSetId, productId, targetWarehouseId);
        var openingId = UUID.randomUUID();
        jdbcTemplate.update("""
            INSERT INTO inv_stock_txn (
                account_set_id, txn_type, product_id, warehouse_id, qty_delta,
                source_bill_type, source_bill_id, source_bill_line_id,
                source_bill_no, source_bill_date, posting_action,
                qty_on_hand_after, trace_quality, amount
            )
            VALUES (
                ?::uuid, 'OPENING_STOCK', ?::uuid, ?::uuid, 100,
                'OPENING_STOCK', ?::uuid, ?::uuid,
                ?, ?, 'AUDIT', 100, 'CONTROLLED', 0
            )
            """, accountSetId, productId, sourceWarehouseId, openingId, openingId, "OPENING-" + runPrefix, BUSINESS_DATE);
    }

    private String insertWarehouse(String code, String name) {
        return jdbcTemplate.queryForObject("""
            INSERT INTO md_warehouse (code, name, warehouse_type, enabled, audit_status)
            VALUES (?, ?, '原料仓', TRUE, 'AUDITED')
            RETURNING id::text
            """, String.class, code, name);
    }

    private DocumentFixture insertWarehouseDocument(
        String headerTable,
        String lineTable,
        String billKind,
        BigDecimal quantity
    ) {
        var billNo = runPrefix + "-" + billKind;
        var billId = jdbcTemplate.queryForObject("""
            INSERT INTO %s (bill_no, bill_date, status)
            VALUES (?, ?, 'DRAFT')
            RETURNING id::text
            """.formatted(headerTable), String.class, billNo, BUSINESS_DATE);
        var lineId = jdbcTemplate.queryForObject("""
            INSERT INTO %s (
                bill_id, line_no, product_id, warehouse_id,
                qty, unit_price, amount
            )
            VALUES (?::uuid, 1, ?::uuid, ?::uuid, ?, 1, ?)
            RETURNING id::text
            """.formatted(lineTable), String.class, billId, productId, sourceWarehouseId, quantity, quantity);
        return new DocumentFixture(billId, lineId, billNo, sourceBillType(billKind));
    }

    private DocumentFixture insertTransferDocument(BigDecimal quantity) {
        var billNo = runPrefix + "-QTRK-TRANSFER";
        var billId = jdbcTemplate.queryForObject("""
            INSERT INTO stock_transfer (bill_no, bill_date, status)
            VALUES (?, ?, 'DRAFT')
            RETURNING id::text
            """, String.class, billNo, BUSINESS_DATE);
        var lineId = jdbcTemplate.queryForObject("""
            INSERT INTO stock_transfer_line (
                bill_id, line_no, product_id, source_warehouse_id,
                target_warehouse_id, qty, unit_price, amount
            )
            VALUES (?::uuid, 1, ?::uuid, ?::uuid, ?::uuid, ?, 1, ?)
            RETURNING id::text
            """, String.class, billId, productId, sourceWarehouseId, targetWarehouseId, quantity, quantity);
        return new DocumentFixture(billId, lineId, billNo, "STOCK_TRANSFER");
    }

    private DocumentFixture insertDeliveryDocument(String quantity) {
        var saved = deliveryNoticeAppService.saveDraft(deliveryRequest(null, quantity));
        var billId = String.valueOf(saved.get("id"));
        return new DocumentFixture(
            billId,
            lineId("delivery_notice_line", billId),
            String.valueOf(saved.get("billNo")),
            "DELIVERY_NOTICE"
        );
    }

    private void markOtherStockInAudited(DocumentFixture document) {
        jdbcTemplate.update(
            "UPDATE other_stock_in SET status = 'AUDITED' WHERE id = ?::uuid",
            document.billId()
        );
    }

    private void markDeliveryAudited(DocumentFixture document) {
        jdbcTemplate.update(
            "UPDATE delivery_notice SET status = 'AUDITED' WHERE id = ?::uuid",
            document.billId()
        );
    }

    private String insertMigratedHeaderOnlyFact(
        DocumentFixture document,
        String factAccountSetId,
        String txnType,
        String postingAction,
        String qtyDelta,
        String qtyOnHandAfter,
        int sequence
    ) {
        return insertMigratedHeaderOnlyFactWithPrefix(
            document, factAccountSetId, txnType, txnType,
            postingAction, qtyDelta, qtyOnHandAfter, sequence
        );
    }

    private String insertMigratedHeaderOnlyFactWithPrefix(
        DocumentFixture document,
        String factAccountSetId,
        String txnType,
        String sourceBillPrefix,
        String postingAction,
        String qtyDelta,
        String qtyOnHandAfter,
        int sequence
    ) {
        return jdbcTemplate.queryForObject("""
            INSERT INTO inv_stock_txn (
                account_set_id, txn_type, product_id, warehouse_id, qty_delta,
                source_bill_type, source_bill_id, source_bill_line_id,
                source_bill_no, source_bill_date, posting_action,
                qty_on_hand_after, trace_quality, reversal_of_txn_id,
                amount, occurred_at
            )
            VALUES (
                ?::uuid, ?, ?::uuid, ?::uuid, ?::numeric,
                ?, ?::uuid, NULL,
                ?, ?, ?,
                ?::numeric, 'HEADER_ONLY', NULL,
                0, clock_timestamp() + (? * INTERVAL '1 microsecond')
            )
            RETURNING id::text
            """, String.class,
            factAccountSetId, txnType, productId, sourceWarehouseId, qtyDelta,
            sourceBillPrefix + ":" + document.billNo(), document.billId(),
            document.billNo(), BUSINESS_DATE, postingAction,
            qtyOnHandAfter, sequence
        );
    }

    private void setSourceBalance(String quantity) {
        jdbcTemplate.update("""
            UPDATE inv_stock_balance
            SET qty_on_hand = ?::numeric,
                qty_available = ?::numeric,
                updated_at = now(),
                version = version + 1
            WHERE account_set_id = ?::uuid
              AND product_id = ?::uuid
              AND warehouse_id = ?::uuid
            """, quantity, quantity, accountSetId, productId, sourceWarehouseId);
    }

    private void setSourceReservation(String quantity) {
        jdbcTemplate.update("""
            UPDATE inv_stock_balance
            SET qty_reserved = ?::numeric,
                qty_available = qty_on_hand - ?::numeric,
                updated_at = now(),
                version = version + 1
            WHERE account_set_id = ?::uuid
              AND product_id = ?::uuid
              AND warehouse_id = ?::uuid
            """, quantity, quantity, accountSetId, productId, sourceWarehouseId);
    }

    private String otherStockInStatus(DocumentFixture document) {
        return jdbcTemplate.queryForObject(
            "SELECT status FROM other_stock_in WHERE id = ?::uuid",
            String.class,
            document.billId()
        );
    }

    private String deliveryStatus(DocumentFixture document) {
        return jdbcTemplate.queryForObject(
            "SELECT status FROM delivery_notice WHERE id = ?::uuid",
            String.class,
            document.billId()
        );
    }

    private int reverseFactCount(DocumentFixture document) {
        return jdbcTemplate.queryForObject("""
            SELECT count(*)::int
            FROM inv_stock_txn
            WHERE source_bill_id = ?::uuid
              AND posting_action = 'REVERSE'
            """, Integer.class, document.billId());
    }

    private String insertIsolatedAccountSet() {
        return jdbcTemplate.queryForObject("""
            INSERT INTO sys_account_set (
                code, name, environment, database_name, schema_name,
                attachment_prefix, redis_key_prefix, enabled, initialized
            )
            VALUES (
                ?, ?, '本地开发', current_database(), current_schema(),
                ?, ?, TRUE, TRUE
            )
            RETURNING id::text
            """, String.class,
            runPrefix + "-ISOLATED",
            runPrefix + " 隔离账套",
            "account-sets/" + runPrefix + "-ISOLATED",
            runPrefix + "-ISOLATED"
        );
    }

    private String sourceBillType(String billKind) {
        return switch (billKind) {
            case "QTRK-IN" -> "OTHER_STOCK_IN";
            case "QTRK-OUT" -> "OTHER_STOCK_OUT";
            case "QTRK-GAIN" -> "STOCK_COUNT_GAIN";
            case "QTRK-LOSS" -> "STOCK_COUNT_LOSS";
            default -> throw new IllegalArgumentException("未知库存单据测试类型: " + billKind);
        };
    }

    private void assertA86TargetStock(String expectedQuantity, int expectedBalanceCount, int expectedFactCount) {
        var balances = jdbcTemplate.queryForList("""
            SELECT account_set_id::text AS "accountSetId", product_id::text AS "productId",
                   qty_on_hand AS "onHand", qty_available AS available, qty_reserved AS reserved
            FROM inv_stock_balance WHERE warehouse_id = ?::uuid
            """, targetWarehouseId);
        assertThat(balances).hasSize(expectedBalanceCount);
        for (var balance : balances) {
            assertThat(balance).containsEntry("accountSetId", accountSetId).containsEntry("productId", productId);
            assertThat((BigDecimal) balance.get("reserved")).isEqualByComparingTo("0");
        }
        for (var quantityField : List.of("onHand", "available")) {
            assertThat(balances.stream().map(balance -> (BigDecimal) balance.get(quantityField))
                .reduce(BigDecimal.ZERO, BigDecimal::add)).isEqualByComparingTo(expectedQuantity);
        }
        assertThat(jdbcTemplate.queryForObject(
            "SELECT count(*)::int FROM inv_stock_txn WHERE warehouse_id = ?::uuid", Integer.class, targetWarehouseId
        )).isEqualTo(expectedFactCount);
    }

    private List<Map<String, Object>> a86DocumentFacts(DocumentFixture document) {
        // Read every fact for this header before checking tenant/product/warehouse identities.
        return jdbcTemplate.queryForList("""
            SELECT id::text AS id, account_set_id::text AS "accountSetId", txn_type AS "txnType",
                   product_id::text AS "productId", warehouse_id::text AS "warehouseId",
                   source_bill_type AS "sourceBillType", source_bill_id::text AS "sourceBillId",
                   source_bill_line_id::text AS "sourceBillLineId", source_bill_no AS "sourceBillNo",
                   to_char(source_bill_date, 'YYYY-MM-DD') AS "sourceBillDate",
                   posting_action AS "postingAction", trace_quality AS "traceQuality",
                   qty_delta AS "qtyDelta", qty_on_hand_after AS "qtyOnHandAfter",
                   reversal_of_txn_id::text AS "reversalOfTxnId"
            FROM inv_stock_txn WHERE source_bill_id = ?::uuid ORDER BY occurred_at, id
            """, document.billId());
    }

    private void assertA86FormalFact(
        Map<String, Object> fact, DocumentFixture document, String txnType, String action,
        String expectedQuantity, String expectedAfter, String reversalOfTxnId
    ) {
        assertExactSource(fact, document, action, expectedQuantity);
        assertThat(UUID.fromString((String) fact.get("id"))).isNotNull();
        assertThat(fact)
            .containsEntry("accountSetId", accountSetId)
            .containsEntry("productId", productId)
            .containsEntry("warehouseId", targetWarehouseId)
            .containsEntry("txnType", txnType)
            .containsEntry("reversalOfTxnId", reversalOfTxnId);
        assertThat((BigDecimal) fact.get("qtyOnHandAfter")).isEqualByComparingTo(expectedAfter);
    }

    private void assertReversibleTrace(
        DocumentFixture document,
        String forwardTxnType,
        String reverseTxnType,
        String warehouseId,
        String forwardQty,
        String reverseQty
    ) {
        var forward = fact(document, forwardTxnType, warehouseId);
        assertExactSource(forward, document, "AUDIT", forwardQty);
        assertThat(forward.get("reversalOfTxnId")).isNull();

        var reverse = fact(document, reverseTxnType, warehouseId);
        assertExactSource(reverse, document, "REVERSE", reverseQty);
        assertThat(reverse.get("reversalOfTxnId")).isEqualTo(forward.get("id"));
    }

    private Map<String, Object> fact(DocumentFixture document, String txnType, String warehouseId) {
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   source_bill_type AS "sourceBillType",
                   source_bill_id::text AS "sourceBillId",
                   source_bill_line_id::text AS "sourceBillLineId",
                   source_bill_no AS "sourceBillNo",
                   to_char(source_bill_date, 'YYYY-MM-DD') AS "sourceBillDate",
                   posting_action AS "postingAction",
                   trace_quality AS "traceQuality",
                   qty_delta AS "qtyDelta",
                   qty_on_hand_after AS "qtyOnHandAfter",
                   reversal_of_txn_id::text AS "reversalOfTxnId"
            FROM inv_stock_txn
            WHERE source_bill_id = ?::uuid
              AND source_bill_line_id = ?::uuid
              AND txn_type = ?
              AND warehouse_id = ?::uuid
            """, document.billId(), document.lineId(), txnType, warehouseId);
        assertThat(rows).as("%s 应仅生成一条事实", txnType).hasSize(1);
        return rows.getFirst();
    }

    private void assertExactSource(
        Map<String, Object> fact,
        DocumentFixture document,
        String action,
        String expectedQuantity
    ) {
        assertThat(fact)
            .containsEntry("sourceBillType", document.sourceBillType())
            .containsEntry("sourceBillId", document.billId())
            .containsEntry("sourceBillLineId", document.lineId())
            .containsEntry("sourceBillNo", document.billNo())
            .containsEntry("sourceBillDate", BUSINESS_DATE.toString())
            .containsEntry("postingAction", action)
            .containsEntry("traceQuality", "EXACT");
        assertThat((BigDecimal) fact.get("qtyDelta")).isEqualByComparingTo(expectedQuantity);
        assertThat(fact.get("qtyOnHandAfter")).isNotNull();
    }

    private void assertBalanceAndLedger(String warehouseId, String expectedQuantity) {
        var row = jdbcTemplate.queryForMap("""
            SELECT balance.qty_on_hand AS balance,
                   COALESCE(SUM(txn.qty_delta), 0) AS ledger,
                   (
                       SELECT latest.qty_on_hand_after
                       FROM inv_stock_txn latest
                       WHERE latest.account_set_id = balance.account_set_id
                         AND latest.product_id = balance.product_id
                         AND latest.warehouse_id = balance.warehouse_id
                       ORDER BY latest.occurred_at DESC, latest.id DESC
                       LIMIT 1
                   ) AS "latestAfter"
            FROM inv_stock_balance balance
            LEFT JOIN inv_stock_txn txn
              ON txn.account_set_id = balance.account_set_id
             AND txn.product_id = balance.product_id
             AND txn.warehouse_id = balance.warehouse_id
            WHERE balance.account_set_id = ?::uuid
              AND balance.product_id = ?::uuid
              AND balance.warehouse_id = ?::uuid
            GROUP BY balance.account_set_id, balance.product_id, balance.warehouse_id, balance.qty_on_hand
            """, accountSetId, productId, warehouseId);
        assertThat((BigDecimal) row.get("balance")).isEqualByComparingTo(expectedQuantity);
        assertThat((BigDecimal) row.get("ledger")).isEqualByComparingTo(expectedQuantity);
        assertThat((BigDecimal) row.get("latestAfter")).isEqualByComparingTo(expectedQuantity);
    }

    private void assertStockCountLossOutputs(String billNo, String status) {
        var before = stockCountLossOutputSnapshot(billNo);
        assertThat(documentOutputController.exportCsv("stock-count-loss", billNo).getBody())
            .contains("单据类型,\"盘亏单\"")
            .contains("单据编号,\"" + billNo + "\"")
            .contains("状态,\"" + status + "\"");
        assertThat(documentOutputController.printHtml("stock-count-loss", billNo).getBody())
            .contains("<title>盘亏单</title>")
            .contains(billNo)
            .contains(status);
        assertThat(documentOutputController.printPdf("stock-count-loss", billNo).getBody())
            .isNotNull()
            .startsWith((byte) '%', (byte) 'P', (byte) 'D', (byte) 'F');
        assertThat(stockCountLossOutputSnapshot(billNo)).isEqualTo(before);
    }

    private Map<String, Object> stockCountLossOutputSnapshot(String billNo) {
        return jdbcTemplate.queryForMap("""
            SELECT loss.id::text AS "billId",
                   loss.status,
                   line.id::text AS "lineId",
                   line.qty,
                   line.amount,
                   balance.qty_on_hand AS "qtyOnHand",
                   balance.qty_reserved AS "qtyReserved",
                   balance.qty_available AS "qtyAvailable",
                   balance.version AS "balanceVersion",
                   (
                       SELECT count(*)::int
                       FROM inv_stock_txn txn
                       WHERE txn.source_bill_id = loss.id
                   ) AS "transactionCount",
                   (
                       SELECT COALESCE(sum(txn.qty_delta), 0)
                       FROM inv_stock_txn txn
                       WHERE txn.source_bill_id = loss.id
                   ) AS "transactionQuantity"
            FROM stock_count_loss loss
            JOIN stock_count_loss_line line ON line.bill_id = loss.id
            JOIN inv_stock_balance balance
              ON balance.account_set_id = ?::uuid
             AND balance.product_id = line.product_id
             AND balance.warehouse_id = line.warehouse_id
            WHERE loss.bill_no = ?
            """, accountSetId, billNo);
    }

    private void cleanFixture() {
        if (productId == null) {
            return;
        }
        jdbcTemplate.update("DELETE FROM inv_stock_txn WHERE product_id = ?::uuid", productId);
        jdbcTemplate.update("DELETE FROM inv_stock_opening WHERE product_id = ?::uuid", productId);
        jdbcTemplate.update("DELETE FROM inv_stock_balance WHERE product_id = ?::uuid", productId);
        jdbcTemplate.update("""
            DELETE FROM sys_operation_log
            WHERE target_id IN (
                SELECT bill_id FROM other_stock_in_line WHERE product_id = ?::uuid
                UNION
                SELECT bill_id FROM delivery_notice_line WHERE product_id = ?::uuid
            )
            """, productId, productId);
        jdbcTemplate.update("""
            DELETE FROM other_stock_in
            WHERE id IN (SELECT bill_id FROM other_stock_in_line WHERE product_id = ?::uuid)
            """, productId);
        jdbcTemplate.update("""
            DELETE FROM delivery_notice
            WHERE id IN (SELECT bill_id FROM delivery_notice_line WHERE product_id = ?::uuid)
            """, productId);
        if (runPrefix != null) {
            jdbcTemplate.update("DELETE FROM sys_operation_log WHERE target_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM other_stock_in WHERE bill_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM other_stock_out WHERE bill_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM stock_count_gain WHERE bill_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM stock_count_loss WHERE bill_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM stock_transfer WHERE bill_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM stock_count WHERE bill_no LIKE ?", runPrefix + "%");
            jdbcTemplate.update("DELETE FROM delivery_notice WHERE bill_no LIKE ?", runPrefix + "%");
        }
        if (isolatedAccountSetId != null) {
            jdbcTemplate.update("DELETE FROM sys_account_set WHERE id = ?::uuid", isolatedAccountSetId);
            isolatedAccountSetId = null;
        }
        jdbcTemplate.update("DELETE FROM md_product WHERE id = ?::uuid", productId);
        if (nonInventoryProductId != null) {
            jdbcTemplate.update("DELETE FROM inv_stock_txn WHERE product_id = ?::uuid", nonInventoryProductId);
            jdbcTemplate.update("DELETE FROM inv_stock_opening WHERE product_id = ?::uuid", nonInventoryProductId);
            jdbcTemplate.update("DELETE FROM inv_stock_balance WHERE product_id = ?::uuid", nonInventoryProductId);
            jdbcTemplate.update("DELETE FROM md_product WHERE id = ?::uuid", nonInventoryProductId);
        }
        if (customerId != null) {
            jdbcTemplate.update("DELETE FROM md_customer WHERE id = ?::uuid", customerId);
        }
        if (sourceWarehouseId != null) {
            jdbcTemplate.update("DELETE FROM md_warehouse WHERE id = ?::uuid", sourceWarehouseId);
        }
        if (targetWarehouseId != null) {
            jdbcTemplate.update("DELETE FROM md_warehouse WHERE id = ?::uuid", targetWarehouseId);
        }
        jdbcTemplate.update("DELETE FROM sys_operation_log WHERE account_set_id = ?::uuid", accountSetId);
        jdbcTemplate.update("DELETE FROM document_number_sequence WHERE account_set_id = ?::uuid", accountSetId);
        jdbcTemplate.update("DELETE FROM public.sys_account_set WHERE id = ?::uuid", accountSetId);
    }

    private enum CapabilityDocument {
        IN("other_stock_in"), OUT("other_stock_out"), TRANSFER("stock_transfer"),
        COUNT("stock_count"), GAIN("stock_count_gain"), LOSS("stock_count_loss");

        private final String table;

        CapabilityDocument(String table) {
            this.table = table;
        }
    }

    private record DocumentFixture(String billId, String lineId, String billNo, String sourceBillType) {
    }
}
