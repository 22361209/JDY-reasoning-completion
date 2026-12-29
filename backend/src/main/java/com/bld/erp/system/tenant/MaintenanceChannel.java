package com.bld.erp.system.tenant;

import com.zaxxer.hikari.HikariDataSource;
import java.io.*;
import java.net.URI;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.stereotype.Component;

@Component
public final class MaintenanceChannel {
    private static final org.slf4j.Logger LOG = org.slf4j.LoggerFactory.getLogger(MaintenanceChannel.class);
    private final String base, user, password;
    public MaintenanceChannel(HikariDataSource platform, org.springframework.core.env.Environment environment,
            @Value("${BLD_MAINTENANCE_DB_USERNAME:${JDY_MAINTENANCE_DB_USERNAME:}}") String user,
            @Value("${BLD_MAINTENANCE_DB_PASSWORD:${JDY_MAINTENANCE_DB_PASSWORD:}}") String password) {
        if (user.isBlank() && !java.util.Arrays.asList(environment.getActiveProfiles()).contains("test"))
            throw new IllegalStateException("缺少运维凭据");
        if (!user.isBlank() && (platform.getJdbcUrl()==null || !platform.getJdbcUrl().endsWith("/erp_platform")))
            throw new IllegalStateException("平台连接配置无效");
        base = platform.getJdbcUrl().replaceFirst("erp_platform$", "");
        this.user = user;
        this.password = password;
        if (!user.isBlank() && (!user.equals("erp_maintenance") || password.isBlank()
                || user.equals(platform.getUsername()) || password.equals(platform.getPassword())))
            throw new IllegalArgumentException("运维凭据必须独立");
    }

    boolean enabled() { return !user.isBlank(); }

    // Only emit known diagnostic fragments. Unknown text may contain arbitrary SQL or credentials.
    static String diagnostic(byte[] bytes) {
        String input = new String(bytes, 0, Math.min(bytes.length, 4096), java.nio.charset.StandardCharsets.UTF_8)
            .toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");
        var fragments = new StringJoiner(" | ");
        for (String phrase : List.of("password authentication failed", "connection refused", "permission denied",
                "no space left on device", "connection timed out", "server closed the connection unexpectedly",
                "unsupported version", "unexpected end of file", "could not execute query",
                "could not write to output file", "could not read from input file", "broken pipe")) {
            if (input.contains(phrase) && fragments.length() + phrase.length() + 3 <= 200) fragments.add(phrase);
        }
        return fragments.length() == 0 ? "未识别的工具错误" : fragments.toString();
    }

    static String checked(String name) {
        if (!name.matches("erp_t_[0-9a-f]{32}")) throw new IllegalArgumentException();
        return name;
    }

    private DriverManagerDataSource source(String name) {
        if (!enabled()) throw new IllegalStateException("缺少运维账号");
        return new DriverManagerDataSource(base+name,user,password);
    }

    TenantJdbc tenant(String name) { return new TenantJdbc(source(checked(name))); }

