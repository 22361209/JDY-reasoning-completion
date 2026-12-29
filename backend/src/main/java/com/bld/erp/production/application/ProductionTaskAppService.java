package com.bld.erp.production.application;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.bld.erp.masterdata.application.FitmentReads;
import com.bld.erp.production.application.BomQuantityPolicy.Fraction;

import java.math.BigDecimal;

import static com.bld.erp.production.application.BomQueryService.usage;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import com.bld.erp.purchase.application.PurchaseRequisitionAppService;
import com.bld.erp.shared.application.LookupService;
import com.bld.erp.shared.application.ProductSnapshotService;
import com.bld.erp.shared.application.ProductSnapshotService.Capability;
import com.bld.erp.shared.application.BillLifecycleService.BillLifecycleTarget;
import com.bld.erp.shared.application.NumberingService;
import com.bld.erp.shared.application.OperationLogCommand;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.ValidationService;
import com.bld.erp.shared.domain.BillStatus;
import com.bld.erp.system.security.CurrentSessionService;
import org.springframework.http.HttpStatus;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductionTaskAppService {
    private final com.bld.erp.system.security.CurrentPermissionService permissions;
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
        com.bld.erp.system.security.CurrentPermissionService permissions) {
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
                    issue_method, issue_strategy, issue_warehouse_id, issue_warehouse_code, fixed_loss_qty,
                    loss_rate, child_bom_id, child_bom_code_snapshot, child_bom_version_no,
                    line_remark, qty_numerator, qty_denominator
                )
                VALUES (?::uuid, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?)
                """,
                bomId,
                lineNo,
                materialId,
                unitQty,
                productQty,
                materialQty,
                unitQty,
                line.policy().label,line.policy().name(),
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
            where p.code=? and p.enabled and (p.is_produce or p.is_subcontract) and p.audit_status='AUDITED'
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
        var materials = jdbcTemplate.queryForList(
            "SELECT DISTINCT material_id::text AS id FROM prod_bom_line WHERE bom_id = ?::uuid ORDER BY id", bomId);
        var ids = new java.util.ArrayList<String>();
        ids.add(productId);
        materials.forEach(row -> ids.add((String)row.get("id")));
        productSnapshotService.lockReferences(ids, id -> id, id -> null);
        productSnapshotService.resolveForReference(productId, null, "BOM母件", Capability.BOM_PARENT);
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
            WHERE l.bom_id=?::uuid AND l.issue_strategy='ISSUE' AND w.id IS NULL ORDER BY l.line_no LIMIT 1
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
                   l.issue_strategy AS "issueStrategy", l.issue_method AS "issueMethod",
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
                   line.issue_strategy AS "issueStrategy", line.issue_method AS "issueMethod",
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
            ProductionIssuePolicy.display(line.get("issueStrategy"),line.get("issueMethod")),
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
            requireProduce ? Capability.BOM_PARENT : Capability.INVENTORY);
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
              AND (? = FALSE OR is_produce OR is_subcontract)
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
        var result = new LinkedHashMap<String, Object>(com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"production_plan",headers.get(0)));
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
        requireStandardPlan(planNo);
        TenantContext.requireTenant();
        productSnapshotService.requireForBill(new BillLifecycleTarget("production_plan", "production_plan_line",
            "plan_id", "PRODUCTION", "production_plan"), validationService.required(planNo, "生产计划单号"), Capability.BOM_PARENT);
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
        throw ProductionConfirmationService.retired();
    }

    @TenantTransactional
    public Map<String,Object> createTask(TaskRequest request) {
        if (request.billNo()==null || request.billNo().isBlank()) throw ProductionConfirmationService.retired();
        var changed=jdbcTemplate.update("""
            UPDATE production_task t SET product_line_remark_snapshot=?,updated_at=now()
            WHERE t.bill_no=? AND t.status='DRAFT' AND t.qty=? AND t.bom_code_snapshot=?
              AND (?::text IS NULL OR t.id::text=lower(trim(?)))
              AND EXISTS (SELECT FROM md_warehouse w WHERE w.id=t.warehouse_id AND w.code=?)
              AND (SELECT p.bill_no FROM production_plan p WHERE p.id=t.plan_id) IS NOT DISTINCT FROM ?::text
              AND (?::int IS NULL OR EXISTS (SELECT FROM production_plan_line l WHERE l.id=t.plan_line_id AND l.line_no=?))
            """,request.productLineRemark(),request.billNo().strip(),request.qty(),request.bomCode(),request.draftId(),
            request.draftId(),request.warehouseCode(),validationService.optionalText(request.planNo()),request.planLineNo(),request.planLineNo());
        if (changed!=1) throw ProductionConfirmationService.retired();
        return taskDetail(request.billNo().strip());
    }

    Map<String,Object> replenish(String number,UUID line,BigDecimal qty,String reason) {
        var rows=jdbcTemplate.queryForList("""
            SELECT owner.managed,c.id AS "completionId",l.scrap_qty,t.plan_id AS "planId",t.plan_line_id AS "planLineId",
                t.bom_id AS "bomId",t.bom_code_snapshot AS "bomCode",t.bom_version_no AS "bomVersionNo",
                t.product_id AS "productId",t.product_code_snapshot AS "productCode",t.product_name_snapshot AS "productName",
                t.product_unit_snapshot AS unit,t.product_spec_snapshot AS spec,t.net_weight_snapshot AS "netWeight",
                t.gross_weight_snapshot AS "grossWeight",t.department_code AS "departmentCode",t.warehouse_id AS "warehouseId",
                t.due_date,t.bom_path AS "bomPath"
            FROM production_completion c JOIN production_completion_line l ON c.id=l.completion_id
            JOIN production_task t ON c.task_id=t.id JOIN prod_bom b ON b.id=t.bom_id AND b.product_id=t.product_id
            JOIN production_task_parent_line owner ON owner.id=t.id
            LEFT JOIN production_plan_line pl ON pl.id=t.plan_line_id AND pl.plan_id=t.plan_id
            LEFT JOIN production_plan p ON p.id=pl.plan_id
            JOIN md_warehouse w ON w.id=t.warehouse_id AND w.enabled AND w.audit_status='AUDITED'
            JOIN md_production_department d ON d.code=t.department_code AND d.enabled AND d.audit_status='AUDITED'
            WHERE ((owner.managed AND t.plan_id IS NULL AND t.plan_line_id IS NULL)
                OR (pl.line_close_status='OPEN' AND pl.line_frozen_status='NORMAL'
                    AND p.status='AUDITED' AND p.close_status='OPEN' AND p.frozen_status='NORMAL'))
              AND c.bill_no=? AND l.id=? AND l.product_id=t.product_id AND c.status='AUDITED'
              AND c.red_source_bill_id IS NULL AND c.close_status='OPEN' AND c.frozen_status='NORMAL'
              AND l.is_final_scrap_output AND l.scrap_qty>0 AND l.rework_pending_qty=0
              AND NOT EXISTS(SELECT FROM production_completion r WHERE r.red_source_bill_id=c.id AND r.status<>'VOID')
              AND t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
              AND t.policy_version>=2 AND t.bom_version_no=b.version_no AND b.enabled AND b.audit_status='AUDITED'
              AND t.bom_revision=%s
            FOR UPDATE OF l
            """.formatted(BomIntegrity.REVISION),number,line);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,"请核对已审终废来源、生产任务及配方版本");
        var source=new LinkedHashMap<>(rows.getFirst());
        var used=jdbcTemplate.queryForObject("""
            SELECT coalesce(sum(qty),0) FROM production_task WHERE source_scrap_completion_line_id=? AND status<>'VOID'
            """,BigDecimal.class,line);
        if (used.add(qty).compareTo((BigDecimal)source.get("scrap_qty"))>0)
            throw new ResponseStatusException(HttpStatus.CONFLICT,"补产数量超过终废可补数量");
        ProductionIssuePolicy.requireTree(jdbcTemplate,source.get("bomId"));
        source.put("sourceKind","SCRAP_REPLENISH");
        source.put("completionLineId",line);
        source.put("taskQty",qty);
        source.put("productLineRemark",reason);
        source.put("exactRelease",BomQuantityPolicy.of(qty));
        var due=(java.sql.Date)source.get("due_date");
        var released=releaseTask(new Release(source,due==null?null:due.toLocalDate()));
        if (Boolean.TRUE.equals(source.get("managed")))
            jdbcTemplate.update("UPDATE production_task_parent_line SET managed=true WHERE id=?::uuid",released.get("id"));
        return released;
    }

    record Release(Map<String,Object> values,LocalDate due) {}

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

    // Only manual drafts created by this API may change their parent collection.
    // Signed plan releases and all historic task snapshots retain their original edit policy.
    Map<String,Object> saveParents(String number, List<ProductionParents.Draft> lines) {
        var old=ProductionParents.rows(jdbcTemplate,number);
        UUID document=old.isEmpty()?null:old.getFirst().id();
        ProductionParents.verifyDraftMaterials(jdbcTemplate,document,lines);
        var original=document;
        var header=document==null?null:jdbcTemplate.queryForMap(
            "SELECT version,operator_name_snapshot,operator_snapshot_origin,created_at,document_maker FROM production_task WHERE id=?",document);
        if (!number.isEmpty()) {
            if (old.isEmpty()) throw ProductionParents.conflict();
            if (jdbcTemplate.queryForObject("""
                SELECT EXISTS(SELECT FROM production_task_parent_line l JOIN production_task t ON t.id=l.id
                    WHERE l.task_id=? AND (NOT l.managed OR t.source_kind<>'MANUAL' OR t.status<>'DRAFT' OR t.close_status<>'OPEN' OR t.frozen_status<>'NORMAL'
                    OR EXISTS(SELECT FROM production_material_issue WHERE task_id=l.id)
                    OR EXISTS(SELECT FROM production_completion WHERE task_id=l.id)
                    OR EXISTS(SELECT FROM purchase_requisition_line WHERE source_task_id=l.id)
                    OR EXISTS(SELECT FROM production_task_material_snapshot WHERE task_id=l.id AND
                         (issued_qty<>0 OR reconciled_qty<>0 OR line_close_status<>'OPEN' OR line_frozen_status<>'NORMAL'))))
                """,Boolean.class,document)) throw ProductionParents.conflict();
            // Validate identities before detaching any execution. Only unposted manual drafts get here.
            var keys=new java.util.HashSet<UUID>();
            for (var line:lines) if (line.parentLineId()!=null &&
                    (!keys.add(line.parentLineId()) || old.stream().noneMatch(r->r.id().equals(line.parentLineId()))))
                throw ProductionParents.conflict();
            // Temporarily make each execution its own root so both unique keys remain valid
            // during permutations, including promotion of a different first execution.
            jdbcTemplate.update("""
                UPDATE production_task SET bill_no='~'||id::text
                WHERE id IN (SELECT id FROM production_task_parent_line WHERE task_id=?)
                """,document);
            jdbcTemplate.update("""
                UPDATE production_task_parent_line SET task_id=id,line_no=1 WHERE task_id=? AND id<>task_id
                """,document);
            for (var previous:old) if (!keys.contains(previous.id())) {
                var id=previous.id();
                jdbcTemplate.update("DELETE FROM production_task_material_snapshot WHERE task_id=?",id);
                jdbcTemplate.update("DELETE FROM production_task WHERE id=?",id);
            }
        }
        int count=0;
        for (int i=0;i<lines.size();i++) {
            var line=lines.get(i);
            var qty=line.plannedQty();
            if (qty==null || qty.signum()<=0 || qty.scale()>4 || qty.precision()-qty.scale()>14)
                throw ProductionParents.bad();
            if (line.plannedStart()!=null && line.dueDate()!=null && line.plannedStart().isAfter(line.dueDate()))
                throw ProductionParents.bad();
            if (line.remark()!=null && line.remark().length()>500) throw ProductionParents.bad();
            var bom=resolveCurrentBomForPlan(null,line.productCode(),line.bomCode(),true);
            var bomId=bom.get("id").toString();
            if (line.expectedBomId()!=null && !line.expectedBomId().equals(bomId)
                    || line.expectedBomVersion()!=null && !line.expectedBomVersion().equals(bom.get("bomVersionNo"))
                    || line.expectedBomRevision()!=null && !line.expectedBomRevision().equals(bom.get("revision")))
                throw ProductionParents.conflict();
            int n=jdbcTemplate.queryForObject("SELECT count(*) FROM prod_bom_line WHERE bom_id=?::uuid",Integer.class,bomId);
            count+=n;
            if (!com.bld.erp.production.multiparent.MultiParentTaskEngine.validSize(lines.size(),n,count)) throw ProductionParents.bad();
            ProductionIssuePolicy.requireTree(jdbcTemplate,bomId);
            var warehouse=resolveWarehouseId(line.warehouseCode(),(String)bom.get("defaultWarehouseId"));
            var department=resolveDepartmentCode(line.departmentCode(),(String)bom.get("defaultWorkshopCode"));
            var exact=BomQuantityPolicy.of(qty);
            UUID id;
            String execution=i==0 ? (old.isEmpty()?null:number) : number+"~"+(i+1);
            if (line.parentLineId()!=null) {
                if (old.isEmpty()) throw ProductionParents.conflict();
                id=line.parentLineId();
                jdbcTemplate.update("UPDATE production_task SET bill_no=? WHERE id=?",execution,id);
                productSnapshotService.resolveForReference(bom.get("productId").toString(),null,"生产母件",Capability.PRODUCE);
                jdbcTemplate.update("""
                    UPDATE production_task SET product_id=?::uuid,bom_id=?::uuid,warehouse_id=?::uuid,
                        product_code_snapshot=?,product_name_snapshot=?,product_spec_snapshot=?,department_code=?,
                        product_line_remark_snapshot=?,qty=?,due_date=?,product_unit_snapshot=?,
                        net_weight_snapshot=?,gross_weight_snapshot=?,updated_at=now() WHERE id=?
                    """,bom.get("productId"),bomId,warehouse,bom.get("productCode"),bom.get("productName"),bom.get("spec"),
                        department,line.remark(),qty,line.dueDate(),bom.get("unit"),bom.get("netWeight"),bom.get("grossWeight"),id);
                ProductionSnapshots.capture(jdbcTemplate,"production_task",id,false);
                rebuildTaskMaterialSnapshot(id.toString(),exact);
            } else {
                var source=new LinkedHashMap<>(bom);
                source.put("bomId",bomId);
                source.put("warehouseId",warehouse);
                source.put("departmentCode",department);
                source.put("taskQty",qty);
                source.put("productLineRemark",line.remark());
                source.put("exactRelease",exact);
                var result=releaseTask(new Release(source,line.dueDate()),execution);
                id=UUID.fromString(result.get("id").toString());
                if (i==0) number=result.get("billNo").toString();
            }
            if (i==0) {
                document=id;
                if (header!=null && !id.equals(original))
                    jdbcTemplate.update("""
                        UPDATE production_task SET version=?,operator_name_snapshot=?,operator_snapshot_origin=?,created_at=?,document_maker=?
                        WHERE id=?
                        """,header.get("version"),header.get("operator_name_snapshot"),header.get("operator_snapshot_origin"),
                        header.get("created_at"),header.get("document_maker"),id);
            }
            jdbcTemplate.update("""
                UPDATE production_task_parent_line SET task_id=?,line_no=?,planned_start=?,managed=true WHERE id=?
                """,document,i+1,line.plannedStart(),id);
            ProductionSnapshots.capture(jdbcTemplate,"production_task",id,true);
            if (line.materials()!=null) {
                var expected=jdbcTemplate.queryForList("""
                    SELECT line_no,product_code_snapshot,required_qty FROM production_task_material_snapshot
                    WHERE parent_line_id=? ORDER BY line_no
                    """,id);
                if (line.materials().size()!=expected.size()) throw ProductionParents.conflict();
                for (int j=0;j<expected.size();j++) {
                    var item=line.materials().get(j);
                    var frozen=expected.get(j);
                    if (item==null || !frozen.get("line_no").equals(item.lineNo())
                        || !java.util.Objects.equals(frozen.get("product_code_snapshot"),item.productCode())
                        || item.requiredQty()==null || item.requiredQty().compareTo((BigDecimal)frozen.get("required_qty"))!=0)
                        throw ProductionParents.conflict();
                }
            }
        }
        return Map.of("billNo",number,"id",document,"status","DRAFT");
    }

    @TenantTransactional(propagation=org.springframework.transaction.annotation.Propagation.MANDATORY)
    Map<String,Object> releaseTask(Release command) {
        return releaseTask(command,null);
    }

    private Map<String,Object> releaseTask(Release command,String executionNo) {
        var source=command.values();
        productSnapshotService.resolveForReference(String.valueOf(source.get("productId")), null, "生产母件", Capability.PRODUCE);
        var billNo = executionNo==null ? numberingService.nextBillNo("productionTask") : executionNo;
        var sourceKind = String.valueOf(source.getOrDefault("sourceKind", source.get("planId") == null ? "MANUAL" : "PLAN_ROOT"));
        var sourceLevel = source.get("sourceLevel") instanceof Number value ? value.intValue() : 0;
        var rows = jdbcTemplate.queryForList("""
            INSERT INTO production_task (
                id, bill_no, plan_id, plan_line_id, bom_id, product_id,
                product_code_snapshot, product_name_snapshot, product_spec_snapshot,
                product_unit_snapshot, net_weight_snapshot, gross_weight_snapshot,
                product_line_remark_snapshot,
                warehouse_id, department_code, bom_code_snapshot, bom_version_no,
                qty, status, source_kind, parent_task_id, root_task_id,
                source_bom_line_id, source_level, bom_path, policy_version, source_scrap_completion_id, source_scrap_completion_line_id
            )
            VALUES (gen_random_uuid(), ?, ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, ?, ?, ?, ?, ?::uuid, ?, ?, ?, ?, ?, ?, ?::uuid, ?::uuid, ?::uuid, ?, ?, 2, ?::uuid, ?::uuid)
            ON CONFLICT (bill_no) DO NOTHING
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
            source.get("bomPath"),source.get("completionId"),source.get("completionLineId")
        );
        if (rows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "生产任务已变化或不可编辑，请刷新后重试；多层 BOM 子任务不可直接改写来源");
        }
        var taskId = String.valueOf(rows.get(0).get("id"));
        // V69 intentionally captures the current product attributes in its
        // BEFORE INSERT trigger. A production task, however, must inherit the
        // already-frozen plan/BOM source attributes. Apply that lineage in the
        // same transaction after INSERT; the V69 UPDATE branch preserves
        // explicit non-blank snapshot values.
        jdbcTemplate.update("""
            UPDATE production_task
            SET due_date=?,product_unit_snapshot = ?,
                net_weight_snapshot = ?,
                gross_weight_snapshot = ?
            WHERE id = ?::uuid
            """,
            command.due(),source.get("unit"),
            source.get("netWeight"),
            source.get("grossWeight"),
            taskId
        );
        var rootTaskId = source.get("rootTaskId") == null ? taskId : String.valueOf(source.get("rootTaskId"));
        if (source.get("rootTaskId") == null) {
            jdbcTemplate.update("UPDATE production_task SET root_task_id = ?::uuid WHERE id = ?::uuid", taskId, taskId);
        }
        rebuildTaskMaterialSnapshot(taskId,(Fraction)source.get("exactRelease"));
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
            SELECT t.id::text AS id, t.version, %s, %s
                   {display:t.operator_name_snapshot} AS "ownerName",
                   {display:t.auditor_name_snapshot} AS "auditorName",
                   t.bill_no AS "billNo",
                   t.plan_id::text AS "planId",
                   t.plan_line_id::text AS "planLineId",
                   COALESCE(pl.bill_no, '') AS "planNo",
                   plan_line.line_no AS "planLineNo",
                   t.source_kind AS "sourceKind",t.completed_qty<t.qty AS "shortOutput",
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
            FROM production_task t %s
            LEFT JOIN production_plan pl ON pl.id = t.plan_id
            LEFT JOIN production_plan_line plan_line ON plan_line.id = t.plan_line_id
            LEFT JOIN production_task parent ON parent.id = t.parent_task_id
            LEFT JOIN production_task root ON root.id = t.root_task_id
            WHERE t.bill_no = ?
            """).formatted(ProductionMaterialQuantityService.outputSql("t"),
                permissions.hasPermission("production.document.read")
                    ? "(SELECT bill_no FROM production_completion WHERE id=t.source_scrap_completion_id) AS \"sourceScrapCompletionBillNo\","
                    : "", ProductionMaterialQuantityService.outputJoin("t")), validationService.required(taskNo, "生产任务单号"));
        if (taskRows.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "生产任务单不存在");
        }
        var task = com.bld.erp.shared.application.DocumentHeader.enrich(jdbcTemplate,"production_task",taskRows.get(0));
        var quantityChangeBlockers = taskQuantityBlockers(task);
        task.put("quantityChangeBlocked", !quantityChangeBlockers.isEmpty());
        task.put("quantityChangeBlockers", quantityChangeBlockers);
        var productRows = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT t.product_id::text AS "productId", {display:t.product_code_snapshot} AS "productCode",
                   {display:t.product_name_snapshot} AS "productName",
                   {display:t.product_spec_snapshot} AS spec,
                   {display:t.product_unit_snapshot} AS unit,
                   COALESCE(t.warehouse_code_snapshot,'') AS "warehouseCode",
                   {display:t.warehouse_name_snapshot} AS "warehouseName",
                   {current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   t.bom_id::text AS "bomId", t.bom_revision AS "bomRevision",
                   t.qty::text AS "taskQty",
                   ?::text AS "remainingQty",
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
            """), task.get("reportableRemaining"),task.get("id"));
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT s.issue_strategy AS "issueStrategy",s.issue_method_snapshot AS "issueMethod",s.line_no AS "lineNo",
                   s.line_no AS "sourceLineNo",
                   s.product_id::text AS "productId",
                   {display:s.product_code_snapshot} AS "productCode",
                   {display:s.product_name_snapshot} AS "productName",
                   {display:s.product_spec_snapshot} AS spec,
                   {display:s.product_unit_snapshot} AS unit,
                   trim_scale(s.net_weight_snapshot)::text AS "netWeight",
                   trim_scale(s.gross_weight_snapshot)::text AS "grossWeight",
                   s.issue_warehouse_code_snapshot AS "warehouseCode",
                   CASE WHEN s.issue_warehouse_id IS NULL THEN '未指定发料仓' ELSE {display:s.issue_warehouse_name_snapshot} END AS "warehouseName",
                   {current:w.name:currentWarehouseName},{current:p.name:currentProductName},
                   s.required_qty AS qty,
                   metrics.unissued AS "remainingQty",
                   CASE WHEN s.issue_strategy='ISSUE' THEN trim_scale(metrics.unissued)::text END AS "netUnissued", trim_scale(losses.loss)::text AS "loss",
                   CASE WHEN s.issue_strategy='ISSUE' THEN trim_scale(metrics.shortage)::text END AS "lossShortage", trim_scale(metrics.surplus)::text AS "unreconciled",
                   s.issued_qty AS "issuedQty",
                   COALESCE(s.line_remark_snapshot, '') AS "lineRemark",
                   COALESCE(stock.qty_on_hand, 0) AS "stockOnHand",
                   COALESCE(stock.qty_reserved, 0) AS "stockReserved",
                   COALESCE(stock.qty_available, 0) AS "stockAvailable",
                   0 AS "stockInTransit"
            FROM production_task_material_snapshot s %s
            JOIN md_product p ON p.id = s.product_id
            LEFT JOIN md_warehouse w ON w.id = s.issue_warehouse_id
            LEFT JOIN inv_stock_balance stock ON stock.product_id = s.product_id
                 AND stock.warehouse_id = s.issue_warehouse_id
            WHERE s.task_id = ?::uuid
            ORDER BY s.line_no
            """).formatted(ProductionMaterialQuantityService.materialJoin()), task.get("id"));
        var parents=ProductionParents.detail(jdbcTemplate,task.get("id"));
        if (parents.isEmpty()) throw ProductionParents.conflict();
        var progress=com.bld.erp.production.multiparent.MultiParentTaskEngine.progress(parents,
            r->"COMPLETED".equals(r.get("progress")) || "CLOSED".equals(r.get("closeStatus")),
            r->!"IN_PROGRESS".equals(r.get("progress")));
        task.put("progress",progress.name());
        task.put("shortOutput",parents.stream().anyMatch(r->!"COMPLETED".equals(r.get("progress"))));
        return Map.of(
            "action", "DETAIL",
            "parentLines",parents,
            "document", task,
            "productInfo", productRows.isEmpty() ? Map.of() : productRows.get(0),
            "lines", lines
        );
    }

    @TenantTransactional
    public Map<String, Object> createTaskFromPlan(String planNo, TaskRequest request) {
        throw ProductionConfirmationService.retired();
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
        if (!Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_material_snapshot m JOIN production_task t ON t.id=m.task_id
                WHERE t.bill_no=? AND m.issue_strategy='ISSUE' AND m.required_qty>0)
            """,Boolean.class,billNo.strip()))) throw new ResponseStatusException(HttpStatus.CONFLICT,ProductionIssuePolicy.NO_MAIN);
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_task_material_snapshot m JOIN production_task t ON t.id=m.task_id
                WHERE t.bill_no=? AND (m.issue_strategy NOT IN ('ISSUE','COMMON')
                    OR (m.issue_method_snapshot IS NOT NULL AND NOT (
                        (m.issue_strategy='ISSUE' AND btrim(m.issue_method_snapshot) IN ('ISSUE','实领','按单领料'))
                        OR (m.issue_strategy='COMMON' AND btrim(m.issue_method_snapshot) IN ('COMMON','公用辅料'))))))
            """,Boolean.class,billNo.strip()))) throw new ResponseStatusException(HttpStatus.CONFLICT,ProductionIssuePolicy.UNKNOWN);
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

    private Map<String, Object> savePlanDocument(PlanRequest request) {
        String mode=request.planMode()==null ? "STANDARD" : request.planMode();
        var reason=com.bld.erp.shared.application.OperationReason.clean(request.planReason());
        if (!"STANDARD".equals(mode)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"计划模式无效");
        var planNo = numberingService.assignBillNo("productionPlan", request.billNo());
        if (Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_plan p JOIN production_plan_line l ON p.id=l.plan_id
              WHERE p.bill_no=? AND (l.release_plan_snapshot->'releases' IS NOT NULL OR p.plan_mode<>?))
            """,Boolean.class,planNo,mode))) throw new ResponseStatusException(HttpStatus.CONFLICT,"已有释放或计划模式已锁定");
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
                "生产计划母件", Capability.BOM_PARENT);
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
            var deliveryDate = deliveryDate(line,request);
            ProductionIssuePolicy.requireTree(jdbcTemplate,bom.get("id"));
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
            "SELF".equals(sourceType) ? reason : null,planId);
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

    // ProductionWriteCoordinator owns the versioned header and graph locks.
    private static ResponseStatusException deleteDraftConflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "仅可删除未被引用的草稿，请检查状态和下游单据");
    }

    @TenantTransactional
    public Map<String,Object> deletePlanDraft(String no) {
        var plans=jdbcTemplate.queryForList("""
            SELECT p.id FROM production_plan p WHERE bill_no=? AND status='DRAFT'
              AND NOT EXISTS(SELECT FROM production_task WHERE plan_id=p.id)
              AND NOT EXISTS(SELECT FROM purchase_requisition WHERE source_plan_id=p.id)
              AND NOT EXISTS(SELECT FROM purchase_requisition_line l LEFT JOIN production_plan_line pl
                  ON pl.id=l.source_plan_line_id WHERE p.id IN (l.source_plan_id,pl.plan_id))
              FOR UPDATE OF p
            """, UUID.class,no);
        if (plans.size()!=1) throw deleteDraftConflict();
        // V8 protects headers while any owned detail still exists.
        jdbcTemplate.update("DELETE FROM production_plan_line WHERE plan_id=?",plans.getFirst());
        if (jdbcTemplate.update("DELETE FROM production_plan WHERE id=? AND status='DRAFT'",plans.getFirst())!=1)
            throw deleteDraftConflict();
        return Map.of("billNo",no,"deleted",true);
    }

    @TenantTransactional
    public Map<String,Object> deleteTaskDraft(String no) {
        var rows=ProductionParents.rows(jdbcTemplate,no);
        if (rows.isEmpty()) throw deleteDraftConflict();
        // The header trigger requires removal of its other owned parent rows first.
        for (var row:rows) {
            var task=jdbcTemplate.queryForList("SELECT id FROM production_task WHERE id=? AND status='DRAFT' FOR UPDATE",row.id());
            if (task.isEmpty() || Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
                SELECT EXISTS(SELECT FROM production_task WHERE id<>? AND (parent_task_id=? OR root_task_id=?)
                    UNION ALL SELECT FROM purchase_requisition_line WHERE source_task_id=?
                    UNION ALL SELECT FROM production_material_issue WHERE task_id=?
                    UNION ALL SELECT FROM production_completion WHERE task_id=?)
                """,Boolean.class,row.id(),row.id(),row.id(),row.id(),row.id(),row.id()))) throw deleteDraftConflict();
        }
        for (var row:rows) {
            ProductionConfirmationService.cancel(jdbcTemplate,row.id());
            jdbcTemplate.update("DELETE FROM production_task_material_snapshot WHERE task_id=?",row.id());
            jdbcTemplate.update("UPDATE production_completion SET version=version+1 WHERE id=(SELECT source_scrap_completion_id FROM production_task WHERE id=?)",row.id());
            if (!row.number().equals(no) && jdbcTemplate.update("DELETE FROM production_task WHERE id=? AND status='DRAFT'",row.id())!=1)
                throw deleteDraftConflict();
        }
        if (jdbcTemplate.update("DELETE FROM production_task WHERE bill_no=? AND status='DRAFT'",no)!=1)
            throw deleteDraftConflict();
        return Map.of("billNo",no,"deleted",true);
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

    void requireStandardPlan(String no) {
        if (!Boolean.TRUE.equals(jdbcTemplate.queryForObject("""
            SELECT EXISTS(SELECT FROM production_plan WHERE bill_no=? AND plan_mode='STANDARD')
            """,Boolean.class,no.strip()))) throw new ResponseStatusException(HttpStatus.CONFLICT,"计划不可用");
        for (var bom:jdbcTemplate.queryForList("""
            SELECT DISTINCT l.bom_id FROM production_plan_line l JOIN production_plan p ON p.id=l.plan_id
            WHERE p.bill_no=?
            """,UUID.class,no.strip())) ProductionIssuePolicy.requireTree(jdbcTemplate,bom);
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
                  AND (p.is_produce OR p.is_subcontract)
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
                  AND (p.is_produce OR p.is_subcontract)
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
              AND (p.is_produce OR p.is_subcontract)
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
            // Historical codes remain reserved even after deactivation. Only fall back to a
            // name when there is no exact code in the same snapshot.
            record Workshop(String code, boolean usable) {}
            var matches = jdbcTemplate.query("""
                SELECT code, enabled AND audit_status='AUDITED' AS usable
                FROM md_production_department
                WHERE code=? OR (name=? AND enabled AND audit_status='AUDITED'
                    AND NOT EXISTS (SELECT 1 FROM md_production_department WHERE code=?))
                ORDER BY id LIMIT 2 FOR SHARE
                """, (rs, i) -> new Workshop(rs.getString("code"), rs.getBoolean("usable")),
                departmentCode, departmentCode, departmentCode);
            if (matches.isEmpty() || !matches.getFirst().usable()) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产车间不存在、未审核或已禁用，请选择已审核启用的车间");
            }
            if (matches.size()>1) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "生产车间名称重名，请选择或填写车间编码");
            }
            return matches.getFirst().code();
        }
        if (defaultWorkshopCode != null) {
            lookupService.lookupEnabledId("md_production_department", defaultWorkshopCode, "生产部门");
        }
        return defaultWorkshopCode;
    }

    static LocalDate deliveryDate(PlanLineRequest line,PlanRequest header) {
        String date=line.planDeliveryDate();
        return parseOptionalDate(date==null || date.isBlank()?header.planDeliveryDate():date);
    }

    static LocalDate parseOptionalDate(String value) {
        try { return value==null || value.isBlank()?null:LocalDate.parse(value.strip()); }
        catch (java.time.format.DateTimeParseException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"交期格式无效");
        }
    }

    private static Fraction required(BomQuantityPolicy.Usage basis, Fraction parent, Map<String,Object> line) {
        try {
            return basis.required(parent, (BigDecimal) line.get("lossRate"), (BigDecimal) line.get("fixedLossQty"));
        } catch (BomQuantityPolicy.InvalidQuantity ex) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,ex.getMessage());
        }
    }

    // New tasks use quantity policy 2. Only newly inserted IDs reach this boundary.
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
                line.get("bom_version_no"), line.get("unitQty"), ProductionNetting.executable(required),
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

    public record BomRequest(String id, String expectedRevision, String code, String productCode, @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty, String bomCategory, String remark, List<BomLineRequest> lines) {

    }

    public record BomAuditRequest(String expectedRevision, Boolean confirmNewVersion, String latestBomCode, String latestVersionNo) {
    }

    public record BomLineRequest(
        String materialCode,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal productQty,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal materialQty,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal unitQty,
        String issueMethod,
        String issueWarehouseCode,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal fixedLossQty,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal lossRate,
        String childBomCode,
        String lineRemark,
        String childBomId,
        @com.fasterxml.jackson.annotation.JsonAlias("expectedChildBomVersion") Integer childBomVersionNo,
        @com.fasterxml.jackson.annotation.JsonAlias("numerator") BigDecimal qtyNumerator,
        @com.fasterxml.jackson.annotation.JsonAlias("denominator") BigDecimal qtyDenominator,
        String issueStrategy
    ) {
        ProductionIssuePolicy policy() { return ProductionIssuePolicy.resolve(issueStrategy,issueMethod); }
        public BomLineRequest(String materialCode, BigDecimal qty, BigDecimal productQty, BigDecimal materialQty,
                BigDecimal unitQty, String issueMethod, String issueWarehouseCode, BigDecimal fixedLossQty,
                BigDecimal lossRate, String childBomCode, String lineRemark, String childBomId, Integer childBomVersionNo,
                BigDecimal numerator, BigDecimal denominator) {
            this(materialCode,qty,productQty,materialQty,unitQty,issueMethod,issueWarehouseCode,fixedLossQty,
                lossRate,childBomCode,lineRemark,childBomId,childBomVersionNo,numerator,denominator,null);
        }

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
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,
        String sourceType,
        String departmentCode,
        String planDeliveryDate,
        List<PlanLineRequest> lines, String planReason,String planMode
    ) {
        public PlanRequest(String no,String product,String bom,String warehouse,BigDecimal qty,String source,
                String department,String date,List<PlanLineRequest> lines) {
            this(no,product,bom,warehouse,qty,source,department,date,lines,null,null);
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
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,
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
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,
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


}
