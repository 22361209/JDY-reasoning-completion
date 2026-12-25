import com.bld.erp.system.application.AccountSetMaintenanceService;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class VerifyPurchaseRestore {
    public static void main(String[] args) {
        String port = System.getenv("DBPT_PG_PORT");
        if (port == null || !port.matches("[1-9][0-9]{4}") || Integer.parseInt(port) > 65535
                || !args[0].matches("purchase_restore_verification")) {
            throw new IllegalStateException("Expected an isolated DBPT endpoint");
        }
        var source = new DriverManagerDataSource("jdbc:postgresql://127.0.0.1:" + port + "/" + args[0],
            args[1],System.getenv("PGPASSWORD"));
        var jdbc = new TenantJdbc(source);
        AccountSetMaintenanceService.reconcileAfterRestore(jdbc);
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT count(*)=2 AND bool_and(l.planned_qty=CASE WHEN p.retired_at IS NULL THEN 3 ELSE 0 END)
            FROM purchase_plan p JOIN purchase_plan_line pl ON pl.plan_id=p.id
            JOIN purchase_requisition_line l ON l.id=pl.source_requisition_line_id
            """,Boolean.class))) throw new AssertionError("Incorrect restored reservations");
    }
}
