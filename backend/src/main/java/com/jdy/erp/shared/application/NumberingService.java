package com.jdy.erp.shared.application;

import java.math.BigInteger;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import com.fasterxml.jackson.databind.JsonNode;
import com.jdy.erp.system.tenant.TenantDataScopeService;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class NumberingService {
    private static final int DEFAULT_SEQUENCE_WIDTH = 6;
    private static final List<NumberingRule> RULE_REGISTRY = List.of(
        new NumberingRule("salesOrder", "XSDD", "sales_order", "销售订单"),
        new NumberingRule("salesQuote", "XSBJ", "sales_quote", "销售报价单"),
        new NumberingRule("deliveryNotice", "FHTZD", "delivery_notice", "发货通知单"),
        new NumberingRule("salesOut", "XSCKD", "sales_out", "销售出库单"),
        new NumberingRule("salesReturn", "XSTH", "sales_return", "销售退货单"),
        new NumberingRule("purchaseOrder", "CGDD", "purchase_order", "采购订单"),
        new NumberingRule("purchaseRequisition", "CGSQ", "purchase_requisition", "采购申请单"),
        new NumberingRule("purchasePlan", "CGJH", "purchase_plan", "采购计划单"),
        new NumberingRule("purchaseIn", "CGRK", "purchase_in", "采购入库单"),
        new NumberingRule("cashTransfer", "ZJZZ", "cash_transfer", "资金转账单"),
        new NumberingRule("purchaseReturn", "CGTH", "purchase_return", "采购退货单"),
        new NumberingRule("materialIssue", "SOUT", "production_material_issue", "生产领料单"),
        new NumberingRule("materialReturn", "SCTL", "production_material_return", "生产退料单"),
        new NumberingRule("materialScrap", "CLBF", "production_material_scrap", "材料报废单"),
        new NumberingRule("productIn", "SCRK", "production_completion", "产品入库单"),
        new NumberingRule("otherStockIn", "QTRK", "other_stock_in", "其他入库单"),
        new NumberingRule("otherStockOut", "QTCK", "other_stock_out", "其他出库单"),
        new NumberingRule("stockTransfer", "ZJDB", "stock_transfer", "调拨单"),
        new NumberingRule("stockCount", "PD", "stock_count", "盘点单"),
        new NumberingRule("stockCountGain", "PY", "stock_count_gain", "盘盈单"),
        new NumberingRule("stockCountLoss", "PK", "stock_count_loss", "盘亏单"),
        new NumberingRule("bom", "BOM", "prod_bom", "物料清单（BOM）"),
        new NumberingRule("productionPlan", "SCJH", "production_plan", "生产计划"),
        new NumberingRule("productionTask", "SCRW", "production_task", "生产任务单"),
        new NumberingRule("outsourcingWorkOrder", "WWJG", "outsourcing_work_order", "委外加工单"),
        new NumberingRule("outsourcingMaterialReturn", "WWTL", "outsourcing_material_return", "委外毛坯退料"),
        new NumberingRule("outsourcingPoolScrap", "WWHX", "outsourcing_pool_scrap", "对账报废核销"),
        new NumberingRule("outsourcingIssue", "WWFL", "outsourcing_material_issue", "委外发料单"),
        new NumberingRule("outsourcingReceipt", "WWRK", "outsourcing_receipt", "委外产品入库单"),
        new NumberingRule("outsourcingReturn", "WWTH", "outsourcing_return", "委外产品退货单"),
        new NumberingRule("outsourcingScrap", "WWBF", "outsourcing_scrap", "委外产品报废单")
    );
    private static final Map<String, NumberingRule> RULES_BY_TYPE = registryByType();

    private final JdbcTemplate jdbcTemplate;
    private final ValidationService validationService;
    private final TenantDataScopeService tenantDataScopeService;
    private final OperationLogService operationLogService;

    public NumberingService(
        JdbcTemplate jdbcTemplate,
        ValidationService validationService,
        TenantDataScopeService tenantDataScopeService,
        OperationLogService operationLogService
    ) {
        this.jdbcTemplate = jdbcTemplate;
        this.validationService = validationService;
        this.tenantDataScopeService = tenantDataScopeService;
        this.operationLogService = operationLogService;
    }

    @Transactional
    public String nextBillNo(String documentType) {
        // A shared schema cannot attribute old numbers to an owner. Fail before
        // reading history, even for ordinary types whose next number would leak it.
        TenantDataScopeService.requireExclusiveSchema(jdbcTemplate);
        var rule = ruleFor(documentType);
        var accountSetId = numberingScopeId();
        if ("bom".equals(documentType)) {
            lockPrefixes(accountSetId);
            if (!Boolean.TRUE.equals(jdbcTemplate.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM document_number_sequence WHERE account_set_id=?::uuid AND document_type='bom')",
                    Boolean.class, accountSetId))) {
                checkPrefix(accountSetId, documentType, rule.prefix(), DEFAULT_SEQUENCE_WIDTH);
            }
        }
        ensureRuleRow(accountSetId, rule);
        var persisted = lockedRule(accountSetId, documentType);
        if (poolType(documentType) || "bom".equals(documentType)) {
            checkPrefix(accountSetId, documentType, persisted.prefix(), persisted.width());
        }
        if (!persisted.enabled()) {
            throw conflict("当前单据编号规则已禁用，不能生成新编号");
        }
        var documentHighWater = currentMaxSequence(rule, persisted.prefix(), persisted.width());
        var safeHighWater = Math.max(persisted.lastNumber(), Math.max(documentHighWater,
            crossTypeHighWater(rule, persisted.prefix(), persisted.width())));
        var maximum = maximumForWidth(persisted.width());
        if (safeHighWater >= maximum) {
            throw conflict("当前单据编号已达到 " + persisted.width() + " 位流水上限，请先调整规则");
        }
        var next = safeHighWater + 1;
        jdbcTemplate.update("""
            UPDATE document_number_sequence
            SET last_number = ?,
                version = version + 1,
                updated_at = now()
            WHERE id = ?::uuid
            """, next, persisted.id().toString());
        return persisted.prefix() + String.format(Locale.ROOT, "%0" + persisted.width() + "d", next);
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listRules() {
        var accountSetId = numberingScopeId();
        var persisted = new LinkedHashMap<String, RuleRow>();
        jdbcTemplate.query("""
            SELECT id::text,
                   document_type,
                   prefix,
                   last_number,
                   width,
                   enabled,
                   version,
                   to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at
            FROM document_number_sequence
            WHERE account_set_id = ?::uuid
            """, resultSet -> {
                var type = resultSet.getString("document_type");
                if (RULES_BY_TYPE.containsKey(type)) {
                    persisted.put(type, ruleRow(resultSet));
                }
            }, accountSetId);

        boolean exclusive=TenantDataScopeService.hasExclusiveSchema(jdbcTemplate);
        return RULE_REGISTRY.stream().filter(r -> exclusive || !requiresExclusiveRead(r)).map(rule -> {
            var row = persisted.get(rule.documentType());
            if (row != null) {
                return ruleResponse(rule, row);
            }
            var defaultHighWater = exclusive ? currentMaxSequence(rule, rule.prefix(), DEFAULT_SEQUENCE_WIDTH) : 0;
            return ruleResponse(rule, new RuleRow(
                null,
                rule.documentType(),
                rule.prefix(),
                defaultHighWater,
                DEFAULT_SEQUENCE_WIDTH,
                true,
                0,
                ""
            ));
        }).toList();
    }

    @Transactional
    public Map<String, Object> saveRule(
        String documentType,
        String prefix,
        Integer width,
        JsonNode lastNumber,
        Boolean enabled,
        JsonNode version
    ) {
        return saveRuleInternal(
            documentType,
            prefix,
            requiredWidth(width),
            strictNonNegativeLong(lastNumber, "当前流水"),
            requiredEnabled(enabled),
            strictNonNegativeLong(version, "version")
        );
    }

    @Transactional
    public String assignBillNo(String documentType, String requestedBillNo) {
        var requested = validationService.optionalText(requestedBillNo);
        if (requested == null) {
            return nextBillNo(documentType);
        }
        var rule = ruleFor(documentType);
        if (requiresExclusiveRead(rule)) TenantDataScopeService.requireExclusiveSchema(jdbcTemplate);
        if ("bom".equals(documentType)) throw conflict("BOM 编码由系统自动生成");
        var statuses = jdbcTemplate.queryForList(
            "SELECT status FROM " + rule.tableName() + " WHERE bill_no = ?",
            String.class,
            requested
        );
        if (statuses.isEmpty()) {
            throw conflict("单据编号只能由系统自动生成，不能手工指定");
        }
        if (!"DRAFT".equals(statuses.getFirst())) {
            throw conflict("只有草稿单据可以保存覆盖，已审核或已进入生命周期的单据不能通过保存修改");
        }
        return requested;
    }

    private Map<String, Object> saveRuleInternal(
        String documentType,
        String prefix,
        int width,
        long lastNumber,
        boolean enabled,
        long expectedVersion
    ) {
        var rule = ruleFor(documentType);
        TenantDataScopeService.requireExclusiveSchema(jdbcTemplate);
        var normalizedPrefix = validationService.required(prefix, "编号前缀");
        if (!normalizedPrefix.matches("[A-Za-z0-9_-]{1,24}")) {
            throw badRequest("编号前缀只能使用 1-24 位字母、数字、下划线或短横线");
        }
        var maximum = maximumForWidth(width);
        if (lastNumber > maximum) {
            throw badRequest("当前流水不能超过 " + width + " 位流水上限 " + maximum);
        }

        var accountSetId = numberingScopeId();
        lockPrefixes(accountSetId);
        checkPrefix(accountSetId, documentType, normalizedPrefix, width);
        // The first explicit configuration must be able to replace a conflicting virtual default.
        ensureRuleRow(accountSetId, rule);
        var before = lockedRule(accountSetId, documentType);
        if (before.version() != expectedVersion) {
            throw conflict("编号规则已被其他操作修改，请保留当前输入并重新核对后保存");
        }

        var currentDocumentHighWater = currentMaxSequence(rule, before.prefix(), before.width());
        var requestedDocumentHighWater = Math.max(currentMaxSequence(rule, normalizedPrefix, width),
            crossTypeHighWater(rule, normalizedPrefix, width));
        var safeMinimum = Math.max(before.lastNumber(), Math.max(currentDocumentHighWater, requestedDocumentHighWater));
        if (lastNumber < safeMinimum) {
            throw conflict("当前流水不能回退，至少应为 " + safeMinimum);
        }

        var rows = jdbcTemplate.query("""
            UPDATE document_number_sequence
            SET prefix = ?,
                last_number = ?,
                width = ?,
                description = ?,
                enabled = ?,
                version = version + 1,
                updated_at = now()
            WHERE id = ?::uuid
            RETURNING id::text,
                      document_type,
                      prefix,
                      last_number,
                      width,
                      enabled,
                      version,
                      to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at
            """, (resultSet, rowNumber) -> ruleRow(resultSet),
            normalizedPrefix,
            lastNumber,
            width,
            rule.label(),
            enabled,
            before.id().toString());
        if (rows.size() != 1) {
            throw new IllegalStateException("编号规则更新未返回唯一结果");
        }
        var after = rows.getFirst();
        operationLogService.logCurrent(OperationLogCommand.success(
            "SYSTEM",
            "UPDATE_NUMBERING_RULE",
            "NUMBERING_RULE",
            after.id(),
            documentType,
            OperationLogCommand.ActorMode.CURRENT_USER,
            null,
            logState(before),
            logState(after),
            null
        ));
        return Map.of("ok", true, "rule", ruleResponse(rule, after));
    }

    private Map<OperationLogCommand.StateField, Object> logState(RuleRow row) {
        return OperationLogCommand.state(
            OperationLogCommand.StateField.PREFIX, row.prefix(),
            OperationLogCommand.StateField.WIDTH, row.width(),
            OperationLogCommand.StateField.LAST_NUMBER, row.lastNumber(),
            OperationLogCommand.StateField.ENABLED, row.enabled(),
            OperationLogCommand.StateField.VERSION, row.version()
        );
    }

    public static void seedNewSchema(JdbcTemplate platform, String schema, String database) {
        if (!schema.matches("[a-z][a-z0-9_]{0,62}")) throw new IllegalArgumentException("账套数据空间无效");
        var scope = TenantDataScopeService.schemaScopeId("numbering", database, schema);
        platform.batchUpdate("""
            INSERT INTO "%s".document_number_sequence
                (account_set_id, document_type, prefix, last_number, width, description, enabled, version)
            VALUES (?::uuid, ?, ?, 0, ?, ?, TRUE, 0)
            """.formatted(schema), RULE_REGISTRY.stream().map(rule ->
                new Object[]{scope, rule.documentType(), rule.prefix(), DEFAULT_SEQUENCE_WIDTH, rule.label()}).toList());
    }

    private void ensureRuleRow(String accountSetId, NumberingRule rule) {
        var currentMax = currentMaxSequence(rule, rule.prefix(), DEFAULT_SEQUENCE_WIDTH);
        jdbcTemplate.update("""
            INSERT INTO document_number_sequence (
                account_set_id, document_type, prefix, last_number, width, description, enabled, version
            )
            VALUES (?::uuid, ?, ?, ?, ?, ?, TRUE, 0)
            ON CONFLICT (account_set_id, document_type) DO NOTHING
            """, accountSetId, rule.documentType(), rule.prefix(), currentMax, DEFAULT_SEQUENCE_WIDTH, rule.label());
    }

    private boolean poolType(String type) {
        return type.equals("outsourcingMaterialReturn") || type.equals("outsourcingPoolScrap");
    }

    private void lockPrefixes(String scope) {
        // Serialize first BOM issuance with edits to any type in the same numbering scope.
        jdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 132))", scope);
    }

    private void checkPrefix(String scope, String type, String prefix, int width) {
        var rows = jdbcTemplate.queryForList("""
            SELECT document_type, prefix, width FROM document_number_sequence WHERE account_set_id=?::uuid
            """, scope);
        var persisted = new java.util.HashSet<String>();
        for (var row : rows) {
            var other = (String) row.get("document_type");
            persisted.add(other);
            if (type.equals(other)) continue;
            if (!"bom".equals(type) && !"bom".equals(other) && !poolType(type) && !poolType(other)) continue;
            checkOverlap(type, prefix, width, other, (String) row.get("prefix"), ((Number) row.get("width")).intValue());
        }
        for (var rule : RULE_REGISTRY) {
            var other = rule.documentType();
            // A virtual BOM default cannot reserve a prefix already in use on V133.
            if (type.equals(other) || persisted.contains(other) || "bom".equals(other)) continue;
            if ("bom".equals(type) || poolType(type) || poolType(other)) {
                checkOverlap(type, prefix, width, other, rule.prefix(), DEFAULT_SEQUENCE_WIDTH);
            }
        }
    }

    private void checkOverlap(String type, String prefix, int width, String otherType, String other, int otherWidth) {
        String shorter = prefix.length() <= other.length() ? prefix : other;
        String longer = prefix.length() <= other.length() ? other : prefix;
        boolean overlap = prefix.length() + width == other.length() + otherWidth
            && longer.regionMatches(true, 0, shorter, 0, shorter.length())
            && longer.substring(shorter.length()).matches("[0-9]+");
        if (!prefix.equalsIgnoreCase(other) && !overlap) return;
        if ("bom".equals(type)) throw conflict("BOM 编码与已有单号规则冲突，请在单据编号规则中另配不重叠的 BOM 前缀");
        var rule = RULES_BY_TYPE.get(otherType);
        throw conflict("单号前缀与" + (rule == null ? "已有规则" : rule.label()) + "冲突，请使用独立前缀");
    }

    private RuleRow lockedRule(String accountSetId, String documentType) {
        var rows = jdbcTemplate.query("""
            SELECT id::text,
                   document_type,
                   prefix,
                   last_number,
                   width,
                   enabled,
                   version,
                   to_char(updated_at, 'YYYY-MM-DD HH24:MI') AS updated_at
            FROM document_number_sequence
            WHERE account_set_id = ?::uuid
              AND document_type = ?
            FOR UPDATE
            """, (resultSet, rowNumber) -> ruleRow(resultSet), accountSetId, documentType);
        if (rows.size() != 1) {
            throw new IllegalStateException("编号规则行不存在或不唯一：" + documentType);
        }
        return rows.getFirst();
    }

    private RuleRow ruleRow(java.sql.ResultSet resultSet) throws java.sql.SQLException {
        var id = resultSet.getString("id");
        return new RuleRow(
            id == null ? null : UUID.fromString(id),
            resultSet.getString("document_type"),
            resultSet.getString("prefix"),
            resultSet.getLong("last_number"),
            resultSet.getInt("width"),
            resultSet.getBoolean("enabled"),
            resultSet.getLong("version"),
            resultSet.getString("updated_at") == null ? "" : resultSet.getString("updated_at")
        );
    }

    private Map<String, Object> ruleResponse(NumberingRule rule, RuleRow row) {
        var response = new LinkedHashMap<String, Object>();
        response.put("documentType", rule.documentType());
        response.put("label", rule.label());
        response.put("typeCode", rule.documentType());
        response.put("prefix", row.prefix());
        response.put("lastNumber", row.lastNumber());
        response.put("width", row.width());
        response.put("enabled", row.enabled());
        response.put("version", Long.toString(row.version()));
        response.put("updatedAt", row.updatedAt());
        return Collections.unmodifiableMap(response);
    }

    private boolean requiresExclusiveRead(NumberingRule rule) {
        return rule.documentType().startsWith("outsourcing") || rule.tableName().startsWith("production_")
            || java.util.Set.of("bom", "purchaseRequisition", "purchasePlan", "purchaseOrder", "purchaseIn", "purchaseReturn").contains(rule.documentType());
    }

    private NumberingRule ruleFor(String documentType) {
        var rule = RULES_BY_TYPE.get(documentType);
        if (rule == null) {
            throw badRequest("不支持的单据类型");
        }
        return rule;
    }

    private long currentMaxSequence(NumberingRule rule, String prefix, int width) {
        var tableExists = Boolean.TRUE.equals(jdbcTemplate.queryForObject(
            "SELECT to_regclass(?) IS NOT NULL",
            Boolean.class,
            rule.tableName()
        ));
        if (!tableExists) {
            return 0;
        }
        var pattern = "^" + prefix + "[0-9]{" + width + "}$";
        var lowerBound = prefix + "0".repeat(width);
        var upperBound = prefix + "9".repeat(width);
        // BOM uses code and can have multiple versions. Only the largest matching suffix matters.
        var column = "bom".equals(rule.documentType()) ? "code" : "bill_no";
        var rows = jdbcTemplate.queryForList("""
            SELECT %1$s
            FROM %2$s
            WHERE %1$s >= ?
              AND %1$s <= ?
              AND %1$s ~ ?
            ORDER BY %1$s DESC
            LIMIT 1
            """.formatted(column, rule.tableName()), String.class, lowerBound, upperBound, pattern);
        long highWater = rows.isEmpty() ? 0 : Long.parseLong(rows.getFirst().substring(prefix.length()));
        if (!"bom".equals(rule.documentType())) return highWater;

        // SAVE_BOM / DELETE_BOM persist the complete code atomically with each write.
        // Match the requested format, independent of intervening rule changes or deleted drafts.
        var history = jdbcTemplate.queryForList("""
            SELECT target_no FROM sys_operation_log
            WHERE target_type='prod_bom' AND module_code='PRODUCTION'
              AND action_code IN ('SAVE_BOM','DELETE_BOM') AND success
              AND target_no >= ? AND target_no <= ? AND target_no ~ ?
            ORDER BY target_no DESC LIMIT 1
            """, String.class, lowerBound, upperBound, pattern);
        return history.isEmpty() ? highWater
            : Math.max(highWater, Long.parseLong(history.getFirst().substring(prefix.length())));
    }

    // Only BOM shares this exclusion boundary with every other document type.
    // The registry supplies identifiers. Prefixes, including underscores, are bound as data.
    private static final String OTHER_DOCUMENTS = RULE_REGISTRY.stream()
        .filter(rule -> !"bom".equals(rule.documentType()))
        .map(rule -> "SELECT bill_no::text AS number FROM " + rule.tableName())
        .collect(java.util.stream.Collectors.joining(" UNION ALL "));
    private static final String OTHER_TARGETS = RULE_REGISTRY.stream()
        .filter(rule -> !"bom".equals(rule.documentType()))
        .map(rule -> "'" + rule.tableName() + "'")
        .collect(java.util.stream.Collectors.joining(","));

    private long crossTypeHighWater(NumberingRule rule, String prefix, int width) {
        boolean bom = "bom".equals(rule.documentType());
        // Active rules cannot overlap. After a change we still need legacy rows without
        // logs, physical deletions, and the last reserved number of the retired rule.
        var sql = """
            SELECT number FROM (
                %s
                UNION ALL
                SELECT target_no::text FROM sys_operation_log WHERE success AND %s
                UNION ALL
                SELECT (before_state->>'prefix') || lpad(before_state->>'lastNumber',
                    (before_state->>'width')::int, '0')
                FROM sys_operation_log
                WHERE success AND target_type='NUMBERING_RULE' AND action_code='UPDATE_NUMBERING_RULE'
                  AND (target_no='bom') <> ? AND before_state->>'lastNumber' <> '0'
                  AND (before_state->>'width')::int BETWEEN 3 AND 12
            ) history
            WHERE number BETWEEN ? AND ? AND number ~ ?
            ORDER BY number DESC LIMIT 1
            """.formatted(bom ? OTHER_DOCUMENTS : "SELECT code::text AS number FROM prod_bom",
                bom ? "target_type IN (" + OTHER_TARGETS + ")" : "target_type='prod_bom'");
        // Read non-BOM snapshots when issuing BOM, and only BOM snapshots in the reverse direction.
        var rows = jdbcTemplate.queryForList(sql, String.class, bom, prefix + "0".repeat(width),
            prefix + "9".repeat(width), "^" + prefix + "[0-9]{" + width + "}$");
        return rows.isEmpty() ? 0 : Long.parseLong(rows.getFirst().substring(prefix.length()));
    }

    private int requiredWidth(Integer width) {
        if (width == null || width < 3 || width > 12) {
            throw badRequest("流水位数需在 3-12 位之间");
        }
        return width;
    }

    private boolean requiredEnabled(Boolean enabled) {
        if (enabled == null) {
            throw badRequest("启用状态不能为空");
        }
        return enabled;
    }

    private long strictNonNegativeLong(JsonNode value, String label) {
        if (value != null && value.isIntegralNumber() && value.canConvertToLong()) {
            var parsed = value.longValue();
            if (parsed >= 0) {
                return parsed;
            }
        }
        if (value != null && value.isTextual()) {
            var text = value.textValue();
            if (text != null && text.length() <= 19 && text.matches("0|[1-9][0-9]*")) {
                try {
                    var parsed = new BigInteger(text);
                    if (parsed.compareTo(BigInteger.valueOf(Long.MAX_VALUE)) <= 0) {
                        return parsed.longValueExact();
                    }
                } catch (NumberFormatException | ArithmeticException ignored) {
                    // Fall through to the stable public validation message.
                }
            }
        }
        throw badRequest(label + " 必须是非负 64 位整数或规范十进制字符串");
    }

    private long maximumForWidth(int width) {
        long value = 1;
        for (int index = 0; index < width; index += 1) {
            value *= 10;
        }
        return value - 1;
    }

    private String numberingScopeId() {
        return tenantDataScopeService.currentScopeId("numbering");
    }

    private static Map<String, NumberingRule> registryByType() {
        var registry = new LinkedHashMap<String, NumberingRule>();
        RULE_REGISTRY.forEach(rule -> {
            if (registry.put(rule.documentType(), rule) != null) {
                throw new IllegalStateException("编号规则注册表存在重复类型：" + rule.documentType());
            }
        });
        if (registry.size() != 31) {
            throw new IllegalStateException("编号规则注册表必须精确包含 31 个正式单据类型");
        }
        return Collections.unmodifiableMap(registry);
    }

    private ResponseStatusException badRequest(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }

    private record NumberingRule(String documentType, String prefix, String tableName, String label) {
    }

    private record RuleRow(
        UUID id,
        String documentType,
        String prefix,
        long lastNumber,
        int width,
        boolean enabled,
        long version,
        String updatedAt
    ) {
    }
}
