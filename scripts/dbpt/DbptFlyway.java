import org.flywaydb.core.Flyway;

class DbptFlyway {
    public static void main(String[] args) {
        Flyway.configure()
            .dataSource("jdbc:postgresql://127.0.0.1:55439/" + args[0],
                        args[1], System.getenv("PGPASSWORD"))
            .target(args.length > 3 ? args[3] : args[2].equals("platform/migration") ? "1" : "latest")
            .locations("classpath:db/" + args[2])
            .load().migrate();
    }
}
