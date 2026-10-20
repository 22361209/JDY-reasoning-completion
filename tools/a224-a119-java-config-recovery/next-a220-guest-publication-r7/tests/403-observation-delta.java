import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;

// Package-private test class: synthetic streams/exceptions only; never FenceControl.main or filesystem.
final class Observation403DeltaTest {
  private static int checks=0;
  private static void check(boolean value){if(!value)throw new AssertionError("A220_403_DELTA_ASSERTION");checks++;}
  private static byte[] bytes(String value){return value.getBytes(StandardCharsets.UTF_8);}
  private static String dto(String message){return "{\"status\":403,\"error\":\"403 FORBIDDEN\",\"message\":\""+message+"\",\"reason\":\""+message+"\"}";}
  private static final class MemoryStream extends InputStream {
    private final byte[] value;private int offset=0;boolean closed=false;int reads=0;
    MemoryStream(byte[] value){this.value=value;}
    public int read(){reads++;return offset<value.length?value[offset++]&255:-1;}
    public void close(){closed=true;}
  }
  private static final class BlockedStream extends InputStream {
    volatile boolean closed=false;
    public synchronized int read()throws IOException {while(!closed)try{wait();}catch(InterruptedException ignored){}throw new IOException("SYNTHETIC_PRIVATE_MESSAGE");}
    public synchronized void close(){closed=true;notifyAll();}
  }
  private static final class FailedStream extends InputStream {
    boolean closed=false;public int read()throws IOException{throw new IOException("SYNTHETIC_SECRET");}public void close(){closed=true;}
  }
  private static void run()throws Exception {
    String[] messages={"回归测试控制接口不可用","回归测试控制能力无效","回归恢复能力不可打开请求门","回归测试身份所有权校验失败"};
    String[] categories={"SERVER_403_CONTROL_UNAVAILABLE","SERVER_403_CAPABILITY_INVALID","SERVER_403_RECOVERY_OPEN_FORBIDDEN","SERVER_403_FIXTURE_OWNERSHIP_INVALID"};
    for(int i=0;i<messages.length;i++)check(FenceControl.serverCategory(bytes(dto(messages[i]))).equals(categories[i]));
    check(FenceControl.serverCategory(bytes(" \n"+dto(messages[0]).replace(",",", \t")+"\n")).equals(categories[0]));
    String valid=dto(messages[0]);
    for(byte[] bad:new byte[][]{bytes(valid.replace("403,","404,")),bytes(valid.replace("403 FORBIDDEN","Forbidden")),bytes(valid.replace("\"reason\":\""+messages[0]+"\"","\"reason\":\"SYNTHETIC_SECRET\"")),bytes(valid.replace("}",",\"extra\":\"SYNTHETIC_SECRET\"}")),bytes(valid.replace("}",",\"status\":403}")),bytes("<html>SYNTHETIC_SECRET</html>"),bytes(valid.replace(messages[0],"SYNTHETIC_SECRET")),bytes(valid.replace("status","st\\u0061tus")),new byte[]{(byte)0xc3,0x28},new byte[65537]})check(FenceControl.serverCategory(bad).equals("SERVER_403_UNCLASSIFIED"));
    check(FenceControl.requestDigest("abc").equals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
    String body="{\"action\":\"OPEN\",\"userId\":\"SYNTHETIC_ID\",\"username\":\"SYNTHETIC_ACTOR\",\"generation\":0}";
    check(!FenceControl.requestDigest(body).equals(FenceControl.requestDigest(body.replace("OPEN","CLOSE_AND_DRAIN"))));
    String json=FenceControl.observationJson(new Object[]{bytes(valid),bytes(valid).length,true,"NONE"},"OWNER_READ","OWNER_IO",FenceControl.requestDigest(body));
    check(json.contains("\"serverCategory\":\"SERVER_403_CONTROL_UNAVAILABLE\"")&&json.contains("\"primaryClientPhase\":\"OWNER_READ\"")&&json.contains("\"primaryClientRefusal\":\"OWNER_IO\""));
    check(!json.contains(messages[0])&&!json.contains("SYNTHETIC_ACTOR")&&!json.contains("SYNTHETIC_ID")&&json.length()<4096);
    String refused=FenceControl.observationJson(new Object[]{null,null,false,"SYNTHETIC_SECRET"},"SYNTHETIC_SECRET","SYNTHETIC_SECRET","SYNTHETIC_SECRET");
    check(!refused.contains("SYNTHETIC_SECRET")&&refused.contains("\"secondaryObservationError\":\"BODY_IO\"")&&refused.contains("\"requestBodySha256\":null"));
    MemoryStream good=new MemoryStream(bytes(valid));Object[] read=FenceControl.read403Body(good,System.nanoTime()+TimeUnit.SECONDS.toNanos(1));
    check(good.closed&&Boolean.TRUE.equals(read[2])&&read[3].equals("NONE")&&read[1].equals(bytes(valid).length));
    MemoryStream large=new MemoryStream(new byte[65537]);read=FenceControl.read403Body(large,System.nanoTime()+TimeUnit.SECONDS.toNanos(1));
    check(large.closed&&Boolean.FALSE.equals(read[2])&&read[1].equals(65537)&&read[3].equals("BODY_LIMIT"));
    FailedStream failed=new FailedStream();read=FenceControl.read403Body(failed,System.nanoTime()+TimeUnit.SECONDS.toNanos(1));
    check(failed.closed&&Boolean.FALSE.equals(read[2])&&read[3].equals("BODY_IO"));
    MemoryStream expired=new MemoryStream(bytes(valid));read=FenceControl.read403Body(expired,System.nanoTime()-1);
    check(expired.closed&&expired.reads==0&&read[3].equals("OBSERVATION_DEADLINE"));
    BlockedStream blocked=new BlockedStream();long start=System.nanoTime();read=FenceControl.read403Body(blocked,start+TimeUnit.MILLISECONDS.toNanos(25));
    check(blocked.closed&&Boolean.FALSE.equals(read[2])&&read[3].equals("BODY_TIMEOUT")&&System.nanoTime()-start<TimeUnit.SECONDS.toNanos(2));
    List<String> events=new ArrayList<>();Object original=new Object();Object[] primary={original};
    FenceControl.emitPrimaryThenObserve(()->events.add("PRIMARY_FLUSHED"),()->{events.add("OBSERVATION");throw new IOException("SYNTHETIC_SECRET");});
    check(events.equals(List.of("PRIMARY_FLUSHED","OBSERVATION"))&&primary[0]==original);
  }
  public static void main(String[] args){try{if(args.length!=0)throw new AssertionError();run();System.out.println("{\"kind\":\"A220_403_JAVA_DELTA\",\"status\":\"PASS\",\"checks\":"+checks+"}");}catch(Throwable ignored){System.out.println("{\"kind\":\"A220_403_JAVA_DELTA\",\"status\":\"FAIL\"}");System.exit(1);}}
}