    public String migrate(String name) {
        boolean platform = name.equals("erp_platform");
        var flyway=Flyway.configure().dataSource(source(platform ? name : checked(name)))
            .locations("classpath:db/"+(platform ? "platform" : "tenant")+"/migration")
            .cleanDisabled(true).load();
        var migration = flyway.migrate();
        var current = flyway.info().current();
        if (current == null || !current.getState().isApplied() ||
            !(platform ? AccountLifecycle.PLATFORM_VERSION : AccountLifecycle.TENANT_VERSION).equals(current.getVersion().toString()) ||
            !current.getState().isResolved() || current.getState().isFailed()) {
            throw new IllegalStateException("迁移未到目标版本");
        }
        // Only upgrade an existing role when Flyway introduces the relation.
        // A fresh database receives its grants later, when its role is created.
        if (!platform && migration.migrations.stream().anyMatch(step -> "25".equals(step.version))) {
            var db = tenant(name);
            String role = checked(name)+"_rt";
            if (Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM pg_roles WHERE rolname=?)",Boolean.class,role))) {
                db.execute("GRANT SELECT, INSERT, DELETE ON md_product_name_category TO " + role
                    + "; REVOKE UPDATE, TRUNCATE, REFERENCES, TRIGGER ON md_product_name_category FROM " + role);
            }
        }
        if (!platform && migration.migrations.stream().anyMatch(step -> "31".equals(step.version))) {
            var db = tenant(name);
            String role = checked(name)+"_rt";
            if (Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM pg_roles WHERE rolname=?)",Boolean.class,role))) {
                db.execute("GRANT SELECT, INSERT ON catalog_write_receipt TO " + role
                    + "; REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON catalog_write_receipt FROM " + role
                    + "; GRANT SELECT, INSERT, UPDATE ON export_template TO " + role
                    + "; REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON export_template FROM " + role);
            }
        }
        return current.getVersion().toString();
    }

    private void grantOpeningReset(TenantJdbc db,String role) {
        db.execute("GRANT EXECUTE ON FUNCTION public.reset_opening_postings(uuid,uuid) TO "+role);
    }

    void verifyAccess(String name) {
        var role = checked(name)+"_rt";
        var db = tenant(name);
        db.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON md_product_vehicle, md_vehicle_model, md_product_oe, md_product_partner_code, md_product_partner_price, md_partner_price_audit TO "+role);
        db.execute("REVOKE TRUNCATE ON inv_stock_txn FROM "+role);
        db.execute("GRANT SELECT, INSERT, UPDATE, TRUNCATE ON sys_print_template_revision TO "+role);
        db.execute("REVOKE DELETE ON sys_print_template_revision FROM "+role);
        db.execute("GRANT TRUNCATE ON sys_print_template TO "+role);
        db.execute("""
            GRANT SELECT, INSERT, TRUNCATE ON document_print_event TO %1$s;
            REVOKE UPDATE, DELETE, REFERENCES, TRIGGER ON document_print_event FROM %1$s;
            GRANT SELECT, INSERT, DELETE, TRUNCATE ON sales_order_attachment TO %1$s;
            REVOKE UPDATE, REFERENCES, TRIGGER ON sales_order_attachment FROM %1$s;
            REVOKE ALL ON sales_order_attachment_request FROM %1$s;
            GRANT SELECT, INSERT, TRUNCATE, UPDATE(status) ON sales_order_attachment_request TO %1$s;
            GRANT SELECT, INSERT ON shipment_photo_task, shipment_photo_slot, shipment_photo_file, shipment_photo_receipt TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON shipment_photo_task, shipment_photo_slot, shipment_photo_file, shipment_photo_receipt FROM %1$s;
            GRANT UPDATE(version,status) ON shipment_photo_task TO %1$s;
            GRANT UPDATE(enabled,revision,status) ON shipment_photo_slot TO %1$s;
            GRANT SELECT, INSERT ON sales_export_consignee, sales_export_terms, sales_export_doc, sales_export_receipt, sales_export_doc_line TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_export_consignee, sales_export_terms, sales_export_doc, sales_export_receipt, sales_export_doc_line FROM %1$s;
            GRANT UPDATE(version,details) ON sales_export_consignee TO %1$s;
            GRANT UPDATE(version,status) ON sales_export_doc TO %1$s;
            GRANT SELECT, INSERT ON sales_kit, sales_kit_revision, sales_kit_part, sales_kit_offer, sales_kit_receipt, sales_kit_dispatch, sales_kit_dispatch_line TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_kit, sales_kit_revision, sales_kit_part, sales_kit_offer, sales_kit_receipt, sales_kit_dispatch, sales_kit_dispatch_line FROM %1$s;
            GRANT UPDATE(version,revision) ON sales_kit TO %1$s;
            GRANT SELECT, INSERT ON welding_sop, welding_sop_revision, welding_sop_version, welding_sop_step, welding_sop_file TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON welding_sop, welding_sop_revision, welding_sop_version, welding_sop_step, welding_sop_file FROM %1$s;
            GRANT UPDATE(revision) ON welding_sop TO %1$s;
            GRANT UPDATE(revision,status) ON welding_sop_version TO %1$s;
            GRANT SELECT, INSERT ON quality_drawing, quality_spec, quality_inspection, quality_file, quality_measurement, quality_receipt, sales_packing_report TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON quality_drawing, quality_spec, quality_inspection, quality_file, quality_measurement, quality_receipt, sales_packing_report FROM %1$s;
            GRANT UPDATE(status) ON quality_drawing TO %1$s;
            GRANT UPDATE(status,revision,report) ON quality_inspection TO %1$s;
            REVOKE ALL ON sys_user_workbench_pref FROM %1$s;
            GRANT SELECT, INSERT, TRUNCATE, UPDATE(pinned_entries,visible_sections,updated_at,version) ON sys_user_workbench_pref TO %1$s;
            REVOKE ALL ON sys_user_workbench_pref_request FROM %1$s;
            GRANT SELECT, INSERT, TRUNCATE ON sys_user_workbench_pref_request TO %1$s;
            GRANT SELECT, UPDATE ON sys_business_params TO %1$s;
            REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sys_business_params FROM %1$s;
            REVOKE ALL ON prod_routing, prod_routing_step, prod_product_routing FROM %1$s;
            GRANT SELECT, INSERT, DELETE ON prod_routing, prod_routing_step, prod_product_routing TO %1$s;
            GRANT UPDATE(code,name,is_template,status,version,remark,updated_at,updated_by) ON prod_routing TO %1$s;
            REVOKE ALL ON inv_transfer_bill, inv_transfer_item FROM %1$s;
            GRANT SELECT, INSERT ON inv_transfer_bill, inv_transfer_item TO %1$s;
            GRANT UPDATE(bill_date,source_id,target_id,remark,status,version,revision,editor,lease,expires_at) ON inv_transfer_bill TO %1$s;
            GRANT USAGE, SELECT ON SEQUENCE inv_transfer_no TO %1$s;
            GRANT SELECT, INSERT, UPDATE ON inv_transfer_dispatch_line, inv_transfer_scan_ticket, inv_transfer_variance_case, production_relay_station TO %1$s;
            GRANT SELECT, INSERT ON inv_transfer_dispatch, inv_transfer_variance_action, inv_transfer_journal, production_relay_alert_edge TO %1$s;
            REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON inv_transfer_dispatch_line, inv_transfer_scan_ticket, inv_transfer_variance_case, production_relay_station FROM %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON inv_transfer_dispatch, inv_transfer_variance_action, inv_transfer_journal, production_relay_alert_edge FROM %1$s;
            GRANT USAGE, SELECT ON SEQUENCE sales_prospect_no TO %1$s;
            GRANT SELECT, INSERT ON catalog_write_receipt TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON catalog_write_receipt FROM %1$s;
            GRANT SELECT, INSERT, UPDATE ON sales_catalog_profile, sales_prospect, export_template TO %1$s;
            REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_catalog_profile, sales_prospect, export_template FROM %1$s;
            GRANT SELECT, INSERT ON sales_inquiry_record TO %1$s;
            REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON sales_inquiry_record FROM %1$s;
            GRANT UPDATE(customer_type,customer_id,prospect_id) ON sales_inquiry_record TO %1$s;
            GRANT SELECT, INSERT, UPDATE ON collab_task, urgent_watch, collab_event TO %1$s;
            REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON collab_task, urgent_watch, collab_event FROM %1$s;
            GRANT SELECT, INSERT, UPDATE ON md_cost_grade, md_cost_rule, md_cost_card TO %1$s;
            GRANT SELECT, INSERT, UPDATE, DELETE ON md_cost_operation TO %1$s;
            GRANT SELECT, UPDATE ON md_cost_revision TO %1$s;
            GRANT SELECT, INSERT ON md_cost_audit TO %1$s;
            REVOKE DELETE ON md_cost_grade, md_cost_rule, md_cost_card FROM %1$s;
            REVOKE INSERT, DELETE ON md_cost_revision FROM %1$s;
            REVOKE UPDATE, DELETE ON md_cost_audit FROM %1$s;
            REVOKE TRUNCATE, REFERENCES, TRIGGER ON md_cost_grade, md_cost_rule, md_cost_card, md_cost_operation, md_cost_revision, md_cost_audit FROM %1$s;
            """.formatted(role));
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT count(*)=11 AND bool_and(
                has_table_privilege(?,attrelid,'SELECT') AND has_table_privilege(?,attrelid,'INSERT')
                AND has_table_privilege(?,attrelid,'TRUNCATE')
                AND NOT has_table_privilege(?,attrelid,'UPDATE,DELETE,REFERENCES,TRIGGER')
                AND NOT has_column_privilege(?,attrelid,attname,'REFERENCES')
                AND has_column_privilege(?,attrelid,attname,'UPDATE')=
                    (attrelid='sys_user_workbench_pref'::regclass
                     AND attname IN ('pinned_entries','visible_sections','updated_at','version')))
            FROM pg_attribute
            WHERE attrelid IN ('sys_user_workbench_pref'::regclass,'sys_user_workbench_pref_request'::regclass)
              AND attnum>0 AND NOT attisdropped
            """,Boolean.class,role,role,role,role,role,role))) throw new IllegalStateException("工作台偏好授权异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT bool_and(has_table_privilege(?,t,'SELECT') AND has_table_privilege(?,t,'INSERT')
              AND has_table_privilege(?,t,'DELETE')=(t='sales_order_attachment')
              AND NOT has_table_privilege(?,t,'UPDATE,REFERENCES,TRIGGER')
              AND NOT has_any_column_privilege(?,t,'UPDATE,REFERENCES'))
            FROM unnest(array['sales_order_attachment','document_print_event']) t
            """,Boolean.class,role,role,role,role,role))) throw new IllegalStateException("单据打印或附件授权异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT has_table_privilege(?, 'sales_order_attachment_request','SELECT')
               AND has_table_privilege(?, 'sales_order_attachment_request','INSERT')
               AND has_table_privilege(?, 'sales_order_attachment_request','TRUNCATE')
               AND NOT has_table_privilege(?, 'sales_order_attachment_request','UPDATE,DELETE,REFERENCES,TRIGGER')
               AND bool_or(attname='status')
               AND bool_and(has_column_privilege(?,attrelid,attname,'UPDATE')=(attname='status')
                   AND NOT has_column_privilege(?,attrelid,attname,'REFERENCES'))
            FROM pg_attribute WHERE attrelid='sales_order_attachment_request'::regclass AND attnum>0 AND NOT attisdropped
            """,Boolean.class,role,role,role,role,role,role))) throw new IllegalStateException("销售订单附件请求授权异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT has_table_privilege(?, 'md_product_name_category','SELECT')
               AND has_table_privilege(?, 'md_product_name_category','INSERT')
               AND has_table_privilege(?, 'md_product_name_category','DELETE')
               AND NOT has_table_privilege(?, 'md_product_name_category','UPDATE,TRUNCATE,REFERENCES,TRIGGER')
               AND NOT has_any_column_privilege(?, 'md_product_name_category','UPDATE,REFERENCES')
            """,Boolean.class,role,role,role,role,role))) throw new IllegalStateException("物料名称适用分类授权异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT count(DISTINCT t)=2 AND bool_and(
                has_table_privilege(?,t,'SELECT') AND has_table_privilege(?,t,'INSERT')
                AND NOT has_table_privilege(?,t,'UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
                AND NOT has_column_privilege(?,t,attname,'REFERENCES')
                AND has_column_privilege(?,t,attname,'UPDATE')=(t='inv_transfer_bill' AND
                    attname IN ('bill_date','source_id','target_id','remark','status','version','revision','editor','lease','expires_at')))
            FROM unnest(array['inv_transfer_bill','inv_transfer_item']) t
            JOIN pg_attribute ON attrelid=t::regclass AND attnum>0 AND NOT attisdropped
            """,Boolean.class,role,role,role,role,role))) throw new IllegalStateException("两步调拨单据授权异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT has_sequence_privilege(?, 'inv_transfer_no','USAGE') AND has_sequence_privilege(?, 'inv_transfer_no','SELECT')
            AND bool_and(has_table_privilege(?, t,'SELECT') AND has_table_privilege(?, t,'INSERT')
              AND has_table_privilege(?, t,'UPDATE')=(t IN ('inv_transfer_dispatch_line','inv_transfer_scan_ticket','inv_transfer_variance_case','production_relay_station'))
              AND NOT has_table_privilege(?, t,'DELETE,TRUNCATE,TRIGGER,REFERENCES'))
            FROM unnest(array['inv_transfer_dispatch_line','inv_transfer_scan_ticket','inv_transfer_variance_case','production_relay_station','inv_transfer_dispatch','inv_transfer_variance_action','inv_transfer_journal','production_relay_alert_edge']) t
            """,Boolean.class,role,role,role,role,role,role))) throw new IllegalStateException("在途调拨表或序列授权异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT has_sequence_privilege(?, 'sales_prospect_no','USAGE')
               AND has_sequence_privilege(?, 'sales_prospect_no','SELECT')
            """,Boolean.class,role,role))) throw new IllegalStateException("潜客编号序列授权不完整");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT bool_and(has_table_privilege(?, t, 'SELECT') AND
                has_table_privilege(?, t, 'INSERT') = (t NOT IN ('md_cost_revision','sys_business_params')) AND
                has_table_privilege(?, t, 'UPDATE') = (t NOT IN ('md_cost_audit','catalog_write_receipt')) AND
                has_table_privilege(?, t, 'DELETE') = (t = 'md_cost_operation') AND
                NOT has_table_privilege(?, t, 'TRUNCATE,REFERENCES,TRIGGER'))
                AND NOT has_any_column_privilege(?, 'catalog_write_receipt', 'UPDATE,REFERENCES')
                AND NOT has_any_column_privilege(?, 'export_template', 'REFERENCES')
            FROM unnest(array['sys_business_params','sales_catalog_profile','sales_prospect','export_template','catalog_write_receipt','collab_task','urgent_watch','collab_event','md_cost_grade','md_cost_rule','md_cost_card','md_cost_operation','md_cost_revision','md_cost_audit']) t
            """, Boolean.class,role,role,role,role,role,role,role))) throw new IllegalStateException("核价或协同表权限异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT count(DISTINCT t)=29 AND bool_and(
              has_table_privilege(?, t, 'SELECT') AND has_table_privilege(?, t, 'INSERT')
              AND NOT has_table_privilege(?, t, 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              AND NOT has_column_privilege(?,t,attname,'REFERENCES')
              AND has_column_privilege(?,t,attname,'UPDATE')=
                ((t='shipment_photo_task' AND attname IN ('version','status')) OR
                 (t='shipment_photo_slot' AND attname IN ('enabled','revision','status')) OR
                 (t='sales_export_consignee' AND attname IN ('version','details')) OR
                 (t='sales_export_doc' AND attname IN ('version','status')) OR
                 (t='sales_kit' AND attname IN ('version','revision')) OR
                 (t='welding_sop' AND attname='revision') OR
                 (t='welding_sop_version' AND attname IN ('revision','status')) OR
                 (t='sales_inquiry_record' AND attname IN ('customer_type','customer_id','prospect_id')) OR
                 (t='quality_drawing' AND attname='status') OR
                 (t='quality_inspection' AND attname IN ('status','revision','report'))))
            FROM unnest(array['shipment_photo_task','shipment_photo_slot','shipment_photo_file','shipment_photo_receipt','sales_export_consignee','sales_export_terms','sales_export_doc','sales_export_receipt','sales_export_doc_line','sales_kit','sales_kit_revision','sales_kit_part','sales_kit_offer','sales_kit_receipt','sales_kit_dispatch','sales_kit_dispatch_line','welding_sop','welding_sop_revision','welding_sop_version','welding_sop_step','welding_sop_file','quality_drawing','quality_spec','quality_inspection','quality_file',
                              'quality_measurement','quality_receipt','sales_packing_report','sales_inquiry_record']) t
            JOIN pg_attribute ON attrelid=t::regclass AND attnum>0 AND NOT attisdropped
            """,Boolean.class,role,role,role,role,role))) throw new IllegalStateException("套装、质检或打包回报权限异常");
        db.execute("REVOKE DELETE ON production_task_parent_line FROM "+role);
        db.execute("GRANT SELECT,INSERT,UPDATE,TRUNCATE ON production_task_parent_line TO "+role);
        db.execute("GRANT SELECT ON production_task_parent_balance TO "+role);
        db.execute("REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON production_task_parent_balance FROM "+role);
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT (SELECT bool_and(has_table_privilege(?, 'production_task_parent_line',p)) FROM unnest(array['SELECT','INSERT','UPDATE','TRUNCATE']) p)
               AND NOT has_table_privilege(?, 'production_task_parent_line','DELETE,TRIGGER,REFERENCES')
               AND has_table_privilege(?, 'production_task_parent_balance','SELECT')
               AND NOT has_table_privilege(?, 'production_task_parent_balance','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            """,Boolean.class,role,role,role,role))) throw new IllegalStateException("生产母件行权限异常");
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT count(DISTINCT t)=3 AND bool_and(has_table_privilege(?,t,'SELECT')
            AND has_table_privilege(?,t,'INSERT') AND has_table_privilege(?,t,'DELETE')
            AND NOT has_table_privilege(?,t,'UPDATE,TRUNCATE,REFERENCES,TRIGGER')
            AND NOT has_column_privilege(?,t,attname,'REFERENCES')
            AND has_column_privilege(?,t,attname,'UPDATE')=(t='prod_routing' AND attname IN
                ('code','name','is_template','status','version','remark','updated_at','updated_by')))
            FROM unnest(array['prod_routing','prod_routing_step','prod_product_routing']) t
            JOIN pg_attribute ON attrelid=t::regclass AND attnum>0 AND NOT attisdropped
            """,Boolean.class,role,role,role,role,role,role))) throw new IllegalStateException("工艺路线表授权异常");
        grantOpeningReset(db,role);
        if (!Boolean.TRUE.equals(db.queryForObject("""
            SELECT bool_and(has_table_privilege(?, t, p))
                AND (SELECT bool_and(has_table_privilege(?, 'sys_print_template_revision',priv))
                    FROM unnest(array['SELECT','INSERT','UPDATE','TRUNCATE']) priv)
                AND NOT has_table_privilege(?, 'sys_print_template_revision','DELETE')
                AND NOT bool_or(has_table_privilege(?, t, 'REFERENCES,TRIGGER'))
                AND NOT bool_or(has_table_privilege(?, t, 'TRUNCATE'))
                    FILTER (WHERE t LIKE 'md_%' OR t IN ('sys_operation_log','inv_stock_txn'))
                AND NOT has_schema_privilege(?, 'public', 'CREATE')
                AND NOT has_table_privilege(?, 'flyway_schema_history','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            FROM unnest(array['md_product_vehicle','md_vehicle_model','md_product_oe','md_product_partner_code','md_product_partner_price','md_partner_price_audit',
                'purchase_requisition','purchase_requisition_line','purchase_plan','purchase_plan_line',
                'purchase_order','purchase_order_line','purchase_in','purchase_in_line',
                'production_plan','production_plan_line','production_task','production_task_material_snapshot',
                'production_material_issue','production_material_issue_line','production_material_return','production_material_return_line',
                'production_material_scrap','production_material_scrap_line','production_completion','production_completion_line',
                'purchase_return','purchase_return_line','inv_stock_txn','sys_operation_log']) t
            CROSS JOIN unnest(array['SELECT','INSERT','UPDATE','DELETE']) p
            """, Boolean.class,role,role,role,role,role,role,role))) throw new IllegalStateException("租户表权限异常");
    }

    long create(String name) {
        var admin = new PlatformJdbc(source("postgres"));
        admin.execute("CREATE DATABASE "+checked(name)+" TEMPLATE template0 ALLOW_CONNECTIONS false");
        admin.execute("REVOKE ALL ON DATABASE "+name+" FROM PUBLIC");
        admin.execute("ALTER DATABASE "+name+" ALLOW_CONNECTIONS true");
        return admin.queryForObject("SELECT oid::bigint FROM pg_database WHERE datname=? AND datdba=current_user::regrole",Long.class,name);
    }

    private static final String COMPENSATION_BLOCKER = "backend_type IS DISTINCT FROM 'autovacuum worker'";

    // Only called before any grants or restore. Never drop a pre-existing or populated database.
    boolean compensate(String name,long oid) {
        long started = System.nanoTime();
        try (var connection = new SingleConnectionDataSource(source("postgres").getConnection(), true)) {
            var admin = new PlatformJdbc(connection);
            var probe = tenant(name).queryForObject("""
                SELECT CASE WHEN NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                    WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema') THEN pg_backend_pid() END
                """,Integer.class);
            if (probe == null) return review(started, "non_empty", null, null);
            // Autocommit gives each poll a fresh snapshot. Only wait for our closing probe.
            // A restricted maintenance role may see NULL for another client's backend_type.
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            while (true) {
                var sessions = admin.queryForList("SELECT pid FROM pg_stat_activity WHERE datid=? AND "
                    + COMPENSATION_BLOCKER, Integer.class, oid);
                if (Thread.currentThread().isInterrupted()) return review(started, "interrupted", sessions.size(), null);
                if (sessions.isEmpty()) break;
                if (!sessions.equals(List.of(probe))) return review(started, "other_client", sessions.size(), null);
                if (System.nanoTime() - deadline >= 0) return review(started, "probe_timeout", sessions.size(), null);
                Thread.sleep(20);
            }
            if (!admin.queryForObject(
                "SELECT EXISTS (SELECT FROM pg_database d WHERE d.datname=? AND d.oid=? AND d.datdba=current_user::regrole"
                + " AND NOT EXISTS(SELECT FROM pg_stat_activity WHERE datid=d.oid AND " + COMPENSATION_BLOCKER + ")"
                + " AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname=?))",
                Boolean.class,name,oid,name+"_rt")) return review(started, "final_guard", null, null);
            admin.execute("DROP DATABASE "+checked(name));
            return true;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return review(started, "interrupted", 1, null);
        } catch (java.sql.SQLException | RuntimeException failure) {
            var cause = org.springframework.core.NestedExceptionUtils.getMostSpecificCause(failure);
            String state = cause instanceof java.sql.SQLException sql ? sql.getSQLState() : null;
            return review(started, "maintenance_error", null, state);
        }
    }

    private static boolean review(long started, String reason, Integer remaining, String state) {
        LOG.warn("NEEDS_MANUAL_REVIEW reason={} elapsedMs={} remaining={} sqlState={}", reason,
            TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started), remaining,
            state != null && state.matches("[A-Z0-9]{5}") ? state : null);
        return false;
    }

    String grant(String name) throws IOException {
        byte[] bytes = new byte[36];
        new SecureRandom().nextBytes(bytes);
        String secret = Base64.getEncoder().encodeToString(bytes);
        String role = checked(name)+"_rt";
        var sql = new ClassPathResource("db/tenant-grants.sql").getContentAsString(java.nio.charset.StandardCharsets.UTF_8)
            .replace(":\"runtime\"",role).replace(":\"db\"",name);
        try (var connection = source(name).getConnection(); var statement = connection.createStatement()) {
            connection.setAutoCommit(false);
            statement.execute("CREATE ROLE "+role+" LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '"+secret+"'");
            statement.execute(sql);
            connection.commit();
        } catch (java.sql.SQLException ex) {
            throw new IllegalStateException("授权失败 "+ex.getSQLState());
        }
        return secret;
    }

    void drop(String name) {
        var admin = new PlatformJdbc(source("postgres"));
        var role = checked(name)+"_rt";
        if (!Boolean.TRUE.equals(admin.queryForObject("""
            SELECT count(*)=1 FROM pg_database d JOIN pg_roles r ON r.rolname=?
            WHERE d.datname=? AND pg_get_userbyid(d.datdba)=current_user
              AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole
              AND has_database_privilege(r.oid,d.oid,'CONNECT')
            """, Boolean.class,role,name))) throw new IllegalStateException();
        admin.execute("ALTER DATABASE "+name+" ALLOW_CONNECTIONS false");
        admin.execute("DROP DATABASE "+name+" WITH (FORCE)");
        admin.execute("DROP ROLE "+role);
    }

    String dump(String name, java.nio.channels.FileChannel file, java.util.function.Function<TenantJdbc,String> manifest) throws Exception {
        try (var connection=source(checked(name)).getConnection()) {
            connection.setReadOnly(true);
            connection.setTransactionIsolation(java.sql.Connection.TRANSACTION_REPEATABLE_READ);
            connection.setAutoCommit(false);
            try {
                var snapshot=new TenantJdbc(new org.springframework.jdbc.datasource.SingleConnectionDataSource(connection,true));
                String token=snapshot.queryForObject("SELECT pg_export_snapshot()",String.class);
                String result=manifest.apply(snapshot);
                archive(name,file,token);
                return result;
            } finally {
                connection.rollback();
            }
        }
    }

    void restore(String name,java.nio.channels.FileChannel file) throws Exception { archive(name,file,null); }

    private void archive(String name, java.nio.channels.FileChannel file, String snapshot) throws Exception {
        boolean restore=snapshot==null;
        URI uri = URI.create(base.substring(5));
        var process = new ProcessBuilder(restore ? "pg_restore" : "pg_dump","-w","-h",uri.getHost(),
            "-p",String.valueOf(uri.getPort()<0 ? 5432 : uri.getPort()),"-U",user,"-d",checked(name),
            "--no-owner","--no-acl", restore ? "--exit-on-error" : "-Fc");
        if (restore) process.redirectOutput(ProcessBuilder.Redirect.DISCARD);
        else {
            process.command().add("--snapshot="+snapshot);
        }
        process.environment().clear();
        process.environment().put("PGPASSWORD",password);
        var child = process.start();
        var errors = new ByteArrayOutputStream();
        var drain = Thread.ofVirtual().start(() -> {
            try (var stream=child.getErrorStream()) {
                errors.write(stream.readNBytes(4096));
                stream.transferTo(OutputStream.nullOutputStream());
            } catch (IOException ignored) { /* process closed */ }
        });
        var pump = java.util.concurrent.CompletableFuture.runAsync(() -> {
                try {
                    if (restore) {
                        try (var stdin=child.getOutputStream()) {
                            java.nio.channels.Channels.newInputStream(file).transferTo(stdin);
                        }
                    } else {
                        try (var stdout=child.getInputStream()) {
                            stdout.transferTo(java.nio.channels.Channels.newOutputStream(file));
                        }
                        file.force(true);
                    }
                } catch (IOException e) {
                    child.destroyForcibly();
                    throw new UncheckedIOException(e);
                }
            });
        try {
            if (!child.waitFor(30,java.util.concurrent.TimeUnit.MINUTES))
                throw new IOException("备份工具执行超时");
            if (child.exitValue()!=0) {
                drain.join();
                throw new IOException("备份工具执行失败，退出码 " + child.exitValue() + "，" + diagnostic(errors.toByteArray()));
            }
            pump.get();
        } finally {
            if (child.isAlive()) child.destroyForcibly();
            child.onExit().join();
            pump.handle((ignored, failure) -> null).join();
            drain.join();
        }
    }

    static String sha(java.nio.channels.FileChannel file) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        var in = new DigestInputStream(java.nio.channels.Channels.newInputStream(file.position(0)),digest);
        in.transferTo(OutputStream.nullOutputStream());
        file.position(0);
        return HexFormat.of().formatHex(digest.digest());
    }
}
