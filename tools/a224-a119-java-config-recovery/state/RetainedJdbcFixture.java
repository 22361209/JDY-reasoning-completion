import java.io.*;
import java.lang.reflect.*;
import java.sql.*;
import java.util.*;

/** Offline dynamic proxies only. Never loads PostgreSQL Driver or opens a socket. */
public final class RetainedJdbcFixture {
    static int opened,begun,committed,rolledBack,closed,resultClosed,statementClosed;
    static boolean wrongIdentity;
    static Object proxy(Class<?> type,InvocationHandler handler){return Proxy.newProxyInstance(type.getClassLoader(),new Class<?>[]{type},handler);}
    static Object defaultValue(Class<?> type){if(type==boolean.class)return false;if(type==int.class)return 0;if(type==long.class)return 0L;return null;}
    static Connection connection(){opened++;return (Connection)proxy(Connection.class,(p,m,a)->{
        if(m.getName().equals("close")){closed++;return null;}
        if(m.getName().equals("createStatement"))return statement();
        return defaultValue(m.getReturnType());
    });}
    static Statement statement(){return (Statement)proxy(Statement.class,(p,m,a)->{
        if(m.getName().equals("close")){statementClosed++;return null;}
        if(m.getName().equals("execute")){
            String s=(String)a[0];if(s.startsWith("BEGIN")){if(!s.equals("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"))throw new AssertionError();begun++;}
            else if(s.equals("COMMIT"))committed++;else if(s.equals("ROLLBACK"))rolledBack++;else if(!s.startsWith("SET LOCAL "))throw new AssertionError();return false;
        }
        if(m.getName().equals("executeQuery")){
            String s=(String)a[0];String[] values=s.equals(RetainedJdbcBridge.ID_SQL)?new String[]{"7698241349532549158",wrongIdentity?"9":"16384","a119_owned","isolatedrole","isolatedrole","160014","on","repeatable read"}:new String[]{"{}"};
            int[] next={0};return proxy(ResultSet.class,(r,rm,ra)->{if(rm.getName().equals("next"))return next[0]++==0;if(rm.getName().equals("getString"))return values[(Integer)ra[0]-1];if(rm.getName().equals("close")){resultClosed++;return null;}return defaultValue(rm.getReturnType());});
        }
        return defaultValue(m.getReturnType());
    });}
    static void reset(){opened=begun=committed=rolledBack=closed=resultClosed=statementClosed=0;wrongIdentity=false;}
    static void run(String commands,boolean failure) throws Exception {
        boolean failed=false;try{RetainedJdbcBridge.serve(new ByteArrayInputStream(("A".repeat(43)+"\n"+commands).getBytes()),new ByteArrayOutputStream(),p->connection(),kind->"WITH fixture AS (SELECT 1) SELECT '{}'::json");}catch(Exception e){failed=true;}
        if(failed!=failure||opened!=1||closed!=1||begun>3||statementClosed!=begun)throw new AssertionError();
    }
    public static void main(String[] args) throws Exception {
        reset();run("METADATA\nMETADATA\nCLOSE\n",false);if(begun!=2||committed!=2||resultClosed!=4)throw new AssertionError();
        reset();run("METADATA\nCOMPLETE\nCOMPLETE\nCLOSE\n",false);if(begun!=3||committed!=3)throw new AssertionError();
        reset();run("METADATA\nCOMPLETE\nCOMPLETE\nCOMPLETE\n",true);if(begun!=3)throw new AssertionError();
        reset();run("COMPLETE\n",true);if(begun!=0)throw new AssertionError();
        reset();wrongIdentity=true;run("METADATA\n",true);if(committed!=0||rolledBack!=1)throw new AssertionError();
        reset();run("METADATA\nMETADATA\nCOMPLETE\n",true);if(begun!=2)throw new AssertionError();
        System.out.println("{\"fakeJdbcScenarios\":6,\"realConnections\":0,\"passed\":true}");
    }
}
