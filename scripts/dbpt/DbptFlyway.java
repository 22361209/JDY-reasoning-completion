import org.flywaydb.core.Flyway;

class DbptFlyway {
    public static void main(String[] args) {
        String port = System.getenv("DBPT_PG_PORT");
        if (port == null || !port.matches("[1-9][0-9]{4}") || Integer.parseInt(port) > 65535
                || !args[0].matches("erp_platform|platform_upgrade|bld_tenant_template_[a-f0-9]{32}|erp_t_[a-f0-9]{32}")) {
            throw new IllegalStateException("Expected an isolated DBPT endpoint");
        }
        var config = Flyway.configure()
            .dataSource("jdbc:postgresql://127.0.0.1:" + port + "/" + args[0],
                        args[1], System.getenv("PGPASSWORD"))
            .locations("classpath:db/" + args[2]);
        if (args.length == 4) config.target(args[3]);
        var flyway = config.load();
        flyway.migrate();
        if (args[0].startsWith("bld_tenant_template_")) {
            flyway.validate();
            if (flyway.info().pending().length != 0) throw new IllegalStateException("Incomplete template");
        }
    }
}
