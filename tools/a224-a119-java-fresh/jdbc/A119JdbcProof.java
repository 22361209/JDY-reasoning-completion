import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Arrays;
import java.util.Properties;

/** One bounded, private-stdin proof. This class never prints exceptions or credentials. */
public final class A119JdbcProof {
    private static final String RUN = "1e70b110ef0647d08584a0a24a46facd";
    private static final String URL = "jdbc:postgresql://127.0.0.1:54273/a119_owned";
    private static final String SQL = "SELECT (SELECT system_identifier::text FROM pg_control_system()),"
        + "(SELECT oid::text FROM pg_database WHERE datname=current_database()),"
        + "current_database()::text,current_user::text,current_setting('transaction_read_only')";
    private static int positive = 0;
    private static int negative = 0;
    private static int redisSockets = 0;
    private static int identityReads = 0;
    private static boolean resourcesClosed = true;

    private static void require(boolean condition) {
        if (!condition) throw new IllegalStateException();
    }

    private static Properties properties(String password) {
        Properties p = new Properties();
        p.setProperty("user", "isolatedrole");
        p.setProperty("password", password);
        p.setProperty("connectTimeout", "5");
        p.setProperty("socketTimeout", "8");
        p.setProperty("loginTimeout", "5");
        p.setProperty("sslmode", "disable");
        p.setProperty("gssEncMode", "disable");
        p.setProperty("ApplicationName", "a119-jdbc-proof-" + RUN);
        return p;
    }

    private static void close(AutoCloseable value) {
        if (value == null) return;
        try { value.close(); } catch (Exception ignored) { resourcesClosed = false; }
    }

    private static String[] identity(Statement statement) throws SQLException {
        ResultSet rows = null;
        try {
            rows = statement.executeQuery(SQL);
            require(rows.next());
            String[] result = {rows.getString(1), rows.getString(2), rows.getString(3), rows.getString(4)};
            require("on".equals(rows.getString(5)) && !rows.next());
            identityReads++;
            return result;
        } finally { close(rows); }
    }

    private static void positive(String password, String[] expected) throws Exception {
        Connection connection = null;
        Statement statement = null;
        Properties p = properties(password);
        try {
            positive++;
            connection = DriverManager.getConnection(URL, p);
            connection.setReadOnly(true);
            connection.setAutoCommit(false);
            connection.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            statement = connection.createStatement();
            statement.setQueryTimeout(8);
            require(Arrays.equals(identity(statement), expected));
            require(Arrays.equals(identity(statement), expected));
            connection.rollback();
        } finally {
            p.clear();
            close(statement);
            close(connection);
        }
        require(resourcesClosed);
    }

    private static void negative(String password) throws Exception {
        Connection connection = null;
        Properties p = properties(password + "-wrong");
        boolean rejected = false;
        try {
            negative++;
            try { connection = DriverManager.getConnection(URL, p); }
            catch (SQLException failure) { rejected = "28P01".equals(failure.getSQLState()); }
        } finally {
            p.clear();
            close(connection);
        }
        require(rejected && connection == null && resourcesClosed);
    }

    private static void redis() throws Exception {
        Socket socket = null;
        InputStream input = null;
        OutputStream output = null;
        try {
            redisSockets++;
            socket = new Socket();
            socket.connect(new InetSocketAddress("127.0.0.1", 63273), 3000);
            socket.setSoTimeout(3000);
            input = socket.getInputStream();
            output = socket.getOutputStream();
            output.write("*1\r\n$4\r\nPING\r\n".getBytes(StandardCharsets.US_ASCII));
            output.flush();
            byte[] expected = "+PONG\r\n".getBytes(StandardCharsets.US_ASCII);
            for (byte value : expected) require(input.read() == (value & 255));
        } finally {
            close(output);
            close(input);
            close(socket);
        }
        require(resourcesClosed);
    }

    public static void main(String[] args) {
        byte[] bytes = null;
        String[] fields = null;
        String[] expected = null;
        boolean success = false;
        try {
            require(args.length == 0);
            ByteArrayOutputStream bounded = new ByteArrayOutputStream();
            int value;
            while ((value = System.in.read()) != -1) {
                require(bounded.size() < 2048 && value > 0 && value < 128);
                bounded.write(value);
            }
            bytes = bounded.toByteArray();
            fields = new String(bytes, StandardCharsets.US_ASCII).split("\n", -1);
            require(fields.length == 8 && fields[0].equals("A119_JDBC_PROOF_V1")
                && fields[1].equals(RUN) && fields[2].matches("[A-Za-z0-9_-]{43}")
                && fields[3].matches("[1-9][0-9]{0,19}") && fields[4].matches("[1-9][0-9]{0,9}")
                && fields[5].equals("a119_owned") && fields[6].equals("isolatedrole") && fields[7].isEmpty());
            expected = new String[] {fields[3], fields[4], fields[5], fields[6]};
            Class.forName("org.postgresql.Driver");
            DriverManager.setLoginTimeout(5);
            positive(fields[2], expected);
            negative(fields[2]);
            redis();
            success = positive == 1 && negative == 1 && redisSockets == 1 && identityReads == 2 && resourcesClosed;
        } catch (Exception ignored) {
            // Fixed failure vocabulary only. SQL text, exception messages and stdin are never emitted.
            success = false;
        } finally {
            if (bytes != null) Arrays.fill(bytes, (byte) 0);
            if (fields != null) Arrays.fill(fields, null);
            close(System.in);
        }
        if (success && resourcesClosed) {
            System.out.println("{\"status\":\"VERIFIED\",\"runId\":\"" + RUN
                + "\",\"positiveConnections\":1,\"negativeConnections\":1,\"negativeSqlstate\":\"28P01\","
                + "\"redisPing\":\"PONG\",\"redisSockets\":1,\"identityReads\":2,\"readOnly\":true,"
                + "\"resourcesClosed\":true,\"databaseIdentity\":{\"systemIdentifier\":\"" + expected[0]
                + "\",\"databaseOid\":\"" + expected[1]
                + "\",\"database\":\"a119_owned\",\"currentUser\":\"isolatedrole\"}}");
            System.out.flush();
            if (!System.out.checkError()) return;
        }
        System.out.println("{\"status\":\"REFUSED\",\"code\":\"JDBC_PROOF_FAILED\"}");
        System.out.flush();
        System.exit(2);
    }
}
