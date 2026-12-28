package com.bld.erp.shared.application;

import java.sql.SQLException;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;

/** Sanitizes PostgreSQL unique constraint violations (SQLSTATE 23505) into user-safe Chinese 409 messages. */
public final class DuplicateKeyMessages {
    private static final String DEFAULT_MESSAGE = "编码或唯一记录已存在，请勿重复提交";
    private static final Pattern CONSTRAINT_PATTERN = Pattern.compile("constraint \"([A-Za-z0-9_]+)\"");
    private static final Map<String, String> BY_CONSTRAINT = Map.ofEntries(
        Map.entry("prod_routing_code_key", "工艺路线编码已存在，请更换编码"),
        Map.entry("prod_routing_pkey", "工艺路线已存在，请刷新核对"),
        Map.entry("prod_routing_step_pkey", "工艺步骤已存在，请刷新核对"),
        Map.entry("prod_routing_step_routing_id_seq_key", "工序步序重复，请核对后重试"),
        Map.entry("prod_product_routing_pkey", "物料已绑定工艺路线，请刷新核对"),
        Map.entry("md_cost_grade_code_key", "材质牌号编码已存在，请更换编码"),
        Map.entry("cost_active_state", "该材质有效状态规则已存在，请勿重复维护"),
        Map.entry("md_cost_card_product_id_key", "该物料已存在核价卡，请刷新后编辑"),
        Map.entry("md_cost_card_op_card_id_line_no_key", "工序行号重复，请核对后重试"),
        Map.entry("md_cost_market_event_request_id_key", "该调价请求已提交，请勿重复提交"),
        Map.entry("md_cost_market_event_revision_key", "行情版本号并发冲突，请重新预览确认"),
        Map.entry("sales_kit_code_key", "套装编码已存在，请更换编码"),
        Map.entry("sales_kit_carton", "套装仅允许设置一项包材，请核对明细"),
        Map.entry("sales_kit_preferred", "同一物料仅允许指定一家首选供应商"),
        Map.entry("sales_kit_dispatch_bill_no_key", "套装发运单号已存在，请刷新重试"),
        Map.entry("sales_kit_part_pkey", "套装子件重复，请核对明细"),
        Map.entry("sales_kit_part_kit_id_revision_line_no_key", "套装明细行号重复，请刷新核对"),
        Map.entry("sales_kit_offer_pkey", "同一物料下的供应商报价重复，请核对明细"),
        Map.entry("sales_kit_offer_kit_id_revision_product_id_slot_key", "套装报价槽位重复，请刷新核对"),
        Map.entry("sales_kit_dispatch_line_dispatch_id_product_id_key", "套装发运明细物料重复，请核对"),
        Map.entry("sales_kit_receipt_pkey", "套装请求号已存在，请刷新核对"),
        Map.entry("sales_export_consignee_customer_id_code_key", "该客户下分店编码已存在，请更换编码"),
        Map.entry("sales_export_doc_bill_no_key", "外贸单证号已存在，请刷新重试"),
        Map.entry("sales_export_doc_line_pkey", "外贸单证明细行号重复，请核对后重试"),
        Map.entry("sales_export_doc_line_doc_id_version_source_line_id_key", "外贸单证来源明细行重复，请核对后重试"),
        Map.entry("sales_export_receipt_pkey", "请求号已用于其他操作"),
        Map.entry("sales_export_receipt_doc_id_version_key", "外贸单证版本并发冲突，请刷新核对"),
        Map.entry("sales_export_terms_pkey", "订单外贸收款主体已锁定，请刷新核对")
    );

    private DuplicateKeyMessages() {}

    public static boolean isUniqueViolation(Throwable failure) {
        if (failure instanceof DuplicateKeyException) return true;
        for (Throwable cursor = failure; cursor != null; cursor = cursor.getCause()) {
            if (cursor instanceof SQLException sql && "23505".equals(sql.getSQLState())) {
                return true;
            }
        }
        return false;
    }

    public static String resolve(Throwable failure) {
        return resolve(failure, DEFAULT_MESSAGE);
    }

    public static String resolve(Throwable failure, String fallback) {
        String constraint = constraintName(failure);
        if (constraint != null) {
            String mapped = BY_CONSTRAINT.get(constraint.toLowerCase(Locale.ROOT));
            if (mapped != null) return mapped;
        }
        return fallback == null || fallback.isBlank() ? DEFAULT_MESSAGE : fallback;
    }

    public static String constraintName(Throwable failure) {
        for (Throwable cursor = failure; cursor != null; cursor = cursor.getCause()) {
            String structured = extractServerConstraint(cursor);
            if (structured != null) return structured;
            if (cursor instanceof SQLException sql && "23505".equals(sql.getSQLState()) && sql.getMessage() != null) {
                var matcher = CONSTRAINT_PATTERN.matcher(sql.getMessage());
                if (matcher.find()) return matcher.group(1);
            }
        }
        if (failure instanceof DataIntegrityViolationException dive) {
            Throwable root = dive.getMostSpecificCause();
            String structured = extractServerConstraint(root);
            if (structured != null) return structured;
        }
        return null;
    }

    private static String extractServerConstraint(Throwable throwable) {
        if (throwable == null) return null;
        try {
            var method = throwable.getClass().getMethod("getServerErrorMessage");
            var serverError = method.invoke(throwable);
            if (serverError == null) return null;
            var constraint = serverError.getClass().getMethod("getConstraint").invoke(serverError);
            if (constraint instanceof String name && !name.isBlank()) {
                return name;
            }
        } catch (ReflectiveOperationException ignored) {
            // Non-PSQLException throwables fall back to SQLState/message inspection.
        }
        return null;
    }
}
