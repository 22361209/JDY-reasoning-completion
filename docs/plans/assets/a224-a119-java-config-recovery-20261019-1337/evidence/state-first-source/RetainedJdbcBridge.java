import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.sql.*;
import java.util.*;

/** Private pipe only. Exactly one normal-password connection; no query/URL CLI. */
public final class RetainedJdbcBridge {
    static final String ROOT = "/private/tmp/jdy-a224-admin-reuse-20261018-1412/repository/tools/a224-a119-java-config-recovery/state/";
    static final String META_HASH = "9e48a6864e213e37d421f5682558e78981681efc3add513163770fb6163bda53";
    static final String COMPLETE_HASH = "3a16ed382c975e55b26e41521d57a47c4028864cde1fd245ca7111da950d3868";
    static final String ID_SQL = "SELECT (SELECT system_identifier::text FROM pg_catalog.pg_control_system()),(SELECT oid::text FROM pg_catalog.pg_database WHERE datname=current_database()),current_database()::text,current_user::text,session_user::text,current_setting('server_version_num'),current_setting('transaction_read_only'),current_setting('transaction_isolation')";
    interface Connector { Connection open(String password) throws Exception; }
    interface Queries { String load(String kind) throws Exception; }
    static String line(InputStream in, int cap) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        for (int i=0;i<=cap;i++) { int c=in.read();if(c<0)throw new IOException();if(c==10)return b.toString(StandardCharsets.US_ASCII);if(c<32||c>126||i==cap)throw new IOException();b.write(c); }
        throw new IOException();
    }
    static void frame(DataOutputStream out, String value) throws Exception {
        byte[] bytes=value.getBytes(StandardCharsets.UTF_8);if(bytes.length>65536)throw new IOException();out.writeInt(bytes.length);out.write(bytes);out.flush();Arrays.fill(bytes,(byte)0);
    }
    static String fixedQuery(String kind) throws Exception {
        String name=kind.equals("METADATA")?"metadata.sql":"complete.sql";
        String expected=kind.equals("METADATA")?META_HASH:COMPLETE_HASH;
        Path path=Path.of(ROOT+name);
        if(!Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS)||Files.size(path)>262144)throw new IOException();
        byte[] data;
        try(var ch=Files.newByteChannel(path,Set.of(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS))){
            var out=new ByteArrayOutputStream();var buf=java.nio.ByteBuffer.allocate(8192);int total=0,n;
            while((n=ch.read(buf))!=-1){total+=n;if(total>262144)throw new IOException();out.write(buf.array(),0,n);buf.clear();}data=out.toByteArray();
        }
        if(!HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)).equals(expected))throw new IOException();
        return new String(data,StandardCharsets.UTF_8);
    }
    static String transaction(Connection c,String sql,int ordinal) throws Exception {
        try(Statement s=c.createStatement()) {
            s.setQueryTimeout(15);
            s.execute("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
            try {
                s.execute("SET LOCAL search_path = pg_catalog");s.execute("SET LOCAL statement_timeout = '15s'");s.execute("SET LOCAL lock_timeout = '5s'");
                String version;
                try(ResultSet r=s.executeQuery(ID_SQL)){
                    if(!r.next()||!"7698241349532549158".equals(r.getString(1))||!"16384".equals(r.getString(2))||!"a119_owned".equals(r.getString(3))||!"isolatedrole".equals(r.getString(4))||!"isolatedrole".equals(r.getString(5))||!"on".equals(r.getString(7))||!"repeatable read".equals(r.getString(8)))throw new IOException();
                    version=r.getString(6);if(version==null||!version.matches("16[0-9]{4}")||r.next())throw new IOException();
                }
                String value;
                try(ResultSet r=s.executeQuery(sql)) {
                    if(!r.next())throw new IOException();value=r.getString(1);
                    if(value==null||value.length()>65536||!value.startsWith("{")||!value.endsWith("}")||r.next())throw new IOException();
                }
                s.execute("COMMIT");
                return "{\"identity\":{\"systemIdentifier\":\"7698241349532549158\",\"databaseOid\":\"16384\",\"database\":\"a119_owned\",\"currentUser\":\"isolatedrole\",\"serverVersion\":\""+version+"\",\"readOnly\":true},\"data\":"+value+",\"transaction\":"+ordinal+"}";
            } catch(Exception e) {try{s.execute("ROLLBACK");}catch(Exception ignored){}throw e;}
        }
    }
    static void serve(InputStream in,OutputStream raw,Connector connector,Queries queries) throws Exception {
        DataOutputStream out=new DataOutputStream(raw);String password=line(in,43);
        if(!password.matches("[A-Za-z0-9_-]{43}"))throw new IOException();
        int count=0;String previous="";
        try(Connection c=connector.open(password)) {
            password=null;frame(out,"{\"kind\":\"OPEN\",\"connections\":1}");
            while(true){String kind=line(in,8);if(kind.equals("CLOSE"))break;
                if(count>=3||count==0&&!kind.equals("METADATA")||count==1&&!Set.of("METADATA","COMPLETE").contains(kind)||count==2&&!(previous.equals("COMPLETE")&&kind.equals("COMPLETE")))throw new IOException();
                count++;previous=kind;frame(out,transaction(c,queries.load(kind),count));
            }
        }
        frame(out,"{\"kind\":\"CLOSED\",\"connections\":1,\"transactions\":"+count+"}");
    }
    public static void main(String[] args) {
        if(args.length!=0)System.exit(71);
        Thread watchdog=new Thread(()->{try{Thread.sleep(90000);}catch(InterruptedException ignored){}Runtime.getRuntime().halt(71);});watchdog.setDaemon(true);watchdog.start();
        try {
            Class.forName("org.postgresql.Driver");
            serve(System.in,System.out,password->{
                Properties p=new Properties();p.setProperty("user","isolatedrole");p.setProperty("password",password);p.setProperty("sslmode","disable");p.setProperty("connectTimeout","5");p.setProperty("socketTimeout","20");p.setProperty("ApplicationName","a119-state-f3a58362");p.setProperty("readOnlyMode","transaction");
                DriverManager.setLoginTimeout(5);
                try{return DriverManager.getConnection("jdbc:postgresql://127.0.0.1:54273/a119_owned",p);}finally{p.clear();}
            },RetainedJdbcBridge::fixedQuery);
        }catch(Throwable ignored){System.err.print("BRIDGE_UNKNOWN\n");System.exit(71);}
    }
}
