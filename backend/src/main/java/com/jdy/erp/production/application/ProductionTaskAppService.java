package com.jdy.erp.production.application;
import com.jdy.erp.masterdata.application.FitmentReads;
import com.jdy.erp.production.application.BomQuantityPolicy.Fraction;

import java.math.BigDecimal;
import static com.jdy.erp.production.application.BomQueryService.executionQuantity;
import static com.jdy.erp.production.application.BomQueryService.usage;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.jdy.erp.purchase.application.PurchaseRequisitionAppService;
import com.jdy.erp.purchase.application.PurchaseRequisitionAppService.GeneratedLine;
import com.jdy.erp.shared.application.LookupService;
import com.jdy.erp.shared.application.ProductSnapshotService;
import com.jdy.erp.shared.application.ProductSnapshotService.Capability;
import com.jdy.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.jdy.erp.shared.application.NumberingService;
import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.shared.application.ValidationService;
import com.jdy.erp.shared.domain.BillStatus;
import com.jdy.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.jdy.erp.system.tenant.TenantContext;
import com.jdy.erp.system.tenant.TenantJdbc;
import com.jdy.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductionTaskAppService {
    private final com.jdy.erp.system.security.CurrentPermissionService permissions;
    private final FitmentReads fitmentReads;
    private final TenantJdbc jdbcTemplate;
    private final LookupService lookupService;
    private final ProductSnapshotService productSnapshotService;
    private final ValidationService validationService;
    private final OperationLogService operationLogService;
    private final NumberingService numberingService;
    private final CurrentSessionService currentSessionService;
    private final PurchaseRequisitionAppService purchaseRequisitionAppService;

    public ProductionTaskAppService(TenantJdbc jdbcTemplate, LookupService lookupService, ValidationService validationService, OperationLogService operationLogService, NumberingService numberingService, CurrentSessionService currentSessionService, PurchaseRequisitionAppService purchaseRequisitionAppService, ProductSnapshotService productSnapshotService, FitmentReads fitmentReads,
        com.jdy.erp.system.security.CurrentPermissionService permissions) {
        this.permissions=permissions;
        this.fitmentReads = fitmentReads;
        this.jdbcTemplate = jdbcTemplate;
        this.lookupService = lookupService;
        this.productSnapshotService = productSnapshotService;
        this.validationService = validationService;
        this.operationLogService = operationLogService;
        this.numberingService = numberingService;
        this.currentSessionService = currentSessionService;
        this.purchaseRequisitionAppService = purchaseRequisitionAppService;
    }

    @TenantTransactional
    public Map<String, Object> saveBom(BomRequest request) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        if (request.lines() == null || request.lines().isEmpty())
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BOM 至少需要一条子件明细");
        var productCode = validationService.required(request.productCode(), "母件编码");
        if (request.id() == null && validationService.optionalText(request.code()) != null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BOM 编码由系统在首次保存时自动生成");
        }
        var bomQty = positive(request.qty(), "母件数量");
        var userId = currentSessionService.currentUserId();
        BomIntegrity.serialize(jdbcTemplate);
        BomIntegrity.lockParent(jdbcTemplate, productCode);
        var draft = request.id() == null ? null : lockedBom(request.id(), request.expectedRevision(), "DRAFT");
        if (draft == null && request.expectedRevision() != null) throw conflictBom();
        checkScale(bomQty, "母件数量", 14);
        var product = lookupAuditedMaterial(productCode, "母件", true);
        var productId = String.valueOf(product.get("id"));
        var versionNo = jdbcTemplate.queryForObject(
            "SELECT COALESCE(MAX(version_no), 0) + 1 FROM prod_bom WHERE product_id = ?::uuid",
            Integer.class,
            productId
        );
        var bomCode = draft == null ? numberingService.nextBillNo("bom") : (String) draft.get("code");
        var bomId = draft == null
            ? String.valueOf(jdbcTemplate.queryForMap("""
                INSERT INTO prod_bom (code, product_id, qty, enabled, audit_status, version_no, is_current, bom_category, remark, updated_at, updated_by, updated_by_name)
                VALUES (?, ?::uuid, ?, TRUE, 'DRAFT', ?, FALSE, ?, ?, now(), ?::uuid, ?)
                RETURNING id::text AS id
                """,
                bomCode,
                productId,
                bomQty,
                versionNo == null ? 1 : versionNo,
                validationService.optionalText(request.bomCategory()),
                validationService.optionalText(request.remark()),
                userId, currentSessionService.currentDisplayName()
            ).get("id"))
            : request.id();
        if (draft != null) {
            ensureBomNotReferenced(bomId, "修改");
            if (!productId.equals(draft.get("productId")) || (request.code() != null && !bomCode.equals(request.code()))) throw conflictBom();
            jdbcTemplate.update("""
                UPDATE prod_bom
                SET qty = ?,
                    enabled = TRUE,
                    is_current = FALSE,
                    bom_category = ?,
                    remark = ?,
                    updated_by = ?::uuid, updated_by_name = ?,
                    updated_at = now()
                WHERE id = ?::uuid
                """,
                bomQty,
                validationService.optionalText(request.bomCategory()),
                validationService.optionalText(request.remark()),
                userId, currentSessionService.currentDisplayName(),
                bomId
            );
        }
        var prior = new LinkedHashMap<ChildKey, Set<String>>();
        if (draft != null) {
            jdbcTemplate.query("""
                SELECT material_id, child_bom_code_snapshot, child_bom_id FROM prod_bom_line
                WHERE bom_id=?::uuid AND child_bom_id IS NOT NULL
                """, rs -> {
                    var key = new ChildKey(rs.getString(1), rs.getString(2));
                    prior.computeIfAbsent(key, ignored -> new HashSet<>()).add(rs.getString(3));
                }, bomId);
            jdbcTemplate.update("DELETE FROM prod_bom_line WHERE bom_id = ?::uuid", bomId);
        }
        var lineNo = 1;
        for (var line : request.lines()) {
            if (line == null || nullableText(line.materialCode()) == null)
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "第 " + lineNo + " 行缺少子件编码");
            var material = lookupAuditedMaterial(line.materialCode(), "子件物料", false);
            var materialId = String.valueOf(material.get("id"));
            if (productId.equals(materialId)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, directBomSelfReferenceMessage(lineNo));
            }
            var productQty = positive(line.productQty() == null ? bomQty : line.productQty(), "产品产量");
            var materialQty = line.materialQty() == null
                ? positive(line.qty(), "材料用量")
                : positive(line.materialQty(), "材料用量");
            checkScale(productQty, "产品产量", 14);
            checkScale(materialQty, "材料用量", 14);
            checkScale(line.fixedLossQty(), "固定损耗", 14);
            checkScale(line.lossRate(), "损耗率", 5);
            var ratio = line.ratio(materialQty, productQty);
            var unitQty = positive(ratio.display(), "四位小数单位用量");
            checkScale(unitQty, "单位用量", 14);
            var issueWarehouseCode = validationService.optionalText(line.issueWarehouseCode());
            var issueWarehouseId = issueWarehouseCode == null
                ? nullableText(material.get("defaultWarehouseId"))
                : lookupService.lookupEnabledId("md_warehouse", issueWarehouseCode, "发料仓库");
            var resolvedIssueWarehouseCode = issueWarehouseCode == null
                ? nullableText(material.get("defaultWarehouseCode"))
                : issueWarehouseCode;
            var childBom = lookupOptionalCurrentBom(line.childBomCode());
            var previous = prior.get(new ChildKey(materialId, validationService.optionalText(line.childBomCode())));
            if (previous != null && line.childBomId() == null && line.childBomVersionNo() == null
                && (previous.size() != 1 || !previous.contains(childBom.get("id")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "第 " + lineNo + " 行原子件 BOM 绑定已变化，请明确选择新子件版本");
            }
            if ((line.childBomId() != null && !line.childBomId().equals(childBom.get("id")))
                || (line.childBomVersionNo() != null && !line.childBomVersionNo().equals(childBom.get("versionNo")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "第 " + lineNo + " 行子件 BOM 已换版，请重新选择");
            }
            if (childBom.get("id") != null && !materialId.equals(String.valueOf(childBom.get("productId")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "第 " + lineNo + " 行子件 BOM 的母件与子件物料不一致");
            }
            jdbcTemplate.update("""
                INSERT INTO prod_bom_line (
                    bom_id, line_no, material_id, qty, product_qty, material_qty, unit_qty,
                    issue_method, issue_warehouse_id, issue_warehouse_code, fixed_loss_qty,
                    loss_rate, child_bom_id, child_bom_code_snapshot, child_bom_version_no,
                    line_remark, qty_numerator, qty_denominator
                )
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?)
                """,
                bomId,
                lineNo,
                materialId,
                unitQty,
                productQty,
                materialQty,
                unitQty,
                normalizedIssueMethod(line.issueMethod()),
                issueWarehouseId,
                resolvedIssueWarehouseCode,
                nonNegative(line.fixedLossQty(), "固定损耗"),
                nonNegative(line.lossRate(), "损耗率"),
                childBom.get("id"),
                childBom.get("code"),
                childBom.get("versionNo"),
                validationService.optionalText(line.lineRemark()),
                new BigDecimal(ratio.numerator()), new BigDecimal(ratio.denominator())
            );
            lineNo += 1;
        }
        BomIntegrity.validate(jdbcTemplate, bomId);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "SAVE_BOM", "prod_bom",
            UUID.fromString(bomId), bomCode, Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.AUDIT_STATUS, "DRAFT")
        ));
        return bomDetailById(bomId);
    }

    private void checkScale(BigDecimal value, String label, int integers) {
        if (value != null && (value.stripTrailingZeros().scale() > 4 || value.precision() - value.scale() > integers))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "超出范围或超过四位小数");
    }

    public Map<String,Object> taskBom(String code) {
        TenantContext.requireTenant();
        return jdbcTemplate.queryForList("""
            SELECT b.id::text AS "bomId",b.code,b.version_no AS "versionNo",%s AS revision
            FROM prod_bom b JOIN md_product p ON p.id=b.product_id
            WHERE b.code=? AND b.enabled AND b.is_current AND b.audit_status='AUDITED'
              AND p.enabled AND p.is_produce AND p.audit_status='AUDITED'
            """.formatted(BomIntegrity.REVISION),validationService.required(code,"BOM 编码"))
            .stream().findFirst().orElse(Map.of());
    }

    public Map<String,Object> currentBom(String productCode) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        return jdbcTemplate.queryForList("""
            select b.id::text as "bomId", b.code, b.version_no as "versionNo", %s as revision
            from prod_bom b join md_product p on p.id=b.product_id
            where p.code=? and p.enabled and p.is_produce and p.audit_status='AUDITED'
              and b.enabled and b.is_current and b.audit_status='AUDITED'
            """.formatted(BomIntegrity.REVISION), validationService.required(productCode, "母件编码")).stream().findFirst().orElse(Map.of());
    }

    @TenantTransactional
    public Map<String, Object> bomDetail(String id) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        readBom(id, false);
        return bomDetailById(id);
    }

    @TenantTransactional
    public Map<String, Object> bomAuditPreview(String id) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        return bomAuditPreviewForBom(readBom(id, false), id);
    }

    private Map<String, Object> bomAuditPreviewForBom(Map<String, Object> bom, String bomId) {
        ensureBomHasNoDirectSelfReference(bomId);
        var latestAuditedRows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   code,
                   version_no AS "versionNo"
            FROM prod_bom
            WHERE product_id = ?::uuid
              AND id <> ?::uuid
              AND audit_status = 'AUDITED'
            ORDER BY version_no DESC, updated_at DESC, created_at DESC
            LIMIT 1
            """, bom.get("productId"), bomId);
        if (latestAuditedRows.isEmpty()) {
            return Map.of("requiresConfirmation", false);
        }
        var latestBom = latestAuditedRows.get(0);
        var draftLineSignatures = bomLineSignatures(bomId);
        var latestLineSignatures = bomLineSignatures(String.valueOf(latestBom.get("id")));
        if (!draftLineSignatures.isEmpty() && draftLineSignatures.equals(latestLineSignatures)) {
            var result = new LinkedHashMap<String, Object>();
            result.put("blocked", true);
            result.put("reason", "SAME_AS_LATEST_BOM");
            result.put("latestBomCode", latestBom.get("code"));
            result.put("latestVersionNo", latestBom.get("versionNo"));
            result.put("message", "当前草稿的子件物料与当前版本 BOM 完全一致，请核对后重新提交或关闭。");
            return result;
        }
        var draftMaterialCodes = bomMaterialCodes(bomId);
        var latestMaterialCodes = bomMaterialCodes(String.valueOf(latestBom.get("id")));
        if (draftMaterialCodes.isEmpty() || draftMaterialCodes.equals(latestMaterialCodes)) {
            return Map.of("requiresConfirmation", false);
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("requiresConfirmation", true);
        result.put("latestBomCode", latestBom.get("code"));
        result.put("latestVersionNo", latestBom.get("versionNo"));
        result.put("message", "该母件已有已审核 BOM，当前草稿的子件物料编码与当前版本不同。审核后会新增该母件的新版本，并禁用旧版本。");
        return result;
    }

    private void ensureBomHasNoDirectSelfReference(String bomId) {
        var selfReferencedLines = jdbcTemplate.queryForList("""
            SELECT line.line_no AS "lineNo"
            FROM prod_bom_line line
            JOIN prod_bom bom ON bom.id = line.bom_id
            WHERE line.bom_id = ?::uuid
              AND line.material_id = bom.product_id
            ORDER BY line.line_no
            LIMIT 1
            """, bomId);
        if (!selfReferencedLines.isEmpty()) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                directBomSelfReferenceMessage(selfReferencedLines.get(0).get("lineNo"))
            );
        }
    }

    private String directBomSelfReferenceMessage(Object lineNo) {
        return "第 " + lineNo + " 行子件物料不能与母件相同";
    }

    @TenantTransactional
    public Map<String, Object> auditBom(String bomId, BomAuditRequest request) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        var bom = lockedBom(bomId, request == null ? null : request.expectedRevision(), "DRAFT");
        var code = String.valueOf(bom.get("code"));
        BomIntegrity.checkCurrentCode(jdbcTemplate, bom);
        BomIntegrity.validate(jdbcTemplate, bomId);
        var productId = String.valueOf(bom.get("productId"));
        var userId = currentSessionService.currentUserId();
        productSnapshotService.resolveForReference(productId, null, "BOM母件", Capability.PRODUCE);
        var materials = jdbcTemplate.queryForList(
            "SELECT DISTINCT material_id::text AS id FROM prod_bom_line WHERE bom_id = ?::uuid ORDER BY id", bomId);
        for (var material : materials) {
            productSnapshotService.resolveForReference(String.valueOf(material.get("id")), null, "BOM子件", Capability.INVENTORY);
        }
        var lineCount = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM prod_bom_line WHERE bom_id = ?::uuid", Integer.class, bomId);
        if (lineCount == null || lineCount == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BOM 至少需要一条子件明细");
        }
        var missing = jdbcTemplate.queryForList("""
            SELECT l.line_no FROM prod_bom_line l
            LEFT JOIN md_warehouse w ON w.id=l.issue_warehouse_id AND w.enabled AND w.audit_status='AUDITED'
            WHERE l.bom_id=?::uuid AND w.id IS NULL ORDER BY l.line_no LIMIT 1
            """, Integer.class, bomId);
        if (!missing.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
            "第 " + missing.getFirst() + " 行发料仓库缺失、停用或未审核，请补齐后审核");
        enforceBomAuditPreview(bom, bomId, request);
        jdbcTemplate.update("""
            UPDATE prod_bom
            SET is_current = FALSE,
                enabled = FALSE,
                updated_by = ?::uuid, updated_by_name = ?,
                updated_at = now()
            WHERE product_id = ?::uuid
              AND id <> ?::uuid
              AND is_current = TRUE
            """, userId, currentSessionService.currentDisplayName(), productId, bomId);
        jdbcTemplate.update("""
            UPDATE prod_bom
            SET audit_status = 'AUDITED',
                enabled = TRUE,
                is_current = TRUE,
                updated_by = ?::uuid, updated_by_name = ?,
                updated_at = now()
            WHERE id = ?::uuid
            """, userId, currentSessionService.currentDisplayName(), bomId);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "AUDIT_BOM", "prod_bom",
            UUID.fromString(bomId), code,
            OperationLogCommand.state(OperationLogCommand.StateField.AUDIT_STATUS, "DRAFT"),
            OperationLogCommand.state(OperationLogCommand.StateField.AUDIT_STATUS, "AUDITED")
        ));
        return bomDetailById(bomId);
    }

    private void enforceBomAuditPreview(Map<String, Object> bom, String bomId, BomAuditRequest request) {
        var preview = bomAuditPreviewForBom(bom, bomId);
        var message = String.valueOf(preview.getOrDefault("message", ""));
        if (Boolean.TRUE.equals(preview.get("blocked"))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
        }
        if (!Boolean.TRUE.equals(preview.get("requiresConfirmation"))) {
            return;
        }
        if (request == null || !Boolean.TRUE.equals(request.confirmNewVersion())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, message);
        }
        var latestBomCode = String.valueOf(preview.getOrDefault("latestBomCode", ""));
        var latestVersionNo = String.valueOf(preview.getOrDefault("latestVersionNo", ""));
        var confirmedBomCode = validationService.optionalText(request.latestBomCode());
        var confirmedVersionNo = validationService.optionalText(request.latestVersionNo());
        if (!latestBomCode.equals(confirmedBomCode) || !latestVersionNo.equals(confirmedVersionNo)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前母件最新 BOM 已变化，请重新审核。");
        }
    }

    @TenantTransactional
    public Map<String, Object> reverseBom(String bomId, String expectedRevision) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        var bom = lockedBom(bomId, expectedRevision, "AUDITED");
        var code = String.valueOf(bom.get("code"));
        var userId = currentSessionService.currentUserId();
        ensureBomNotReferenced(bomId, "反审核");
        jdbcTemplate.update("""
            UPDATE prod_bom
            SET audit_status = 'DRAFT',
                is_current = FALSE,
                updated_by = ?::uuid, updated_by_name = ?,
                updated_at = now()
            WHERE id = ?::uuid
            """, userId, currentSessionService.currentDisplayName(), bomId);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "REVERSE_BOM", "prod_bom",
            UUID.fromString(bomId), code,
            OperationLogCommand.state(OperationLogCommand.StateField.AUDIT_STATUS, "AUDITED"),
            OperationLogCommand.state(OperationLogCommand.StateField.AUDIT_STATUS, "DRAFT")
        ));
        return bomDetailById(bomId);
    }

    @TenantTransactional
    public Map<String, Object> setBomEnabled(String bomId, String expectedRevision, boolean enabled) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        var bom = lockedBom(bomId, expectedRevision, "AUDITED");
        var code = String.valueOf(bom.get("code"));
        var wasEnabled = Boolean.parseBoolean(String.valueOf(bom.get("enabled")));
        var userId = currentSessionService.currentUserId();
        if (enabled) {
            BomIntegrity.checkCurrentCode(jdbcTemplate, bom);
            BomIntegrity.validate(jdbcTemplate, bomId);
            jdbcTemplate.update("""
                UPDATE prod_bom
                SET enabled = FALSE,
                    is_current = FALSE,
                    updated_by = ?::uuid, updated_by_name = ?,
                    updated_at = now()
                WHERE product_id = ?::uuid
                  AND id <> ?::uuid
                  AND is_current = TRUE
                """, userId, currentSessionService.currentDisplayName(), bom.get("productId"), bomId);
        }
        jdbcTemplate.update("""
            UPDATE prod_bom
            SET enabled = ?,
                is_current = ?,
                updated_by = ?::uuid, updated_by_name = ?,
                updated_at = now()
            WHERE id = ?::uuid
            """, enabled, enabled, userId, currentSessionService.currentDisplayName(), bomId);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", enabled ? "ENABLE_BOM" : "DISABLE_BOM", "prod_bom",
            UUID.fromString(bomId), code,
            OperationLogCommand.state(OperationLogCommand.StateField.ENABLED, wasEnabled),
            OperationLogCommand.state(OperationLogCommand.StateField.ENABLED, enabled)
        ));
        var detail = bomDetailById(bomId);
        if (!enabled && !references(bomId).isEmpty()) detail.put("warning", "该版本已被引用，已有单据保留，新增选用或上级展开可能受影响。");
        return detail;
    }

    @TenantTransactional
    public Map<String, Object> deleteBom(String bomId, String expectedRevision) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        var bom = lockedBom(bomId, expectedRevision, null);
        var code = String.valueOf(bom.get("code"));
        ensureBomNotReferenced(bomId, "删除");
        if (!"DRAFT".equals(String.valueOf(bom.get("auditStatus")))) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "只能删除未审核 BOM");
        }
        jdbcTemplate.update("DELETE FROM prod_bom WHERE id = ?::uuid", bomId);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "DELETE_BOM", "prod_bom",
            UUID.fromString(bomId), code,
            OperationLogCommand.state(
                OperationLogCommand.StateField.AUDIT_STATUS, String.valueOf(bom.get("auditStatus")),
                OperationLogCommand.StateField.ENABLED, Boolean.parseBoolean(String.valueOf(bom.get("enabled")))
            ),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, "DELETED")
        ));
        return Map.of("code", code, "deleted", true);
    }

    private Map<String, Object> bomDetailById(String bomId) {
        return bomDetailById(bomId, false);
    }

    Map<String,Object> comparisonDetail(String id) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        readBom(id, false);
        return bomDetailById(id, true);
    }

    private Map<String, Object> bomDetailById(String bomId, boolean internal) {
        var header = jdbcTemplate.queryForMap("""
            SELECT b.id::text AS id,
                   b.code,
                   b.product_id::text AS "productId",
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.spec, '') AS spec,
                   COALESCE(p.unit, '') AS unit,
                   COALESCE(p.default_warehouse_code, '') AS "warehouseCode",
                   %s AS revision,
                   b.qty,
                   COALESCE(b.bom_category, '') AS "bomCategory",
                   COALESCE(b.remark, '') AS remark,
                   b.version_no AS "versionNo",
                   b.is_current AS "isCurrent",
                   b.audit_status AS "auditStatus",
                   b.enabled
            FROM prod_bom b
            JOIN md_product p ON p.id = b.product_id
            WHERE b.id = ?::uuid
            """.formatted(BomIntegrity.REVISION), bomId);
        var lines = jdbcTemplate.queryForList("""
            SELECT l.id::text AS id,
                   l.line_no AS "lineNo",
                   material.id::text AS "productId",
                   material.code AS "materialCode",
                   material.name AS "materialName",
                   COALESCE(material.spec, '') AS spec,
                   COALESCE(material.unit, '') AS unit,
                   l.product_qty AS "productQty",
                   l.qty_numerator AS "qtyNumerator", l.qty_denominator AS "qtyDenominator",
                   (l.material_qty IS NULL) AS "missingBasis",
                   (l.material_qty IS NULL AND l.qty_numerator IS NULL) AS approximate,
                   COALESCE(l.material_qty, l.qty) AS "materialQty",
                   COALESCE(l.unit_qty, l.qty) AS "unitQty",
                   l.issue_method AS "issueMethod",
                   COALESCE(l.issue_warehouse_code, material.default_warehouse_code, '') AS "issueWarehouseCode",
                   COALESCE(warehouse.name, '') AS "issueWarehouseName",
                   l.fixed_loss_qty AS "fixedLossQty",
                   l.loss_rate AS "lossRate",
                   COALESCE(l.child_bom_code_snapshot, '') AS "childBomCode",
                   l.child_bom_id::text AS "childBomId",
                   l.child_bom_version_no AS "childBomVersionNo",
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM prod_bom_line l
            JOIN md_product material ON material.id = l.material_id
            LEFT JOIN md_warehouse warehouse ON warehouse.id = l.issue_warehouse_id
            WHERE l.bom_id = ?::uuid
            ORDER BY l.line_no
            """, bomId);
        var result = new LinkedHashMap<String, Object>(header);
        var products = new java.util.ArrayList<>(lines);
        products.add(result);
        fitmentReads.enrich(products);
        result.put("qtyText", ((BigDecimal) header.get("qty")).toPlainString());
        for (var line : lines) {
            if (!internal) {
                line.remove("missingBasis");
                for (var key : List.of("qtyNumerator","qtyDenominator"))
                    if (line.get(key) instanceof BigDecimal n) line.put(key,n.toPlainString());
            }
            for (var key : List.of("productQty", "materialQty", "unitQty", "fixedLossQty", "lossRate")) {
                if (line.get(key) instanceof BigDecimal decimal) line.put(key + "Text", decimal.toPlainString());
            }
        }
        result.put("lines", lines);
        return result;
    }

    private ResponseStatusException conflictBom() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "BOM 版本或状态已变化，请刷新后重试");
    }

    private Map<String,Object> lockedBom(String id, String revision, String state) {
        BomIntegrity.serialize(jdbcTemplate);
        jdbcTemplate.queryForList("""
            select p.id from md_product p join prod_bom b on b.product_id=p.id where b.id::text=? for update of p
            """, id);
        var bom = readBom(id, true);
        if (!bom.get("revision").equals(revision) || (state != null && !state.equals(bom.get("auditStatus"))))
            throw conflictBom();
        return bom;
    }

    private Map<String,Object> readBom(String id, boolean write) {
        var rows = jdbcTemplate.queryForList("""
            select b.id::text as id, b.product_id::text as "productId", b.code,
                   b.audit_status as "auditStatus", b.enabled, b.is_current as "isCurrent", %s as revision
            from prod_bom b where b.id::text=? %s
            """.formatted(BomIntegrity.REVISION, write ? "FOR UPDATE" : "FOR SHARE"), id);
        if (rows.isEmpty()) {
            if (write) throw conflictBom();
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "BOM 不存在");
        }
        return rows.getFirst();
    }

    private List<String> bomMaterialCodes(String bomId) {
        return jdbcTemplate.queryForList("""
            SELECT material.code
            FROM prod_bom_line line
            JOIN md_product material ON material.id = line.material_id
            WHERE line.bom_id = ?::uuid
            ORDER BY line.line_no
            """, String.class, bomId);
    }

    private List<String> bomLineSignatures(String bomId) {
        return jdbcTemplate.queryForList("""
            SELECT material.code AS "materialCode",
                   line.product_qty, line.material_qty, line.qty_numerator, line.qty_denominator,
                   COALESCE(line.unit_qty,line.qty) AS "unitQty",
                   line.issue_method AS "issueMethod",
                   COALESCE(line.issue_warehouse_code, '') AS "issueWarehouseCode",
                   line.fixed_loss_qty AS "fixedLossQty",
                   line.loss_rate AS "lossRate",
                   line.child_bom_id::text AS "childBomId",
                   line.child_bom_version_no AS "childBomVersionNo",
                   COALESCE(line.child_bom_code_snapshot, '') AS "childBomCode",
                   COALESCE(line.line_remark, '') AS "lineRemark"
            FROM prod_bom_line line
            JOIN md_product material ON material.id = line.material_id
            WHERE line.bom_id = ?::uuid
            ORDER BY line.line_no
            """, bomId).stream()
            .map(this::bomLineSignature)
            .toList();
    }

    private String bomLineSignature(Map<String, Object> line) {
        return String.join("|",
            signatureText(line.get("materialCode")),
            usage(line).ratio().toString(),
            signatureText(line.get("issueMethod")),
            signatureText(line.get("issueWarehouseCode")),
            normalizedDecimal(line.get("fixedLossQty")),
            normalizedDecimal(line.get("lossRate")),
            signatureText(line.get("childBomCode")),
            signatureText(line.get("childBomId")),
            signatureText(line.get("childBomVersionNo")),
            signatureText(line.get("lineRemark"))
        );
    }

    private String normalizedDecimal(Object value) {
        if (value == null) {
            return "";
        }
        if (value instanceof BigDecimal decimal) {
            return decimal.stripTrailingZeros().toPlainString();
        }
        return signatureText(value);
    }

    private String signatureText(Object value) {
        var text = nullableText(value);
        return text == null ? "" : text;
    }

    private Map<String, Object> lookupAuditedMaterial(String code, String label, boolean requireProduce) {
        productSnapshotService.resolveForReference(null, validationService.required(code, label), label,
            requireProduce ? Capability.PRODUCE : Capability.INVENTORY);
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   code,
                   name,
                   COALESCE(spec, '') AS spec,
                   COALESCE(unit, '') AS unit,
                   default_warehouse_id::text AS "defaultWarehouseId",
                   COALESCE(default_warehouse_code, '') AS "defaultWarehouseCode"
            FROM md_product
            WHERE code = ?
              AND enabled = TRUE
              AND audit_status = 'AUDITED'
              AND (? = FALSE OR is_produce = TRUE)
            FOR KEY SHARE
            """, validationService.required(code, label), requireProduce);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + (requireProduce ? "不存在、未启用、未审核或不可自制" : "不存在、未启用或未审核"));
        }
        return rows.get(0);
    }

    private record ChildKey(String productId, String code) {}

    private Map<String, Object> lookupOptionalCurrentBom(String code) {
        var normalized = validationService.optionalText(code);
        var result = new LinkedHashMap<String, Object>();
        result.put("id", null);
        result.put("code", null);
        result.put("versionNo", null);
        result.put("productId", null);
        if (normalized == null) {
            return result;
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id,
                   code,
                   version_no AS "versionNo",
                   product_id::text AS "productId"
            FROM prod_bom
            WHERE code = ?
              AND audit_status = 'AUDITED'
              AND enabled = TRUE
              AND is_current = TRUE
            FOR SHARE
            """, normalized);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "子件 BOM 不存在或不是当前可用版本");
        }
        return rows.get(0);
    }

    private void ensureBomNotReferenced(String bomId, String action) {
        var refs = references(bomId);
        if (refs.isEmpty()) return;
        throw new ResponseStatusException(HttpStatus.CONFLICT,
            "BOM 已被引用，请升版修改，不能" + action + "。关联记录：" + String.join("、", refs)
            + "。作废单仍保留追溯，请停用 / 复制升版。");
    }

    // VOID references retain provenance and foreign keys. Do not drop them from the guard.
    private List<String> references(String bomId) {
        return jdbcTemplate.queryForList("""
            SELECT '生产计划 ' || bill_no AS ref FROM production_plan WHERE bom_id = ?::uuid
            UNION
            SELECT '生产计划 ' || h.bill_no FROM production_plan_line l JOIN production_plan h ON h.id=l.plan_id
             WHERE l.bom_id = ?::uuid
            UNION
            SELECT '生产任务 ' || bill_no FROM production_task WHERE bom_id = ?::uuid
            UNION
            SELECT '上级 BOM ' || h.code || ' V' || h.version_no FROM prod_bom_line l JOIN prod_bom h ON h.id=l.bom_id
             WHERE l.child_bom_id = ?::uuid
            UNION
            SELECT '委外加工单 ' || h.bill_no || CASE WHEN h.status='VOID' THEN '（已作废）' ELSE '' END
              FROM outsourcing_work_order_line l JOIN outsourcing_work_order h ON h.id=l.work_order_id
             WHERE l.bom_id = ?::uuid
            ORDER BY ref
            """, String.class, bomId, bomId, bomId, bomId, bomId);
    }

    private String nullableText(Object value) {
        if (value == null) {
            return null;
        }
        var text = String.valueOf(value).trim();
        return text.isEmpty() ? null : text;
    }

    private String normalizedIssueMethod(String value) {
        var method = validationService.optionalText(value);
        return method == null ? "按单领料" : method;
    }

    @TenantTransactional
    public Map<String, Object> createPlan(PlanRequest request) {
        BomIntegrity.beginReference(jdbcTemplate);
        return savePlanDocument(request);
    }

    public Map<String, Object> planDetail(String planNo) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        var normalizedPlanNo = validationService.required(planNo, "生产计划单号");
        var headers = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT id::text AS id, version, bill_no AS "billNo",
                   {display:h.operator_name_snapshot} AS "ownerName",
                   {display:h.auditor_name_snapshot} AS "auditorName",
                   {display:h.department_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=h.department_code) AS "currentDepartmentName",
                   source_type AS "sourceType", plan_reason AS "planReason",
                   (source_type='SALES' AND NOT EXISTS (SELECT FROM production_plan_line x
                      WHERE x.plan_id=h.id AND x.source_sales_order_line_id IS NOT NULL)) AS "legacySales",
                   status,
                   to_char(created_at, 'YYYY-MM-DD') AS "createdDate",
                   to_char(updated_at, 'YYYY-MM-DD HH24:MI:SS') AS "updatedAt"
            FROM production_plan h
            WHERE bill_no = ?
            """), normalizedPlanNo);
        if (headers.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "生产计划不存在");
        }
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT line.id::text AS id,
                   line.line_no AS "lineNo", line.priority, line.source_sales_order_id AS "sourceSalesOrderId",
                   line.source_sales_order_no AS "sourceSalesOrderNo", line.source_sales_order_line_id AS "sourceSalesOrderLineId",
                   sale.line_no AS "sourceLine", (sale.qty-COALESCE((
                       SELECT sum(x.planned_qty) FROM production_plan_line x JOIN production_plan h ON h.id=x.plan_id
                       WHERE x.source_sales_order_line_id=sale.id AND h.id<>plan.id AND h.status<>'VOID'
                   ),0))::text AS "allocatableQty",
                   line.plan_delivery_date AS "needDate", line.plan_delivery_date AS "dueDate",
                   line.product_id::text AS "productId",
                   {display:line.product_code_snapshot} AS "productCode",
                   {current:product.name:currentProductName},
                   {display:line.product_name_snapshot} AS "productName",
                   {display:line.product_spec_snapshot} AS spec,
                   {display:line.product_unit_snapshot} AS unit,
                   line.bom_id::text AS "bomId", %s AS "bomRevision",
                   b.code AS "currentBomCode",
                   {display:line.bom_code_snapshot} AS "bomCode",
                   line.bom_version_no AS "bomVersionNo",
                   {current:warehouse.name:currentWarehouseName},
                   {display:line.warehouse_name_snapshot} AS "warehouseName",
                   COALESCE(line.warehouse_code_snapshot,'') AS "warehouseCode",
                   COALESCE(line.department_code, '') AS "departmentCode",
                   line.planned_qty::text AS qty,
                   to_char(line.plan_delivery_date, 'YYYY-MM-DD') AS "planDeliveryDate",
                   COALESCE(line.in_progress_qty, 0)::text AS "inProgressQty",
                   line.expand_multilevel_tasks AS "expandMultilevelTasks",
                   line.generate_purchase_requisition AS "generatePurchaseRequisition",
                   COALESCE(line.line_remark, '') AS "lineRemark",
                   COALESCE(task_qty.assigned_qty, 0)::text AS "assignedQty",
                   GREATEST(line.planned_qty - COALESCE(task_qty.assigned_qty, 0), 0)::text AS "remainingQty"
            FROM production_plan plan
            JOIN production_plan_line line ON line.plan_id = plan.id
            LEFT JOIN sales_order_line sale ON sale.id=line.source_sales_order_line_id
            JOIN md_product product ON product.id = line.product_id
            JOIN prod_bom b ON b.id = line.bom_id
            JOIN md_warehouse warehouse ON warehouse.id = line.warehouse_id
            LEFT JOIN (
                SELECT plan_line_id, SUM(qty) AS assigned_qty
                FROM production_task
                WHERE plan_line_id IS NOT NULL
                  AND status <> 'VOID'
                  AND source_kind = 'PLAN_ROOT'
                GROUP BY plan_line_id
            ) task_qty ON task_qty.plan_line_id = line.id
            WHERE plan.bill_no = ?
            ORDER BY line.line_no
            """).formatted(BomIntegrity.REVISION), normalizedPlanNo);
        if (lines.stream().anyMatch(x->x.get("sourceSalesOrderLineId")!=null) && !permissions.hasPermission("sales.order.read")) {
            for (var row:lines) for (String field:List.of("sourceSalesOrderId","sourceSalesOrderLineId","sourceSalesOrderNo","sourceLine","allocatableQty"))
                row.remove(field);
        }
        var result = new LinkedHashMap<String, Object>(headers.get(0));
        result.put("lines", lines);
        if (!lines.isEmpty()) {
            var first = lines.get(0);
            result.put("productId", first.get("productId"));
            result.put("productCode", first.get("productCode"));
            result.put("productName", first.get("productName"));
            result.put("spec", first.get("spec"));
            result.put("unit", first.get("unit"));
            result.put("bomCode", first.get("bomCode"));
            result.put("bomVersionNo", first.get("bomVersionNo"));
            result.put("warehouseCode", first.get("warehouseCode"));
            result.put("departmentCode", first.get("departmentCode"));
            result.put("plannedQty", first.get("qty"));
            result.put("planDeliveryDate", first.get("planDeliveryDate"));
            result.put("inProgressQty", first.get("inProgressQty"));
        }
        return result;
    }

    @TenantTransactional
    public Map<String, Object> auditPlan(String planNo) {
        TenantContext.requireTenant();
        productSnapshotService.requireForBill(new BillLifecycleTarget("production_plan", "production_plan_line",
            "plan_id", "PRODUCTION", "production_plan"), validationService.required(planNo, "生产计划单号"), Capability.PRODUCE);
        return transitionPlan(planNo, BillStatus.DRAFT, BillStatus.AUDITED, "AUDIT_PLAN", "只有草稿生产计划可以审核");
    }

    @TenantTransactional
    public Map<String, Object> reversePlan(String planNo) {
        TenantContext.requireTenant();
        var normalizedPlanNo = validationService.required(planNo, "生产计划单号");
        var locked = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM production_plan
            WHERE bill_no = ?
              AND status = 'AUDITED' AND close_status='OPEN' AND frozen_status='NORMAL'
              AND NOT EXISTS (SELECT FROM production_plan_line l WHERE l.plan_id=production_plan.id
                AND (l.line_close_status<>'OPEN' OR l.line_frozen_status<>'NORMAL'))
            FOR UPDATE
            """, normalizedPlanNo);
        if (locked.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核且未下推的生产计划可以反审核");
        }
        guardPlanHasNoDownstream(normalizedPlanNo);
        ProductionLinks.check(jdbcTemplate,"production_plan",normalizedPlanNo);
        return transitionPlan(normalizedPlanNo, BillStatus.AUDITED, BillStatus.DRAFT, "REVERSE_PLAN", "只有已审核且未下推的生产计划可以反审核");
    }

    @TenantTransactional
    public Map<String, Object> pushDownPlan(String planNo) {
        // This transaction can create a purchase requisition after exploding the plan.
        com.jdy.erp.shared.application.PurchaseWriteCoordinator.enter(jdbcTemplate);
        BomIntegrity.beginReference(jdbcTemplate);
        var sources = resolveAvailablePlanSources(planNo);
        boolean retry=Boolean.TRUE.equals(sources.getFirst().get("retryPurchase"));
        var explosions = sources.stream().map(this::buildPlanExplosion).toList();
        var tasks = new ArrayList<Map<String, Object>>();
        var taskIdsByPath = new LinkedHashMap<String, String>();
        if (retry) {
            var existing=jdbcTemplate.queryForList("""
                SELECT id,plan_line_id,bom_path FROM production_task
                WHERE plan_id=?::uuid AND status<>'VOID' ORDER BY id FOR UPDATE
                """,sources.getFirst().get("planId"));
            for (var task:existing) {
                var key=taskPathKey(String.valueOf(task.get("plan_line_id")),String.valueOf(task.get("bom_path")));
                if (taskIdsByPath.put(key,String.valueOf(task.get("id")))!=null)
                    throw new ResponseStatusException(HttpStatus.CONFLICT,"生产任务路径重复，请核对原计划");
            }
        } else for (var explosion : explosions) {
            persistExplosionTasks(explosion.root(), null, null, tasks, taskIdsByPath);
        }
        var purchaseLines = new ArrayList<GeneratedLine>();
        for (var explosion : explosions) {
            for (var demand : explosion.purchaseDemands()) {
                var taskId=taskIdsByPath.get(taskPathKey(demand.planLineId(),demand.ownerTaskPath()));
                if (retry && taskId==null) throw new ResponseStatusException(HttpStatus.CONFLICT,"生产任务已变化，请核对原计划");
                purchaseLines.add(generatedPurchaseLine(demand,taskId));
            }
        }
        var purchaseRequisition = purchaseRequisitionAppService.createFromProductionPlan(
            String.valueOf(sources.get(0).get("planId")),
            String.valueOf(sources.get(0).get("planNo")),
            purchaseLines
        );
        var purchaseRequisitions = purchaseRequisition.isEmpty() ? List.<Map<String, Object>>of() : List.of(purchaseRequisition);
        return Map.of(
            "planNo", planNo,
            "productionTasks", tasks,
            "purchaseRequisitions", purchaseRequisitions
        );
    }

    @TenantTransactional
    public Map<String, Object> createTask(TaskRequest request) {
        BomIntegrity.beginReference(jdbcTemplate);
        var taskId = optionalUuid(request.draftId(), "生产任务草稿标识");
        var effectiveRequest = request;
        List<Map<String, Object>> existing = List.of();
        if (taskId != null) {
            jdbcTemplate.queryForList(
                "SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                "production-task-draft:" + TenantContext.requireTenant().accountSetId() + ":" + taskId
            );
            existing = existingEditableTask("t.id = ?::uuid", taskId);
            if (existing.isEmpty()) {
                var requestedBillNo = validationService.optionalText(request.billNo());
                if (requestedBillNo != null) {
                    var billRows = jdbcTemplate.queryForList("""
                        SELECT id::text AS id
                        FROM production_task
                        WHERE bill_no = ?
                        """, requestedBillNo);
                    if (!billRows.isEmpty()) {
                        throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务草稿标识与单号不一致");
                    }
                }
            }
        } else {
            var requestedBillNo = validationService.optionalText(request.billNo());
            if (requestedBillNo != null) {
                existing = existingEditableTask("t.bill_no = ?", requestedBillNo);
            }
        }
        if (!existing.isEmpty()) {
            var row = existing.get(0);
            if (!BillStatus.DRAFT.name().equals(String.valueOf(row.get("status")))
                || "BOM_CHILD".equals(String.valueOf(row.get("sourceKind")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "该生产任务已属于不可编辑任务");
            }
            var existingBillNo = String.valueOf(row.get("billNo"));
            var requestedBillNo = validationService.optionalText(request.billNo());
            if (requestedBillNo != null && !existingBillNo.equals(requestedBillNo)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务草稿标识与单号不一致");
            }
            var existingSourceKind = String.valueOf(row.get("sourceKind"));
            var requestedPlanNo = validationService.optionalText(request.planNo());
            var existingPlanNo = nullableText(row.get("planNo"));
            var effectivePlanLineNo = request.planLineNo();
            if ("PLAN_ROOT".equals(existingSourceKind)) {
                if (requestedPlanNo != null && !requestedPlanNo.equals(existingPlanNo)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "计划生产任务不能更换来源计划");
                }
                var existingPlanLineNo = row.get("planLineNo") instanceof Number value
                    ? value.intValue()
                    : null;
                if (effectivePlanLineNo != null && !effectivePlanLineNo.equals(existingPlanLineNo)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "计划生产任务不能更换来源计划分录");
                }
                requestedPlanNo = existingPlanNo;
                effectivePlanLineNo = existingPlanLineNo;
            } else if (requestedPlanNo != null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "手工生产任务不能改绑来源计划");
            }
            effectiveRequest = new TaskRequest(
                existingBillNo,
                requestedPlanNo,
                request.bomCode(),
                request.warehouseCode(),
                request.qty(),
                effectivePlanLineNo,
                taskId,
                request.productLineRemark()
            );
        }
        var source = resolveTaskSource(effectiveRequest);
        source.put("sourceKind", source.get("planId") == null ? "MANUAL" : "PLAN_ROOT");
        source.put("sourceLevel", 0);
        source.put("bomPath", source.get("planId") == null ? null : "ROOT");
        if (!existing.isEmpty()) {
            var previous = existing.get(0);
            if (((BigDecimal) previous.get("qty")).compareTo((BigDecimal) source.get("taskQty")) != 0) {
                var blockers = taskQuantityBlockers(previous);
                if (!blockers.isEmpty()) {
                    var billNos = blockers.stream().filter(b -> b.containsKey("billNo")).map(blocker -> String.valueOf(blocker.get("billNo")))
                        .distinct().collect(java.util.stream.Collectors.joining("、"));
                    var reasons = blockers.stream().map(blocker -> String.valueOf(blocker.get("reason")))
                        .distinct().collect(java.util.stream.Collectors.joining("；"));
                    throw new ResponseStatusException(HttpStatus.CONFLICT,
                        billNos.isBlank() ? reasons : "生产任务已关联单据，不能单独修改数量：" + billNos + "（" + reasons + "）");
                }
            }
            source.put("existingTaskId", previous.get("id"));
            source.put("preserveMaterialSnapshot",
                ((BigDecimal) previous.get("qty")).compareTo((BigDecimal) source.get("taskQty")) == 0
                    && java.util.Objects.equals(previous.get("bomId"), source.get("bomId")));
        }
        return createTaskFromSource(effectiveRequest.billNo(), source, taskId);
    }

    private List<Map<String, Object>> existingEditableTask(String predicate, Object value) {
        // The source probe is deliberately unlocked. All production plan
        // creation paths take plan -> task locks, including purchase generation.
        var hints = jdbcTemplate.queryForList("""
            SELECT t.id::text AS id, t.plan_id::text AS "planId"
            FROM production_task t WHERE %s
            """.formatted(predicate), value);
        if (hints.isEmpty()) {
            return List.of();
        }
        var hint = hints.get(0);
        if (hint.get("planId") != null) {
            jdbcTemplate.queryForList("SELECT id FROM production_plan WHERE id = ?::uuid FOR UPDATE", hint.get("planId"));
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT t.id::text AS id,
                   t.bill_no AS "billNo",
                   t.plan_id::text AS "planId",
                   t.plan_line_id::text AS "planLineId",
                   t.bom_id::text AS "bomId",
                   t.qty,
                   t.status,
                   t.source_kind AS "sourceKind",
                   plan.bill_no AS "planNo",
                   plan_line.line_no AS "planLineNo"
            FROM production_task t
            LEFT JOIN production_plan plan ON plan.id = t.plan_id
            LEFT JOIN production_plan_line plan_line ON plan_line.id = t.plan_line_id
            WHERE %s
            FOR UPDATE OF t
            """.formatted(predicate), value);
        if (!rows.isEmpty() && (!java.util.Objects.equals(hint.get("id"), rows.get(0).get("id"))
            || !java.util.Objects.equals(hint.get("planId"), rows.get(0).get("planId")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务来源已变化，请刷新后重试");
        }
        return rows;
    }

    private List<Map<String, Object>> taskQuantityBlockers(Map<String, Object> task) {
        var tree = jdbcTemplate.queryForList("""
            WITH RECURSIVE task_tree AS (
                SELECT id, bill_no, status FROM production_task WHERE id = ?::uuid
                UNION
                SELECT child.id, child.bill_no, child.status
                FROM production_task child
                JOIN task_tree parent ON child.parent_task_id = parent.id OR child.root_task_id = parent.id
                WHERE child.id <> parent.id
            )
            SELECT id::text AS id, bill_no AS "billNo", status
            FROM task_tree ORDER BY bill_no
            """, task.get("id"));
        var blockers = new ArrayList<Map<String, Object>>();
        for (var descendant : tree) {
            if (!"VOID".equals(descendant.get("status")) && !java.util.Objects.equals(descendant.get("id"), task.get("id"))) {
                blockers.add(Map.of("documentType", "PRODUCTION_TASK", "billNo", descendant.get("billNo"),
                    "status", descendant.get("status"), "reason", "已生成下级生产任务"));
            }
        }
        var requisitions = purchaseRequisitionAppService.productionTaskQuantityBlockers(
            nullableText(task.get("planId")), nullableText(task.get("planLineId")),
            tree.stream().map(row -> String.valueOf(row.get("id"))).toList());
        if (!requisitions.isEmpty()) {
            if (permissions.hasPermission("purchase.order.read")) blockers.addAll(requisitions);
            else blockers.add(Map.of("reason","存在无权查看的下游单据"));
        }
        return blockers;
    }

    private Map<String, Object> createTaskFromSource(String requestedBillNo, Map<String, Object> source) {
        return createTaskFromSource(requestedBillNo, source, null);
    }

    private Map<String, Object> createTaskFromSource(String requestedBillNo, Map<String, Object> source, String requestedTaskId) {
        productSnapshotService.resolveForReference(String.valueOf(source.get("productId")), null, "生产母件", Capability.PRODUCE);
        var billNo = numberingService.assignBillNo("productionTask", requestedBillNo);
        var sourceKind = String.valueOf(source.getOrDefault("sourceKind", source.get("planId") == null ? "MANUAL" : "PLAN_ROOT"));
        var sourceLevel = source.get("sourceLevel") instanceof Number value ? value.intValue() : 0;
        var productLineRemarkProvided = !"MANUAL".equals(sourceKind)
            || Boolean.TRUE.equals(source.get("productLineRemarkProvided"));
        var rows = jdbcTemplate.queryForList("""
            INSERT INTO production_task (
                id, bill_no, plan_id, plan_line_id, bom_id, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot,
                product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot,
                product_line_remark_snapshot,
                warehouse_id, department_code, bom_code_snapshot, bom_version_no,
                qty, status, source_kind, parent_task_id, root_task_id,
                source_bom_line_id, source_level, bom_path, policy_version
            )
            VALUES (COALESCE(?::uuid, gen_random_uuid()), ?, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?::uuid, ?::uuid, ?, ?, 2)
            ON CONFLICT (bill_no) DO UPDATE
            SET plan_id = EXCLUDED.plan_id,
                plan_line_id = EXCLUDED.plan_line_id,
                bom_id = EXCLUDED.bom_id,
                product_id = EXCLUDED.product_id,
                product_code_snapshot = EXCLUDED.product_code_snapshot,
                product_name_snapshot = EXCLUDED.product_name_snapshot,
                product_spec_snapshot = EXCLUDED.product_spec_snapshot,
                product_unit_snapshot = EXCLUDED.product_unit_snapshot,
                net_weight_snapshot = EXCLUDED.net_weight_snapshot,
                gross_weight_snapshot = EXCLUDED.gross_weight_snapshot,
                product_line_remark_snapshot = CASE
                    WHEN EXCLUDED.source_kind = 'MANUAL' AND NOT ?
                    THEN production_task.product_line_remark_snapshot
                    ELSE EXCLUDED.product_line_remark_snapshot
                END,
                warehouse_id = EXCLUDED.warehouse_id,
                department_code = EXCLUDED.department_code,
                bom_code_snapshot = EXCLUDED.bom_code_snapshot,
                bom_version_no = EXCLUDED.bom_version_no,
                qty = EXCLUDED.qty,
                status = EXCLUDED.status,
                source_kind = EXCLUDED.source_kind,
                parent_task_id = EXCLUDED.parent_task_id,
                root_task_id = EXCLUDED.root_task_id,
                source_bom_line_id = EXCLUDED.source_bom_line_id,
                source_level = EXCLUDED.source_level,
                bom_path = EXCLUDED.bom_path,
                updated_at = now()
            WHERE production_task.status = 'DRAFT'
              AND production_task.source_kind <> 'BOM_CHILD'
              AND production_task.id = ?::uuid
            RETURNING id::text AS id,
                      bill_no AS "billNo",
                      department_code AS "departmentCode",
                      bom_code_snapshot AS "bomCode",
                      bom_version_no AS "bomVersionNo",
                      qty,
                      status,
                      source_kind AS "sourceKind",
                      source_level AS "sourceLevel",
                      bom_path AS "bomPath",
                      product_line_remark_snapshot AS "productLineRemark"
            """,
            requestedTaskId,
            billNo,
            source.get("planId"),
            source.get("planLineId"),
            source.get("bomId"),
            source.get("productId"),
            source.get("productCode"),
            source.get("productName"),
            source.get("spec"),
            source.get("unit"),
            source.get("netWeight"),
            source.get("grossWeight"),
            source.get("productLineRemark"),
            source.get("warehouseId"),
            source.get("departmentCode"),
            source.get("bomCode"),
            source.get("bomVersionNo"),
            source.get("taskQty"),
            BillStatus.DRAFT.name(),
            sourceKind,
            source.get("parentTaskId"),
            source.get("rootTaskId"),
            source.get("sourceBomLineId"),
            sourceLevel,
            source.get("bomPath"),
            productLineRemarkProvided,
            source.get("existingTaskId")
        );
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务已变化或不可编辑，请刷新后重试；多层 BOM 子任务不可直接改写来源");
        }
        var taskId = String.valueOf(rows.get(0).get("id"));
        if (requestedTaskId != null && !requestedTaskId.equals(taskId)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务草稿标识与单号不一致");
        }
        // V69 intentionally captures the current product attributes in its
        // BEFORE INSERT trigger. A production task, however, must inherit the
        // already-frozen plan/BOM source attributes. Apply that lineage in the
        // same transaction after INSERT; the V69 UPDATE branch preserves
        // explicit non-blank snapshot values.
        jdbcTemplate.update("""
            UPDATE production_task
            SET product_unit_snapshot = ?,
                net_weight_snapshot = ?,
                gross_weight_snapshot = ?
            WHERE id = ?::uuid
            """,
            source.get("unit"),
            source.get("netWeight"),
            source.get("grossWeight"),
            taskId
        );
        var rootTaskId = source.get("rootTaskId") == null ? taskId : String.valueOf(source.get("rootTaskId"));
        if (source.get("rootTaskId") == null) {
            jdbcTemplate.update("UPDATE production_task SET root_task_id = ?::uuid WHERE id = ?::uuid", taskId, taskId);
        }
        if (!Boolean.TRUE.equals(source.get("preserveMaterialSnapshot"))) {
            rebuildTaskMaterialSnapshot(taskId, source.get("exactRelease") instanceof Fraction exact
                ? exact : release(source));
        }
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "CREATE_TASK", "production_task",
            UUID.fromString(taskId), billNo, Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name())
        ));
        var result = new LinkedHashMap<String, Object>(rows.get(0));
        result.put("planLineNo", source.get("planLineNo"));
        result.put("rootTaskId", rootTaskId);
        result.put("parentTaskId", source.get("parentTaskId"));
        result.put("sourceBomLineId", source.get("sourceBomLineId"));
        return result;
    }

    public Map<String, Object> taskDetail(String taskNo) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        var taskRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT t.id::text AS id, t.version,
                   {display:t.operator_name_snapshot} AS "ownerName",
                   {display:t.auditor_name_snapshot} AS "auditorName",
                   t.bill_no AS "billNo",
                   t.plan_id::text AS "planId",
                   t.plan_line_id::text AS "planLineId",
                   COALESCE(pl.bill_no, '') AS "planNo",
                   plan_line.line_no AS "planLineNo",
                   t.source_kind AS "sourceKind",
                   t.source_level AS "sourceLevel",
                   t.bom_path AS "bomPath",
                   COALESCE(parent.bill_no, '') AS "parentTaskNo",
                   COALESCE(root.bill_no, t.bill_no) AS "rootTaskNo",
                   to_char(t.created_at, 'YYYY-MM-DD') AS "billDate",
                   {display:t.department_name_snapshot} AS department,
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentDepartmentName",
                   COALESCE(t.product_line_remark_snapshot, '') AS "productLineRemark",
                   t.status,
                   t.close_status AS "closeStatus",
                   t.frozen_status AS "frozenStatus"
            FROM production_task t
            LEFT JOIN production_plan pl ON pl.id = t.plan_id
            LEFT JOIN production_plan_line plan_line ON plan_line.id = t.plan_line_id
            LEFT JOIN production_task parent ON parent.id = t.parent_task_id
            LEFT JOIN production_task root ON root.id = t.root_task_id
            WHERE t.bill_no = ?
            """), validationService.required(taskNo, "生产任务单号"));
        if (taskRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "生产任务单不存在");
        }
        var task = taskRows.get(0);
        var quantityChangeBlockers = taskQuantityBlockers(task);
        task.put("quantityChangeBlocked", !quantityChangeBlockers.isEmpty());
        task.put("quantityChangeBlockers", quantityChangeBlockers);
        var productRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   COALESCE(t.warehouse_code_snapshot,'') AS "warehouseCode",
                   {display:t.warehouse_name_snapshot} AS "warehouseName",
                   {current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   t.bom_id::text AS "bomId", t.bom_revision AS "bomRevision",
                   t.qty AS "taskQty",
                   GREATEST(t.qty - t.completed_qty, 0) AS "remainingQty",
                   {display:t.bom_code_snapshot} AS "bomCode", {current:b.code:currentBomCode},
                   COALESCE(t.bom_version_no, plan_line.bom_version_no) AS "bomVersionNo",
                   COALESCE(t.product_line_remark_snapshot, '') AS "productLineRemark"
            FROM production_task t
            LEFT JOIN prod_bom b ON b.id=t.bom_id
            LEFT JOIN production_plan_line plan_line
              ON plan_line.id = t.plan_line_id
             AND t.source_kind = 'PLAN_ROOT'
             AND plan_line.product_id = t.product_id
             AND plan_line.bom_id = t.bom_id
            JOIN md_product p ON p.id = t.product_id
            JOIN md_warehouse w ON w.id = t.warehouse_id
            WHERE t.id = ?::uuid
            """), task.get("id"));
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT s.line_no AS "lineNo",
                   s.line_no AS "sourceLineNo",
                   s.product_id::text AS "productId",
                   {display:s.product_code_snapshot} AS "productCode",
                   {display:s.product_name_snapshot} AS "productName",
                   {display:s.product_spec_snapshot} AS spec,
                   {display:s.product_unit_snapshot} AS unit,
                   trim(to_char(s.net_weight_snapshot, 'FM9999999990.00')) AS "netWeight",
                   trim(to_char(s.gross_weight_snapshot, 'FM9999999990.00')) AS "grossWeight",
                   s.issue_warehouse_code_snapshot AS "warehouseCode",
                   CASE WHEN s.issue_warehouse_id IS NULL THEN '未指定发料仓' ELSE {display:s.issue_warehouse_name_snapshot} END AS "warehouseName",
                   {current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   s.required_qty AS qty,
                   GREATEST(s.required_qty - s.issued_qty, 0) AS "remainingQty",
                   s.issued_qty AS "issuedQty",
                   COALESCE(s.line_remark_snapshot, '') AS "lineRemark",
                   COALESCE(stock.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(stock.qty_reserved, 0) AS "stockReserved",
                   COALESCE(stock.qty_available, 0) AS "stockAvailable",
                   0 AS "stockInTransit"
            FROM production_task_material_snapshot s
            JOIN md_product p ON p.id = s.product_id
            LEFT JOIN md_warehouse w ON w.id = s.issue_warehouse_id
            LEFT JOIN inv_stock_balance stock ON stock.product_id = s.product_id
                 AND stock.warehouse_id = s.issue_warehouse_id
            WHERE s.task_id = ?::uuid
            ORDER BY s.line_no
            """), task.get("id"));
        return Map.of(
            "action", "DETAIL",
            "document", task,
            "productInfo", productRows.isEmpty() ? Map.of() : productRows.get(0),
            "lines", lines
        );
    }

    @TenantTransactional
    public Map<String, Object> createTaskFromPlan(String planNo, TaskRequest request) {
        return createTask(new TaskRequest(
            request.billNo(),
            planNo,
            request.bomCode(),
            request.warehouseCode(),
            request.qty(),
            request.planLineNo(),
            request.draftId(),
            request.productLineRemark()
        ));
    }

    @TenantTransactional
    public Map<String, Object> auditTask(String billNo) {
        TenantContext.requireTenant();
        var products = jdbcTemplate.queryForList(
            "SELECT product_id::text AS id FROM production_task WHERE bill_no = ? FOR UPDATE",
            validationService.required(billNo, "生产任务单号"));
        if (!products.isEmpty()) {
            productSnapshotService.resolveForReference(String.valueOf(products.get(0).get("id")), null,
                "生产母件", Capability.PRODUCE);
        }
        var rows = jdbcTemplate.queryForList("""
            UPDATE production_task
            SET status = ?,
                close_status = 'OPEN',
                frozen_status = 'NORMAL',
                updated_at = now(),
                version = version + 1
            WHERE bill_no = ?
              AND status = ?
            RETURNING id::text AS id,
                      bill_no AS "billNo",
                      status,
                      close_status AS "closeStatus",
                      frozen_status AS "frozenStatus"
            """, BillStatus.AUDITED.name(), validationService.required(billNo, "生产任务单号"), BillStatus.DRAFT.name());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿生产任务单可以审核");
        }
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "AUDIT_TASK", "production_task",
            UUID.fromString(String.valueOf(rows.get(0).get("id"))), String.valueOf(rows.get(0).get("billNo")),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name()),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.AUDITED.name())
        ));
        return rows.get(0);
    }

    @TenantTransactional
    public Map<String, Object> reverseTask(String billNo) {
        TenantContext.requireTenant();
        var normalizedBillNo = validationService.required(billNo, "生产任务单号");
        var locked = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM production_task
            WHERE bill_no = ?
              AND status = 'AUDITED' AND close_status='OPEN' AND frozen_status='NORMAL'
              AND NOT EXISTS (SELECT FROM production_task_material_snapshot m WHERE m.task_id=production_task.id
                AND (line_close_status<>'OPEN' OR line_frozen_status<>'NORMAL'))
            FOR UPDATE
            """, normalizedBillNo);
        if (locked.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核且未领料、未完工的生产任务单可以反审核");
        }
        guardTaskHasNoDownstream(normalizedBillNo);
        ProductionLinks.check(jdbcTemplate,"production_task",normalizedBillNo);
        var rows = jdbcTemplate.queryForList("""
            UPDATE production_task
            SET status = ?,
                updated_at = now(),
                version = version + 1
            WHERE bill_no = ?
              AND status = ?
              AND COALESCE(issued_qty, 0) = 0
              AND COALESCE(completed_qty, 0) = 0
            RETURNING id::text AS id,
                      bill_no AS "billNo",
                      status,
                      close_status AS "closeStatus",
                      frozen_status AS "frozenStatus"
            """, BillStatus.DRAFT.name(), normalizedBillNo, BillStatus.AUDITED.name());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有已审核且未领料、未完工的生产任务单可以反审核");
        }
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "REVERSE_TASK", "production_task",
            UUID.fromString(String.valueOf(rows.get(0).get("id"))), String.valueOf(rows.get(0).get("billNo")),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.AUDITED.name()),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name())
        ));
        return rows.get(0);
    }

    public List<Map<String, Object>> kitAnalysis(String planNo) {
        BomIntegrity.requireExclusiveScope(jdbcTemplate);
        return ProductionKitQuery.rows(jdbcTemplate,
            validationService.required(planNo, "生产计划单号"), false);
    }

    private Map<String, Object> resolveTaskSource(TaskRequest request) {
        var planNo = validationService.optionalText(request.planNo());
        if (planNo != null) {
            return resolvePlanForTask(planNo, request.qty(), request.planLineNo(), request.billNo());
        }
        return resolveStandaloneTaskSource(request);
    }

    private List<Map<String, Object>> resolveAvailablePlanSources(String planNo) {
        var sources = queryPlanSources(planNo, null);
        if (sources.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产计划不存在或未审核");
        }
        var available = new ArrayList<Map<String, Object>>();
        for (var source : sources) {
            var remainingQty = (BigDecimal) source.get("availableQty");
            if (remainingQty.compareTo(BigDecimal.ZERO) <= 0) {
                continue;
            }
            source.put("taskQty", remainingQty);
            available.add(source);
        }
        if (available.isEmpty()) {
            var history=jdbcTemplate.queryForList("""
                SELECT status FROM purchase_requisition WHERE source_plan_id=?::uuid ORDER BY id FOR UPDATE
                """,sources.getFirst().get("planId"));
            if (!history.isEmpty() && history.stream().allMatch(r->"VOID".equals(r.get("status")))) {
                for (var source:sources) {
                    source.put("retryPurchase",true);
                    source.put("taskQty",source.get("plannedQty"));
                }
                return sources;
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产计划已全部分解为生产任务");
        }
        return available;
    }

    private Map<String, Object> resolvePlanForTask(String planNo, BigDecimal requestedQty, Integer requestedLineNo, String currentTaskBillNo) {
        var planRows = queryPlanSources(planNo, validationService.optionalText(currentTaskBillNo));
        if (planRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产计划不存在或未审核");
        }
        Map<String, Object> plan;
        if (requestedLineNo == null) {
            if (planRows.size() != 1) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "该生产计划包含多条母件，请指定计划分录");
            }
            plan = planRows.get(0);
        } else {
            plan = planRows.stream()
                .filter(row -> row.get("planLineNo") instanceof Number lineNo
                    && requestedLineNo.intValue() == lineNo.intValue())
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产计划分录不存在"));
        }
        var availableQty = (BigDecimal) plan.get("availableQty");
        if (availableQty.compareTo(BigDecimal.ZERO) <= 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产计划分录已全部分解为生产任务");
        }
        var taskQty = requestedQty == null ? availableQty : positive(requestedQty, "任务数量");
        if (taskQty.compareTo(availableQty) > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "任务数量不能超过生产计划分录剩余数量");
        }
        plan.put("taskQty", taskQty);
        return plan;
    }

    private List<Map<String, Object>> queryPlanSources(String planNo, String excludedTaskBillNo) {
        var normalizedPlanNo = validationService.required(planNo, "生产计划单号");
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
                SELECT EXISTS(SELECT FROM production_plan_line l JOIN production_plan p ON p.id=l.plan_id
                    WHERE p.bill_no=? AND l.source_sales_order_line_id IS NOT NULL)
                """,Boolean.class,normalizedPlanNo)))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"销售关联计划不支持直接下推");
        var headers = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM production_plan
            WHERE bill_no = ?
              AND status = 'AUDITED' AND close_status='OPEN' AND frozen_status='NORMAL'
              AND NOT EXISTS (SELECT FROM production_plan_line l WHERE l.plan_id=production_plan.id
                AND (l.line_close_status<>'OPEN' OR l.line_frozen_status<>'NORMAL'))
            FOR UPDATE
            """, normalizedPlanNo);
        if (headers.isEmpty()) {
            return List.of();
        }
        var planRows = jdbcTemplate.queryForList("""
                SELECT line.id::text AS id,
                       line.line_no AS "planLineNo",
                       line.bom_id::text AS "bomId",
                       line.product_id::text AS "productId",
                       line.product_code_snapshot AS "productCode",
                       line.product_name_snapshot AS "productName",
                       line.product_spec_snapshot AS spec,
                       line.product_unit_snapshot AS unit,
                       line.net_weight_snapshot AS "netWeight",
                       line.gross_weight_snapshot AS "grossWeight",
                       line.warehouse_id::text AS "warehouseId",
                       line.department_code AS "departmentCode",
                       b.code AS "currentBomCode",
                   line.bom_code_snapshot AS "bomCode",
                       line.bom_version_no AS "bomVersionNo",
                       line.planned_qty AS "plannedQty",
                       line.plan_delivery_date AS "planDeliveryDateValue",
                       line.expand_multilevel_tasks AS "expandMultilevelTasks",
                       line.generate_purchase_requisition AS "generatePurchaseRequisition",
                       line.line_remark AS "productLineRemark",
                       COALESCE(task_qty.assigned_qty, 0) AS "assignedQty",
                       GREATEST(line.planned_qty - COALESCE(task_qty.assigned_qty, 0), 0) AS "availableQty"
                FROM production_plan_line line
                JOIN md_product mp ON mp.id = line.product_id
                JOIN prod_bom b ON b.id = line.bom_id
                LEFT JOIN (
                    SELECT plan_line_id, SUM(qty) AS assigned_qty
                    FROM production_task
                    WHERE plan_line_id IS NOT NULL
                      AND status <> 'VOID'
                      AND source_kind = 'PLAN_ROOT'
                      AND (?::text IS NULL OR bill_no <> ?::text)
                    GROUP BY plan_line_id
                ) task_qty ON task_qty.plan_line_id = line.id
                WHERE line.plan_id = ?::uuid
                ORDER BY line.line_no
                """, excludedTaskBillNo, excludedTaskBillNo, headers.get(0).get("id"));
        var sources = new ArrayList<Map<String, Object>>();
        for (var plan : planRows) {
            var source = new LinkedHashMap<String, Object>();
            source.put("planId", headers.get(0).get("id"));
            source.put("planLineId", plan.get("id"));
            source.put("planNo", normalizedPlanNo);
            source.put("planLineNo", plan.get("planLineNo"));
            source.put("bomId", plan.get("bomId"));
            source.put("productId", plan.get("productId"));
            source.put("productCode", plan.get("productCode"));
            source.put("productName", plan.get("productName"));
            source.put("spec", plan.get("spec"));
            source.put("unit", plan.get("unit"));
            source.put("netWeight", plan.get("netWeight"));
            source.put("grossWeight", plan.get("grossWeight"));
            source.put("warehouseId", plan.get("warehouseId"));
            source.put("departmentCode", plan.get("departmentCode"));
            source.put("bomCode", plan.get("bomCode"));
            source.put("bomVersionNo", plan.get("bomVersionNo"));
            source.put("plannedQty", plan.get("plannedQty"));
            source.put("planDeliveryDateValue", plan.get("planDeliveryDateValue"));
            source.put("expandMultilevelTasks", plan.get("expandMultilevelTasks"));
            source.put("generatePurchaseRequisition", plan.get("generatePurchaseRequisition"));
            source.put("productLineRemark", plan.get("productLineRemark"));
            source.put("assignedQty", plan.get("assignedQty"));
            source.put("availableQty", plan.get("availableQty"));
            sources.add(source);
        }
        return sources;
    }

    private Map<String, Object> resolveStandaloneTaskSource(TaskRequest request) {
        var bomRows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS "bomId",
                   b.code AS "bomCode",
                   b.version_no AS "bomVersionNo",
                   b.product_id::text AS "productId",
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.spec, '') AS spec,
                   COALESCE(p.unit, '') AS unit,
                   p.net_weight AS "netWeight",
                   p.gross_weight AS "grossWeight",
                   p.default_warehouse_id::text AS "defaultWarehouseId",
                   department.code AS "departmentCode"
            FROM prod_bom b
            JOIN md_product p ON p.id = b.product_id
            LEFT JOIN md_production_department department ON department.id = p.default_workshop_id
            WHERE b.code = ? AND b.enabled = TRUE
              AND b.audit_status = 'AUDITED'
              AND b.is_current = TRUE
              AND p.enabled = TRUE
              AND p.audit_status = 'AUDITED'
              AND p.is_produce = TRUE
            FOR SHARE OF b, p
            """, validationService.required(request.bomCode(), "BOM 编码"));
        if (bomRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "BOM 不存在或未启用");
        }
        var bom = bomRows.get(0);
        var source = new LinkedHashMap<String, Object>();
        source.put("planId", null);
        source.put("planLineId", null);
        source.put("planLineNo", null);
        source.put("bomId", bom.get("bomId"));
        source.put("productId", bom.get("productId"));
        source.put("productCode", bom.get("productCode"));
        source.put("productName", bom.get("productName"));
        source.put("spec", bom.get("spec"));
        source.put("unit", bom.get("unit"));
        source.put("netWeight", bom.get("netWeight"));
        source.put("grossWeight", bom.get("grossWeight"));
        source.put("warehouseId", resolveTaskWarehouseId(request.warehouseCode(), (String) bom.get("defaultWarehouseId")));
        source.put("departmentCode", bom.get("departmentCode"));
        source.put("bomCode", bom.get("bomCode"));
        source.put("bomVersionNo", bom.get("bomVersionNo"));
        source.put("taskQty", positive(request.qty(), "任务数量"));
        source.put("productLineRemark", validationService.optionalText(request.productLineRemark()));
        source.put("productLineRemarkProvided", request.productLineRemark() != null);
        return source;
    }

    private String resolveTaskWarehouseId(String requestedWarehouseCode, String defaultWarehouseId) {
        var warehouseCode = validationService.optionalText(requestedWarehouseCode);
        if (warehouseCode != null) {
            return lookupService.lookupEnabledIdForReference("md_warehouse", warehouseCode, "完工仓库");
        }
        if (defaultWarehouseId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请先维护母件默认仓库，或填写完工仓库");
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM md_warehouse
            WHERE id = ?::uuid
              AND enabled = TRUE
              AND audit_status = 'AUDITED'
            FOR KEY SHARE
            """, defaultWarehouseId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "母件默认仓库不存在、未审核或已禁用");
        }
        return String.valueOf(rows.get(0).get("id"));
    }

    private Map<String, Object> savePlanDocument(PlanRequest request) {
        var planNo = numberingService.assignBillNo("productionPlan", request.billNo());
        var lockedRows = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM production_plan
            WHERE bill_no = ?
              AND status <> 'DRAFT'
            """, Integer.class, planNo);
        if (lockedRows != null && lockedRows > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿生产计划可以修改");
        }
        var requestedLines = requestedPlanLines(request);
        var sourceType = validationService.optionalText(request.sourceType()) == null
            ? "SELF"
            : validationService.optionalText(request.sourceType());
        var resolvedLines = new ArrayList<Map<String, Object>>();
        var lineNo = 1;
        for (var line : requestedLines) {
            if (line == null) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "第 " + lineNo + " 行母件分录不能为空");
            }
            var bom = resolveCurrentBomForPlan(line.productId(), line.productCode(), line.bomCode(),
                line.expectedBomId() != null || line.expectedBomVersion() != null || line.expectedBomRevision() != null);
            if ((line.expectedBomVersion() != null && !line.expectedBomVersion().equals(bom.get("bomVersionNo")))
                || (line.expectedBomId() != null && !line.expectedBomId().equals(bom.get("id")))
                || (line.expectedBomRevision() != null && !line.expectedBomRevision().equals(bom.get("revision")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "第 " + lineNo + " 行 BOM 已换版，请重新选择母件");
            }
            productSnapshotService.resolveForReference(String.valueOf(bom.get("productId")), null,
                "生产计划母件", Capability.PRODUCE);
            var warehouseId = resolveWarehouseId(
                preferredText(line.warehouseCode(), request.warehouseCode()),
                (String) bom.get("defaultWarehouseId")
            );
            var departmentCode = resolveDepartmentCode(
                preferredText(line.departmentCode(), request.departmentCode()),
                (String) bom.get("defaultWorkshopCode")
            );
            if (line.qty()!=null && (line.qty().stripTrailingZeros().scale()>4 ||
                    line.qty().compareTo(BigDecimal.TEN.pow(14))>=0))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"计划数量最多四位小数，整数最多十四位");
            var deliveryDate = parseOptionalDate(preferredText(line.planDeliveryDate(), request.planDeliveryDate()));
            var resolved = new LinkedHashMap<String, Object>(bom);
            resolved.put("lineNo", lineNo);
            resolved.put("warehouseId", warehouseId);
            resolved.put("departmentCode", departmentCode);
            resolved.put("plannedQty", positive(line.qty(), "第 " + lineNo + " 行计划数量"));
            resolved.put("planDeliveryDate", deliveryDate);
            resolved.put("expandMultilevelTasks", Boolean.TRUE.equals(line.expandMultilevelTasks()));
            resolved.put("generatePurchaseRequisition", line.generatePurchaseRequisition() == null || Boolean.TRUE.equals(line.generatePurchaseRequisition()));
            resolved.put("lineRemark", validationService.optionalText(line.lineRemark()));
            resolvedLines.add(resolved);
            lineNo += 1;
        }
        if (sourceType.equals("SALES") && (!permissions.hasPermission("production.task.read")
            || !permissions.hasPermission("sales.order.read"))) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"无权使用销售来源");
        ProductionPlanSourceQuery.validate(jdbcTemplate,planNo,sourceType,requestedLines,resolvedLines);
        var first = resolvedLines.get(0);
        var headerRows = jdbcTemplate.queryForList("""
            INSERT INTO production_plan (
                bill_no, bom_id, product_id, product_code_snapshot,
                product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                net_weight_snapshot, gross_weight_snapshot, warehouse_id,
                department_code, bom_code_snapshot, bom_version_no, planned_qty,
                plan_delivery_date, source_type, status
            )
            VALUES (?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (bill_no) DO UPDATE
            SET bom_id = EXCLUDED.bom_id,
                product_id = EXCLUDED.product_id,
                product_code_snapshot = EXCLUDED.product_code_snapshot,
                product_name_snapshot = EXCLUDED.product_name_snapshot,
                product_spec_snapshot = EXCLUDED.product_spec_snapshot,
                product_unit_snapshot = EXCLUDED.product_unit_snapshot,
                net_weight_snapshot = EXCLUDED.net_weight_snapshot,
                gross_weight_snapshot = EXCLUDED.gross_weight_snapshot,
                warehouse_id = EXCLUDED.warehouse_id,
                department_code = EXCLUDED.department_code,
                bom_code_snapshot = EXCLUDED.bom_code_snapshot,
                bom_version_no = EXCLUDED.bom_version_no,
                planned_qty = EXCLUDED.planned_qty,
                plan_delivery_date = EXCLUDED.plan_delivery_date,
                source_type = EXCLUDED.source_type,
                updated_at = now()
            WHERE production_plan.status = 'DRAFT'
            RETURNING id::text AS id
            """,
            planNo,
            first.get("id"),
            first.get("productId"),
            first.get("productCode"),
            first.get("productName"),
            first.get("spec"),
            first.get("unit"),
            first.get("netWeight"),
            first.get("grossWeight"),
            first.get("warehouseId"),
            first.get("departmentCode"),
            first.get("bomCode"),
            first.get("bomVersionNo"),
            first.get("plannedQty"),
            first.get("planDeliveryDate"),
            sourceType,
            BillStatus.DRAFT.name()
        );
        if (headerRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "只有草稿生产计划可以修改");
        }
        var planId = String.valueOf(headerRows.get(0).get("id"));
        for (var resolved : resolvedLines) {
            var line=requestedLines.get((Integer)resolved.get("lineNo")-1);
            jdbcTemplate.update("""
                INSERT INTO production_plan_line (
                    plan_id, line_no, bom_id, product_id, product_code_snapshot,
                    product_name_snapshot, product_spec_snapshot, product_unit_snapshot,
                    net_weight_snapshot, gross_weight_snapshot, warehouse_id,
                    department_code, bom_code_snapshot, bom_version_no, planned_qty,
                    plan_delivery_date, expand_multilevel_tasks, generate_purchase_requisition,
                    line_remark,source_sales_order_id,source_sales_order_no,source_sales_order_line_id,priority
                )
                VALUES (?::uuid, ?, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?,?::uuid,?,?::uuid,coalesce(?,0))
                ON CONFLICT (plan_id, line_no) DO UPDATE
                SET source_sales_order_id=EXCLUDED.source_sales_order_id,source_sales_order_no=EXCLUDED.source_sales_order_no,
                    source_sales_order_line_id=EXCLUDED.source_sales_order_line_id,priority=EXCLUDED.priority,
                    bom_id = EXCLUDED.bom_id,
                    product_id = EXCLUDED.product_id,
                    product_code_snapshot = EXCLUDED.product_code_snapshot,
                    product_name_snapshot = EXCLUDED.product_name_snapshot,
                    product_spec_snapshot = EXCLUDED.product_spec_snapshot,
                    product_unit_snapshot = EXCLUDED.product_unit_snapshot,
                    net_weight_snapshot = EXCLUDED.net_weight_snapshot,
                    gross_weight_snapshot = EXCLUDED.gross_weight_snapshot,
                    warehouse_id = EXCLUDED.warehouse_id,
                    department_code = EXCLUDED.department_code,
                    bom_code_snapshot = EXCLUDED.bom_code_snapshot,
                    bom_version_no = EXCLUDED.bom_version_no,
                    planned_qty = EXCLUDED.planned_qty,
                    plan_delivery_date = EXCLUDED.plan_delivery_date,
                    expand_multilevel_tasks = EXCLUDED.expand_multilevel_tasks,
                    generate_purchase_requisition = EXCLUDED.generate_purchase_requisition,
                    line_remark = EXCLUDED.line_remark,
                    updated_at = now()
                """,
                planId,
                resolved.get("lineNo"),
                resolved.get("id"),
                resolved.get("productId"),
                resolved.get("productCode"),
                resolved.get("productName"),
                resolved.get("spec"),
                resolved.get("unit"),
                resolved.get("netWeight"),
                resolved.get("grossWeight"),
                resolved.get("warehouseId"),
                resolved.get("departmentCode"),
                resolved.get("bomCode"),
                resolved.get("bomVersionNo"),
                resolved.get("plannedQty"),
                resolved.get("planDeliveryDate"),
                resolved.get("expandMultilevelTasks"),
                resolved.get("generatePurchaseRequisition"),
                resolved.get("lineRemark"),line.sourceSalesOrderId(),line.sourceSalesOrderNo(),line.sourceSalesOrderLineId(),line.priority()
            );
        }
        jdbcTemplate.update("UPDATE production_plan SET plan_reason=? WHERE id=?::uuid",
            "SELF".equals(sourceType) ? com.jdy.erp.shared.application.OperationReason.clean(request.planReason()) : null,planId);
        jdbcTemplate.update("DELETE FROM production_plan_line WHERE plan_id = ?::uuid AND line_no >= ?", planId, lineNo);
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", "CREATE_PLAN", "production_plan",
            UUID.fromString(planId), planNo, Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, BillStatus.DRAFT.name())
        ));
        return planDetail(planNo);
    }

    private List<PlanLineRequest> requestedPlanLines(PlanRequest request) {
        if (request.lines() != null && !request.lines().isEmpty()) {
            return request.lines();
        }
        if (validationService.optionalText(request.productCode()) == null
            && validationService.optionalText(request.bomCode()) == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产计划至少需要一条母件分录");
        }
        return List.of(new PlanLineRequest(
            null,
            request.productCode(),
            request.bomCode(),
            request.warehouseCode(),
            request.qty(),
            request.departmentCode(),
            request.planDeliveryDate(),
            null,
            null,
            null,
            null
        ));
    }

    private String preferredText(String lineValue, String headerValue) {
        var normalizedLine = validationService.optionalText(lineValue);
        return normalizedLine == null ? validationService.optionalText(headerValue) : normalizedLine;
    }

    private Map<String, Object> transitionPlan(String planNo, BillStatus from, BillStatus to, String action, String conflictMessage) {
        var rows = jdbcTemplate.queryForList("""
            UPDATE production_plan
            SET status = ?, updated_at = now()
            WHERE bill_no = ? AND status = ?
            RETURNING id::text AS id, bill_no AS "billNo", status
            """, to.name(), validationService.required(planNo, "生产计划单号"), from.name());
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, conflictMessage);
        }
        operationLogService.logCurrent(OperationLogCommand.success(
            "PRODUCTION", action, "production_plan",
            UUID.fromString(String.valueOf(rows.get(0).get("id"))), String.valueOf(rows.get(0).get("billNo")),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, from.name()),
            OperationLogCommand.state(OperationLogCommand.StateField.STATUS, to.name())
        ));
        return Map.of(
            "id", rows.get(0).get("id"),
            "billNo", rows.get(0).get("billNo"),
            "status", rows.get(0).get("status"),
            "lineCount", jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM production_plan_line WHERE plan_id = ?::uuid",
                Integer.class,
                rows.get(0).get("id")
            )
        );
    }

    private void guardPlanHasNoDownstream(String planNo) {
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM (
                SELECT 1
                FROM production_task task
                JOIN production_plan plan ON plan.id = task.plan_id
                WHERE plan.bill_no = ?
                  AND task.status <> 'VOID'
                UNION ALL
                SELECT 1
                FROM purchase_requisition requisition
                JOIN production_plan plan ON plan.id = requisition.source_plan_id
                WHERE plan.bill_no = ? AND requisition.status <> 'VOID'
            ) refs
            """, Integer.class, planNo, planNo);
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产计划已下推，不能反审核");
        }
    }

    private void guardTaskHasNoDownstream(String taskNo) {
        var count = jdbcTemplate.queryForObject("""
            SELECT COUNT(*)
            FROM (
                SELECT 1
                FROM production_material_issue issue
                JOIN production_task task ON task.id = issue.task_id
                WHERE task.bill_no = ?
                  AND issue.status <> 'VOID'
                UNION ALL
                SELECT 1
                FROM production_completion completion
                JOIN production_task task ON task.id = completion.task_id
                WHERE task.bill_no = ?
                  AND completion.status <> 'VOID'
            ) refs
            """, Integer.class, taskNo, taskNo);
        if (count != null && count > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务已产生领料或完工单据，不能反审核");
        }
    }

    private Map<String, Object> resolveCurrentBomForPlan(String productId, String productCode, String bomCode, boolean expected) {
        var normalizedProductId = validationService.optionalText(productId);
        var normalizedProductCode = validationService.optionalText(productCode);
        var normalizedBomCode = validationService.optionalText(bomCode);
        if (normalizedProductId != null) {
            try {
                UUID.fromString(normalizedProductId);
            } catch (IllegalArgumentException exception) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "母件主键格式不正确");
            }
            var rows = jdbcTemplate.queryForList("""
                SELECT b.id::text AS id, %s AS revision,
                       b.code AS "bomCode",
                       b.version_no AS "bomVersionNo",
                       p.id::text AS "productId",
                       p.code AS "productCode",
                       p.name AS "productName",
                       COALESCE(p.spec, '') AS spec,
                       COALESCE(p.unit, '') AS unit,
                       p.net_weight AS "netWeight",
                       p.gross_weight AS "grossWeight",
                       p.default_warehouse_id::text AS "defaultWarehouseId",
                       department.code AS "defaultWorkshopCode"
                FROM md_product p
                JOIN prod_bom b ON b.product_id = p.id
                LEFT JOIN md_production_department department ON department.id = p.default_workshop_id
                WHERE p.id = ?::uuid
                  AND (?::text IS NULL OR p.code = ?::text)
                  AND (?::text IS NULL OR b.code = ?::text)
                  AND p.enabled = TRUE
                  AND p.audit_status = 'AUDITED'
                  AND p.is_produce = TRUE
                  AND b.enabled = TRUE
                  AND b.is_current = TRUE
                  AND b.audit_status = 'AUDITED'
                FOR SHARE OF b
                """.formatted(BomIntegrity.REVISION), normalizedProductId, normalizedProductCode, normalizedProductCode, normalizedBomCode, normalizedBomCode);
            if (rows.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "所选母件、编码或当前 BOM 已变更，请重新选择母件");
            }
            return rows.get(0);
        }
        if (normalizedProductCode != null) {
            var rows = jdbcTemplate.queryForList("""
                SELECT b.id::text AS id, %s AS revision,
                       b.code AS "bomCode",
                       b.version_no AS "bomVersionNo",
                       p.id::text AS "productId",
                       p.code AS "productCode",
                       p.name AS "productName",
                       COALESCE(p.spec, '') AS spec,
                       COALESCE(p.unit, '') AS unit,
                       p.net_weight AS "netWeight",
                       p.gross_weight AS "grossWeight",
                       p.default_warehouse_id::text AS "defaultWarehouseId",
                       department.code AS "defaultWorkshopCode"
                FROM prod_bom b
                JOIN md_product p ON p.id = b.product_id
                LEFT JOIN md_production_department department ON department.id = p.default_workshop_id
                WHERE p.code = ?
                  AND (?::text IS NULL OR b.code = ?::text)
                  AND p.enabled = TRUE
                  AND p.audit_status = 'AUDITED'
                  AND p.is_produce = TRUE
                  AND b.enabled = TRUE
                  AND b.is_current = TRUE
                  AND b.audit_status = 'AUDITED'
                FOR SHARE OF b
                """.formatted(BomIntegrity.REVISION), normalizedProductCode, normalizedBomCode, normalizedBomCode);
            if (rows.isEmpty()) {
                throw new ResponseStatusException(expected ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST, "母件没有当前可用 BOM");
            }
            return rows.get(0);
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT b.id::text AS id, %s AS revision,
                   b.code AS "bomCode",
                   b.version_no AS "bomVersionNo",
                   p.id::text AS "productId",
                   p.code AS "productCode",
                   p.name AS "productName",
                   COALESCE(p.spec, '') AS spec,
                   COALESCE(p.unit, '') AS unit,
                   p.net_weight AS "netWeight",
                   p.gross_weight AS "grossWeight",
                   p.default_warehouse_id::text AS "defaultWarehouseId",
                   department.code AS "defaultWorkshopCode"
            FROM prod_bom b
            JOIN md_product p ON p.id = b.product_id
            LEFT JOIN md_production_department department ON department.id = p.default_workshop_id
            WHERE b.code = ?
              AND b.enabled = TRUE
              AND b.is_current = TRUE
              AND b.audit_status = 'AUDITED'
              AND p.enabled = TRUE
              AND p.audit_status = 'AUDITED'
              AND p.is_produce = TRUE
            FOR SHARE OF b
            """.formatted(BomIntegrity.REVISION), validationService.required(normalizedBomCode, "母件编码或 BOM 编码"));
        if (rows.isEmpty()) {
            throw new ResponseStatusException(expected ? HttpStatus.CONFLICT : HttpStatus.BAD_REQUEST, "BOM 不存在或未启用");
        }
        return rows.get(0);
    }

    private String resolveWarehouseId(String requestedWarehouseCode, String defaultWarehouseId) {
        var warehouseCode = validationService.optionalText(requestedWarehouseCode);
        if (warehouseCode != null) {
            return lookupService.lookupEnabledId("md_warehouse", warehouseCode, "完工仓库");
        }
        if (defaultWarehouseId == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请先维护母件默认仓库，或在生产计划中填写完工仓库");
        }
        return defaultWarehouseId;
    }

    private String resolveDepartmentCode(String requestedDepartmentCode, String defaultWorkshopCode) {
        var departmentCode = validationService.optionalText(requestedDepartmentCode);
        if (departmentCode != null) {
            lookupService.lookupEnabledId("md_production_department", departmentCode, "生产部门");
            return departmentCode;
        }
        if (defaultWorkshopCode != null) {
            lookupService.lookupEnabledId("md_production_department", defaultWorkshopCode, "生产部门");
        }
        return defaultWorkshopCode;
    }

    private LocalDate parseOptionalDate(String value) {
        var text = validationService.optionalText(value);
        return text == null ? null : LocalDate.parse(text);
    }

    private static final int MAX_BOM_DEPTH = 20;
    private static final int MAX_BOM_NODES = 500;

    private PlanExplosion buildPlanExplosion(Map<String, Object> source) {
        var rootSource = new LinkedHashMap<String, Object>(source);
        rootSource.put("sourceKind", "PLAN_ROOT");
        rootSource.put("sourceLevel", 0);
        rootSource.put("bomPath", "ROOT");
        rootSource.put("ownerTaskPath", "ROOT");
        var root = new ExplosionTaskNode(rootSource, true);
        var demands = new ArrayList<PurchaseDemand>();
        var expandTasks = Boolean.TRUE.equals(source.get("expandMultilevelTasks"));
        var generatePurchase = Boolean.TRUE.equals(source.get("generatePurchaseRequisition"));
        if (!expandTasks && !generatePurchase) {
            return new PlanExplosion(root, demands);
        }
        var activeBomIds = new HashSet<String>();
        var activeProductIds = new HashSet<String>();
        activeBomIds.add(String.valueOf(source.get("bomId")));
        activeProductIds.add(String.valueOf(source.get("productId")));
        var nodeCounter = new int[] { 1 };
        expandBomNode(root, expandTasks, generatePurchase, activeBomIds, activeProductIds, nodeCounter, demands);
        return new PlanExplosion(root, demands);
    }

    private void expandBomNode(
        ExplosionTaskNode node,
        boolean expandTasks,
        boolean generatePurchase,
        Set<String> activeBomIds,
        Set<String> activeProductIds,
        int[] nodeCounter,
        List<PurchaseDemand> demands
    ) {
        var level = ((Number) node.source.get("sourceLevel")).intValue();
        if (level >= MAX_BOM_DEPTH) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 展开超过 " + MAX_BOM_DEPTH + " 层，请检查循环或异常层级");
        }
        var bomLines = explosionBomLines(String.valueOf(node.source.get("bomId")));
        if (bomLines.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM " + node.source.get("bomCode") + " 没有有效分录，不能下推");
        }
        var parentQty = node.source.get("exactRelease") instanceof Fraction exact
            ? exact : release(node.source);
        for (var line : bomLines) {
            var materialCode = String.valueOf(line.get("productCode"));
            if (!Boolean.TRUE.equals(line.get("productEnabled")) || !"AUDITED".equals(String.valueOf(line.get("productAuditStatus")))) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM " + node.source.get("bomCode") + " 的子件 " + materialCode + " 未审核或已禁用");
            }
            var demand = required(usage(line), parentQty, line);
            var isProduce = Boolean.TRUE.equals(line.get("isProduce"));
            var isPurchase = Boolean.TRUE.equals(line.get("isPurchase"));
            if (isProduce) {
                var childBom = resolveExplosionChildBom(line);
                var childBomId = String.valueOf(childBom.get("bomId"));
                var childProductId = String.valueOf(line.get("productId"));
                if (activeBomIds.contains(childBomId) || activeProductIds.contains(childProductId)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 存在循环引用：" + node.source.get("bomCode") + " -> " + childBom.get("bomCode"));
                }
                nodeCounter[0] += 1;
                if (nodeCounter[0] > MAX_BOM_NODES) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "BOM 展开节点超过 " + MAX_BOM_NODES + " 个，请拆分或检查异常结构");
                }
                var childPath = String.valueOf(node.source.get("bomPath")) + "/" + line.get("lineNo");
                var childSource = new LinkedHashMap<String, Object>();
                childSource.put("planId", node.source.get("planId"));
                childSource.put("planLineId", node.source.get("planLineId"));
                childSource.put("planNo", node.source.get("planNo"));
                childSource.put("planLineNo", node.source.get("planLineNo"));
                childSource.put("bomId", childBom.get("bomId"));
                childSource.put("productId", line.get("productId"));
                childSource.put("productCode", line.get("productCode"));
                childSource.put("productName", line.get("productName"));
                childSource.put("spec", line.get("spec"));
                childSource.put("unit", line.get("unit"));
                childSource.put("netWeight", line.get("netWeight"));
                childSource.put("grossWeight", line.get("grossWeight"));
                childSource.put("productLineRemark", line.get("lineRemark"));
                childSource.put("warehouseId", line.get("completionWarehouseId"));
                childSource.put("departmentCode", line.get("completionDepartmentCode"));
                childSource.put("bomCode", childBom.get("bomCode"));
                childSource.put("bomVersionNo", childBom.get("bomVersionNo"));
                if (expandTasks) childSource.put("taskQty", executionQuantity(demand));
                childSource.put("exactRelease", demand);
                childSource.put("planDeliveryDateValue", node.source.get("planDeliveryDateValue"));
                childSource.put("sourceKind", "BOM_CHILD");
                childSource.put("sourceLevel", level + 1);
                childSource.put("sourceBomLineId", line.get("sourceBomLineId"));
                childSource.put("bomPath", childPath);
                childSource.put("ownerTaskPath", expandTasks ? childPath : node.source.get("ownerTaskPath"));
                if (expandTasks && (line.get("completionWarehouseId") == null || line.get("completionDepartmentCode") == null)) {
                    throw new ResponseStatusException(HttpStatus.CONFLICT, "自制子件 " + materialCode + " 缺少已审核启用的默认完工仓库或生产车间");
                }
                var childNode = new ExplosionTaskNode(childSource, expandTasks);
                node.children.add(childNode);
                activeBomIds.add(childBomId);
                activeProductIds.add(childProductId);
                try {
                    expandBomNode(childNode, expandTasks, generatePurchase, activeBomIds, activeProductIds, nodeCounter, demands);
                } finally {
                    activeBomIds.remove(childBomId);
                    activeProductIds.remove(childProductId);
                }
                continue;
            }
            if (!generatePurchase) {
                continue;
            }
            if (!isPurchase) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "非自制子件 " + materialCode + " 未启用可采购，无法形成采购申请");
            }
            var issueWarehouseId = lockUsableExplosionIssueWarehouse(node, line);
            demands.add(new PurchaseDemand(
                String.valueOf(node.source.get("planId")),
                String.valueOf(node.source.get("planLineId")),
                ((Number) node.source.get("planLineNo")).intValue(),
                String.valueOf(node.source.get("ownerTaskPath")),
                level + 1,
                String.valueOf(line.get("sourceBomLineId")),
                String.valueOf(node.source.get("bomCode")),
                ((Number) node.source.get("bomVersionNo")).intValue(),
                ((Number) line.get("lineNo")).intValue(),
                String.valueOf(node.source.get("bomPath")) + "/L" + line.get("lineNo"),
                String.valueOf(line.get("productId")),
                materialCode,
                String.valueOf(line.get("productName")),
                String.valueOf(line.get("spec")),
                String.valueOf(line.get("unit")),
                (BigDecimal) line.get("netWeight"),
                (BigDecimal) line.get("grossWeight"),
                issueWarehouseId,
                nullableText(line.get("supplierId")),
                nullableText(line.get("supplierCode")),
                nullableText(line.get("supplierName")),
                executionQuantity(demand),
                dateValue(node.source.get("planDeliveryDateValue")),
                nullableText(node.source.get("departmentCode"))
            ));
        }
    }

    private String lockUsableExplosionIssueWarehouse(ExplosionTaskNode node, Map<String, Object> line) {
        var issueWarehouseId = nullableText(line.get("issueWarehouseId"));
        if (issueWarehouseId == null) {
            return null;
        }
        var rows = jdbcTemplate.queryForList("""
            SELECT id::text AS id
            FROM md_warehouse
            WHERE id = ?::uuid
              AND audit_status = 'AUDITED'
              AND enabled = TRUE
            FOR SHARE
            """, issueWarehouseId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "BOM " + node.source.get("bomCode")
                    + " 第 " + line.get("lineNo") + " 行采购子件 " + line.get("productCode")
                    + " 的发料仓不存在、未审核或已禁用"
            );
        }
        return issueWarehouseId;
    }

    private List<Map<String, Object>> explosionBomLines(String bomId) {
        return jdbcTemplate.queryForList("""
            SELECT line.id::text AS "sourceBomLineId",
                   line.line_no AS "lineNo",
                   line.material_qty, line.product_qty, line.qty_numerator, line.qty_denominator,
                   COALESCE(line.unit_qty, line.qty) AS "unitQty",
                   COALESCE(line.fixed_loss_qty, 0) AS "fixedLossQty",
                   COALESCE(line.loss_rate, 0) AS "lossRate",
                   material.id::text AS "productId",
                   material.code AS "productCode",
                   material.name AS "productName",
                   COALESCE(material.spec, '') AS spec,
                   COALESCE(material.unit, '') AS unit,
                   material.net_weight AS "netWeight",
                   material.gross_weight AS "grossWeight",
                   material.enabled AS "productEnabled",
                   material.audit_status AS "productAuditStatus",
                   material.is_produce AS "isProduce",
                   material.is_purchase AS "isPurchase",
                   line.line_remark AS "lineRemark",
                   COALESCE(line.issue_warehouse_id, material.default_warehouse_id)::text AS "issueWarehouseId",
                   completion_warehouse.id::text AS "completionWarehouseId",
                   completion_department.code AS "completionDepartmentCode",
                   supplier.id::text AS "supplierId",
                   supplier.code AS "supplierCode",
                   supplier.name AS "supplierName",
                   line.child_bom_id::text AS "childBomId"
            FROM prod_bom_line line
            JOIN md_product material ON material.id = line.material_id
            LEFT JOIN md_warehouse completion_warehouse
              ON completion_warehouse.id = material.default_warehouse_id
             AND completion_warehouse.enabled = TRUE
             AND completion_warehouse.audit_status = 'AUDITED'
            LEFT JOIN md_production_department completion_department
              ON completion_department.id = material.default_workshop_id
             AND completion_department.enabled = TRUE
             AND completion_department.audit_status = 'AUDITED'
            LEFT JOIN md_supplier supplier
              ON supplier.id = material.default_supplier_id
             AND supplier.enabled = TRUE
             AND supplier.audit_status = 'AUDITED'
            WHERE line.bom_id = ?::uuid
            ORDER BY line.line_no
            """, bomId);
    }

    private Map<String, Object> resolveExplosionChildBom(Map<String, Object> line) {
        var childBomId = nullableText(line.get("childBomId"));
        var rows = childBomId == null
            ? jdbcTemplate.queryForList("""
                SELECT id::text AS "bomId", code AS "bomCode", version_no AS "bomVersionNo", product_id::text AS "productId"
                FROM prod_bom
                WHERE product_id = ?::uuid
                  AND audit_status = 'AUDITED'
                  AND enabled = TRUE
                  AND is_current = TRUE
                FOR SHARE
                """, line.get("productId"))
            : jdbcTemplate.queryForList("""
                SELECT id::text AS "bomId", code AS "bomCode", version_no AS "bomVersionNo", product_id::text AS "productId"
                FROM prod_bom
                WHERE id = ?::uuid
                  AND audit_status = 'AUDITED'
                  AND enabled = TRUE
                  AND is_current = TRUE
                FOR SHARE
                """, childBomId);
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "自制子件 " + line.get("productCode") + " 缺少可用子 BOM");
        }
        var childBom = rows.get(0);
        if (!String.valueOf(line.get("productId")).equals(String.valueOf(childBom.get("productId")))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "自制子件 " + line.get("productCode") + " 关联的子 BOM 母件不一致");
        }
        return childBom;
    }

    private void persistExplosionTasks(
        ExplosionTaskNode node,
        String parentTaskId,
        String rootTaskId,
        List<Map<String, Object>> tasks,
        Map<String, String> taskIdsByPath
    ) {
        if (!node.persist) {
            return;
        }
        node.source.put("parentTaskId", parentTaskId);
        node.source.put("rootTaskId", rootTaskId);
        var task = createTaskFromSource(null, node.source);
        var taskId = String.valueOf(task.get("id"));
        var actualRootTaskId = rootTaskId == null ? taskId : rootTaskId;
        taskIdsByPath.put(taskPathKey(String.valueOf(node.source.get("planLineId")), String.valueOf(node.source.get("bomPath"))), taskId);
        tasks.add(task);
        for (var child : node.children) {
            persistExplosionTasks(child, taskId, actualRootTaskId, tasks, taskIdsByPath);
        }
    }

    private GeneratedLine generatedPurchaseLine(PurchaseDemand demand, String sourceTaskId) {
        return new GeneratedLine(
            demand.planLineId(),
            demand.planLineNo(),
            sourceTaskId,
            demand.sourceLevel(),
            demand.sourceBomLineId(),
            demand.sourceBomCode(),
            demand.sourceBomVersionNo(),
            demand.sourceBomLineNo(),
            demand.sourceBomPath(),
            demand.productId(),
            demand.productCode(),
            demand.productName(),
            demand.productSpec(),
            demand.productUnit(),
            demand.netWeight(),
            demand.grossWeight(),
            demand.warehouseId(),
            demand.supplierId(),
            demand.supplierCode(),
            demand.supplierName(),
            demand.qty(),
            demand.planDeliveryDate(),
            demand.department()
        );
    }

    private String taskPathKey(String planLineId, String bomPath) {
        return planLineId + "\u0000" + bomPath;
    }

    private LocalDate dateValue(Object value) {
        if (value instanceof LocalDate date) {
            return date;
        }
        if (value instanceof java.sql.Date date) {
            return date.toLocalDate();
        }
        var text = nullableText(value);
        return text == null ? null : LocalDate.parse(text);
    }

    private record PlanExplosion(ExplosionTaskNode root, List<PurchaseDemand> purchaseDemands) {
    }

    private static final class ExplosionTaskNode {
        private final Map<String, Object> source;
        private final boolean persist;
        private final List<ExplosionTaskNode> children = new ArrayList<>();

        private ExplosionTaskNode(Map<String, Object> source, boolean persist) {
            this.source = source;
            this.persist = persist;
        }
    }

    private record PurchaseDemand(
        String planId,
        String planLineId,
        int planLineNo,
        String ownerTaskPath,
        int sourceLevel,
        String sourceBomLineId,
        String sourceBomCode,
        int sourceBomVersionNo,
        int sourceBomLineNo,
        String sourceBomPath,
        String productId,
        String productCode,
        String productName,
        String productSpec,
        String productUnit,
        BigDecimal netWeight,
        BigDecimal grossWeight,
        String warehouseId,
        String supplierId,
        String supplierCode,
        String supplierName,
        BigDecimal qty,
        LocalDate planDeliveryDate,
        String department
    ) {
    }

    private static Fraction release(Map<String,Object> source) {
        try {
            return BomQuantityPolicy.of((BigDecimal) source.get("taskQty"));
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,ex.getMessage());
        }
    }

    private static Fraction required(BomQuantityPolicy.Usage basis, Fraction parent, Map<String,Object> line) {
        try {
            return basis.required(parent, (BigDecimal) line.get("lossRate"), (BigDecimal) line.get("fixedLossQty"));
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,ex.getMessage());
        }
    }

    // New tasks use quantity policy 2. The upsert never changes an existing policy version.
    private void rebuildTaskMaterialSnapshot(String taskId, Fraction parent) {
        // Never replace frozen V1 facts, including on a reversed task edited as a draft.
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT policy_version=1
            FROM production_task t WHERE id=?::uuid
            """, Boolean.class, taskId))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "旧版任务已冻结用料，不能修改数量或 BOM");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.id, l.material_qty, l.product_qty, l.qty_numerator, l.qty_denominator,
                   COALESCE(l.unit_qty,l.qty) AS "unitQty", l.loss_rate AS "lossRate",
                   l.fixed_loss_qty AS "fixedLossQty", t.id AS task_id, l.line_no, l.material_id,
                   p.code, p.name, p.spec, p.unit, p.net_weight, p.gross_weight,
                   t.bom_code_snapshot, t.bom_version_no, %s revision, l.issue_strategy,
                   COALESCE(l.issue_warehouse_id,p.default_warehouse_id) AS warehouse_id,
                   COALESCE(l.issue_warehouse_code,w.code) AS warehouse_code,
                   COALESCE(l.issue_method,'按单领料') AS issue_method, l.line_remark
            FROM production_task t JOIN prod_bom_line l ON l.bom_id=t.bom_id
            JOIN prod_bom b ON b.id=t.bom_id
            JOIN md_product p ON p.id=l.material_id
            LEFT JOIN md_warehouse w ON w.id=COALESCE(l.issue_warehouse_id,p.default_warehouse_id)
            WHERE t.id=?::uuid ORDER BY l.line_no
            """.formatted(BomIntegrity.REVISION), taskId);
        var bindings = new ArrayList<Object[]>();
        for (var line : lines) {
            var basis = usage(line);
            var required = required(basis, parent, line);
            bindings.add(new Object[]{
                line.get("task_id"), line.get("line_no"), line.get("id"), line.get("material_id"),
                line.get("code"), line.get("name"), line.get("spec"), line.get("unit"),
                line.get("net_weight"), line.get("gross_weight"), line.get("bom_code_snapshot"),
                line.get("bom_version_no"), line.get("unitQty"), executionQuantity(required),
                basis.approximate() ? null : new BigDecimal(basis.ratio().numerator()),
                basis.approximate() ? null : new BigDecimal(basis.ratio().denominator()),
                line.get("fixedLossQty"), line.get("lossRate"), line.get("warehouse_id"),
                line.get("warehouse_code"), line.get("issue_method"), line.get("line_remark"),
                line.get("revision"), line.get("issue_strategy")});
        }
        jdbcTemplate.update("DELETE FROM production_task_material_snapshot WHERE task_id = ?::uuid", taskId);
        jdbcTemplate.batchUpdate("""
            INSERT INTO production_task_material_snapshot (
                task_id, line_no, source_bom_line_id, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot,
                product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot,
                bom_code_snapshot, bom_version_no, unit_qty, required_qty,
                qty_numerator, qty_denominator, fixed_loss_qty, loss_rate,
                issue_warehouse_id, issue_warehouse_code_snapshot, issue_method_snapshot,
                line_remark_snapshot, bom_revision, issue_strategy
            )
            VALUES (?,?,?,?, ?,?,?,?, ?,?,?,?, ?,?,?,?, ?,?,?,?, ?,?,?,?)
            """, bindings);
    }

    private BigDecimal positive(BigDecimal value, String label) {
        if (value == null || value.compareTo(BigDecimal.ZERO) <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "必须大于 0");
        }
        return value;
    }

    private BigDecimal nonNegative(BigDecimal value, String label) {
        if (value == null) {
            return BigDecimal.ZERO;
        }
        if (value.compareTo(BigDecimal.ZERO) < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "不能小于 0");
        }
        return value;
    }

    public record BomRequest(String id, String expectedRevision, String code, String productCode, BigDecimal qty, String bomCategory, String remark, List<BomLineRequest> lines) {

    }

    public record BomAuditRequest(String expectedRevision, Boolean confirmNewVersion, String latestBomCode, String latestVersionNo) {
    }

    public record BomLineRequest(
        String materialCode,
        BigDecimal qty,
        BigDecimal productQty,
        BigDecimal materialQty,
        BigDecimal unitQty,
        String issueMethod,
        String issueWarehouseCode,
        BigDecimal fixedLossQty,
        BigDecimal lossRate,
        String childBomCode,
        String lineRemark,
        String childBomId,
        @com.fasterxml.jackson.annotation.JsonAlias("expectedChildBomVersion") Integer childBomVersionNo,
        @com.fasterxml.jackson.annotation.JsonAlias("numerator") BigDecimal qtyNumerator,
        @com.fasterxml.jackson.annotation.JsonAlias("denominator") BigDecimal qtyDenominator
    ) {
        Fraction ratio(BigDecimal amount, BigDecimal output) {
            try {
                return BomQuantityPolicy.usage(amount, output, null, qtyNumerator, qtyDenominator).ratio();
            } catch (BomQuantityPolicy.InvalidQuantity ex) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, ex.getMessage());
            }
        }

        public BomLineRequest(String materialCode, BigDecimal qty, BigDecimal productQty, BigDecimal materialQty,
                BigDecimal unitQty, String issueMethod, String issueWarehouseCode, BigDecimal fixedLossQty,
                BigDecimal lossRate, String childBomCode, String lineRemark, String childBomId, Integer childBomVersionNo) {
            this(materialCode, qty, productQty, materialQty, unitQty, issueMethod, issueWarehouseCode, fixedLossQty,
                lossRate, childBomCode, lineRemark, childBomId, childBomVersionNo, null, null);
        }

        public BomLineRequest(
            String materialCode,
            BigDecimal qty,
            BigDecimal productQty,
            BigDecimal materialQty,
            BigDecimal unitQty,
            String issueMethod,
            String issueWarehouseCode,
            BigDecimal fixedLossQty,
            BigDecimal lossRate,
            String childBomCode
        ) {
            this(materialCode, qty, productQty, materialQty, unitQty, issueMethod,
                issueWarehouseCode, fixedLossQty, lossRate, childBomCode, null, null, null);
        }
    }

    public record PlanRequest(
        String billNo,
        String productCode,
        String bomCode,
        String warehouseCode,
        BigDecimal qty,
        String sourceType,
        String departmentCode,
        String planDeliveryDate,
        List<PlanLineRequest> lines, String planReason
    ) {
        public PlanRequest(String no,String product,String bom,String warehouse,BigDecimal qty,String source,
                String department,String date,List<PlanLineRequest> lines) {
            this(no,product,bom,warehouse,qty,source,department,date,lines,null);
        }
        public PlanRequest(
            String billNo,
            String productCode,
            String bomCode,
            String warehouseCode,
            BigDecimal qty,
            String sourceType,
            String departmentCode,
            String planDeliveryDate
        ) {
            this(billNo, productCode, bomCode, warehouseCode, qty, sourceType, departmentCode, planDeliveryDate, null);
        }
    }

    public record PlanLineRequest(
        String productId,
        String productCode,
        String bomCode,
        String warehouseCode,
        BigDecimal qty,
        String departmentCode,
        @com.fasterxml.jackson.annotation.JsonAlias({"dueDate","needDate"}) String planDeliveryDate,
        Boolean expandMultilevelTasks,
        Boolean generatePurchaseRequisition,
        String lineRemark,
        Integer expectedBomVersion,
        String expectedBomId,
        String expectedBomRevision, String sourceSalesOrderId,String sourceSalesOrderNo,String sourceSalesOrderLineId,Integer priority
    ) {
        public PlanLineRequest(String id,String code,String bom,String warehouse,BigDecimal qty,String department,
                String date,Boolean expand,Boolean generate,String remark,Integer version,String bomId,String revision) {
            this(id,code,bom,warehouse,qty,department,date,expand,generate,remark,version,bomId,revision,null,null,null,null);
        }
        public PlanLineRequest(String productId, String productCode, String bomCode, String warehouseCode,
            BigDecimal qty, String departmentCode, String planDeliveryDate, Boolean expandMultilevelTasks,
            Boolean generatePurchaseRequisition, String lineRemark, Integer expectedBomVersion) {
            this(productId, productCode, bomCode, warehouseCode, qty, departmentCode, planDeliveryDate,
                expandMultilevelTasks, generatePurchaseRequisition, lineRemark, expectedBomVersion, null, null);
        }

        public PlanLineRequest(
            String productId,
            String productCode,
            String bomCode,
            String warehouseCode,
            BigDecimal qty,
            String departmentCode,
            String planDeliveryDate,
            Boolean expandMultilevelTasks,
            Boolean generatePurchaseRequisition
        ) {
            this(productId, productCode, bomCode, warehouseCode, qty, departmentCode,
                planDeliveryDate, expandMultilevelTasks, generatePurchaseRequisition, null, null);
        }

        public PlanLineRequest(
            String productId,
            String productCode,
            String bomCode,
            String warehouseCode,
            BigDecimal qty,
            String departmentCode,
            String planDeliveryDate
        ) {
            this(productId, productCode, bomCode, warehouseCode, qty, departmentCode,
                planDeliveryDate, null, null, null, null);
        }

        public PlanLineRequest(
            String productCode,
            String bomCode,
            String warehouseCode,
            BigDecimal qty,
            String departmentCode,
            String planDeliveryDate
        ) {
            this(null, productCode, bomCode, warehouseCode, qty, departmentCode,
                planDeliveryDate, null, null, null, null);
        }
    }

    public record TaskRequest(
        String billNo,
        String planNo,
        String bomCode,
        String warehouseCode,
        BigDecimal qty,
        Integer planLineNo,
        String draftId,
        String productLineRemark
    ) {
        public TaskRequest(String billNo, String planNo, String bomCode, String warehouseCode, BigDecimal qty, Integer planLineNo, String draftId) {
            this(billNo, planNo, bomCode, warehouseCode, qty, planLineNo, draftId, null);
        }

        public TaskRequest(String billNo, String planNo, String bomCode, String warehouseCode, BigDecimal qty, Integer planLineNo) {
            this(billNo, planNo, bomCode, warehouseCode, qty, planLineNo, null, null);
        }

        public TaskRequest(String billNo, String planNo, String bomCode, String warehouseCode, BigDecimal qty) {
            this(billNo, planNo, bomCode, warehouseCode, qty, null, null, null);
        }
    }

    private String optionalUuid(String value, String label) {
        var normalized = validationService.optionalText(value);
        if (normalized == null) {
            return null;
        }
        try {
            return UUID.fromString(normalized).toString();
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, label + "格式不正确");
        }
    }

}
