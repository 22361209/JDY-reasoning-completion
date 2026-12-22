import org.flywaydb.core.Flyway;

class DbptFlyway {
    public static void main(String[] args) {
        var config = Flyway.configure()
            .dataSource("jdbc:postgresql://127.0.0.1:55439/" + args[0],
                        args[1], System.getenv("PGPASSWORD"))
            .locations("classpath:db/" + args[2]);
        if (args.length == 4) config.target(args[3]);
        config.load().migrate();
    }
}
