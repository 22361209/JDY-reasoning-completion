import java.io.*;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import java.nio.channels.FileChannel;
public final class FenceControl {
  private static final int OWNER_LIMIT=1048576;
  private static java.nio.file.attribute.PosixFileAttributes privateDirectory(Path path)throws IOException {
    var value=Files.readAttributes(path,java.nio.file.attribute.PosixFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
    if(!value.isDirectory()||value.isSymbolicLink()||value.fileKey()==null
      ||!path.toRealPath().equals(path)||!value.permissions().equals(PosixFilePermissions.fromString("rwx------"))
      ||!Integer.valueOf(501).equals(Files.getAttribute(path,"unix:uid",LinkOption.NOFOLLOW_LINKS)))throw new IOException("OWNER_BOUNDARY");
    return value;
  }
  private static boolean sameDirectory(java.nio.file.attribute.PosixFileAttributes a,java.nio.file.attribute.PosixFileAttributes b){
    return a.fileKey().equals(b.fileKey())&&a.owner().equals(b.owner())&&a.permissions().equals(b.permissions());
  }
  private static java.nio.file.attribute.PosixFileAttributes privateOwnerFile(Path path,java.nio.file.attribute.UserPrincipal owner)throws IOException {
    var value=Files.readAttributes(path,java.nio.file.attribute.PosixFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
    if(!value.isRegularFile()||value.isSymbolicLink()||value.fileKey()==null||value.size()>OWNER_LIMIT||!value.owner().equals(owner)
      ||!value.permissions().equals(PosixFilePermissions.fromString("rw-------"))
      ||!Integer.valueOf(1).equals(Files.getAttribute(path,"unix:nlink",LinkOption.NOFOLLOW_LINKS)))throw new IOException("OWNER_BOUNDARY");
    return value;
  }
  private static java.nio.file.attribute.PosixFileAttributes optionalOwnerFile(Path path,java.nio.file.attribute.UserPrincipal owner)throws IOException {
    try{return privateOwnerFile(path,owner);}catch(NoSuchFileException absent){return null;}
  }
  private static boolean sameOwnerFile(java.nio.file.attribute.PosixFileAttributes a,java.nio.file.attribute.PosixFileAttributes b){
    return a==null?b==null:b!=null&&a.fileKey().equals(b.fileKey())&&a.size()==b.size()
      &&a.lastModifiedTime().equals(b.lastModifiedTime())&&a.owner().equals(b.owner())&&a.permissions().equals(b.permissions());
  }
  static String publicationText(byte[] bytes,String digest)throws Exception {
    if(!digest.matches("[a-f0-9]{64}"))throw new IOException("OWNER_INPUT");
    if(bytes.length==0||bytes.length>OWNER_LIMIT)throw new IOException("OWNER_INPUT");
    String text=StandardCharsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
      .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(bytes)).toString();
    if(text.length()>OWNER_LIMIT||!digest.equals(requestDigest(text)))throw new IOException("OWNER_INPUT");
    return text;
  }
  private static void publishOwner(String digest)throws Exception {
    if(!digest.matches("[a-f0-9]{64}"))throw new IOException("OWNER_INPUT");
    byte[] bytes=System.in.readNBytes(OWNER_LIMIT+1);String text=publicationText(bytes,digest);
    Path mount=Path.of("/run/a112"),directory=mount.resolve("jdy-erp-regression-suite.lock"),target=directory.resolve("owner.json");
    var mountBefore=privateDirectory(mount);var directoryBefore=privateDirectory(directory);
    if(!mountBefore.owner().equals(directoryBefore.owner()))throw new IOException("OWNER_BOUNDARY");
    var previous=optionalOwnerFile(target,directoryBefore.owner());
    Path pending=directory.resolve("owner-"+java.util.UUID.randomUUID()+".pending");
    java.nio.file.attribute.PosixFileAttributes created;
    try(var channel=FileChannel.open(pending,java.util.Set.of(StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS),
        PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))){
      var buffer=java.nio.ByteBuffer.wrap(bytes);while(buffer.hasRemaining())channel.write(buffer);channel.force(true);
      created=privateOwnerFile(pending,directoryBefore.owner());
      if(created.size()!=bytes.length)throw new IOException("OWNER_BOUNDARY");
    }
    // There is one admitted publisher. These snapshots reject observed drift;
    // ATOMIC_MOVE is not represented as an OS conditional-rename primitive.
    if(!sameDirectory(mountBefore,privateDirectory(mount))||!sameDirectory(directoryBefore,privateDirectory(directory))
      ||!sameOwnerFile(previous,optionalOwnerFile(target,directoryBefore.owner()))
      ||!sameOwnerFile(created,privateOwnerFile(pending,directoryBefore.owner())))throw new IOException("OWNER_BOUNDARY");
    Files.move(pending,target,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
    try(var channel=FileChannel.open(directory,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){channel.force(true);}
    var published=privateOwnerFile(target,directoryBefore.owner());
    if(!sameOwnerFile(created,published))throw new IOException("OWNER_BOUNDARY");
    byte[] observed;try(var stream=Files.newInputStream(target,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){observed=stream.readNBytes(OWNER_LIMIT+1);}
    if(!java.util.Arrays.equals(bytes,observed)||!sameOwnerFile(published,privateOwnerFile(target,directoryBefore.owner()))
      ||!sameDirectory(mountBefore,privateDirectory(mount))||!sameDirectory(directoryBefore,privateDirectory(directory)))throw new IOException("OWNER_BOUNDARY");
    System.out.println("{\"kind\":\"A220_OWNER_PUBLICATION\",\"sha256\":\""+digest+"\",\"utf8Bytes\":"+bytes.length+",\"utf16Units\":"+text.length()+"}");
    System.out.flush();
  }
  private static void publicationMain(String digest){
    try{publishOwner(digest);}
    catch(Exception error){
      String code=error instanceof NoSuchFileException?"PATH_ABSENT":error instanceof AccessDeniedException?"ACCESS_DENIED":
        error instanceof AtomicMoveNotSupportedException?"ATOMIC_MOVE_UNSUPPORTED":error instanceof FileSystemException?"FILESYSTEM_IO":"REFUSED";
      System.out.println("{\"kind\":\"A220_OWNER_PUBLICATION_FAILURE\",\"code\":\""+code+"\"}");System.out.flush();
      System.err.println("A220_OWNER_PUBLICATION_FAILED");System.err.flush();System.exit(1);
    }
  }
  private static final URI TARGET=URI.create("http://127.0.0.1:8080/api/system/regression-request-fence");
  private static String line(BufferedReader r,int max)throws IOException {
    StringBuilder b=new StringBuilder();int c;
    while((c=r.read())!=-1&&c!='\n'){if(b.length()>=max)throw new IOException("CONTROL_INPUT_REFUSED");b.append((char)c);}
    if(c==-1)throw new IOException("CONTROL_INPUT_REFUSED");return b.toString();
  }
  static String refusal(Exception error,String phase,String guardRefusal) {
    if(guardRefusal!=null)return guardRefusal;
    if(error instanceof HttpConnectTimeoutException)return "HTTP_CONNECT_TIMEOUT";
    if(error instanceof HttpTimeoutException)return "HTTP_TIMEOUT";
    if("HTTP_SEND".equals(phase)&&error instanceof java.net.ConnectException)return "HTTP_CONNECT";
    if("HEADER_PERSIST".equals(phase)&&error instanceof FileAlreadyExistsException)return "HEADER_EXISTS";
    if(error instanceof IOException) {
      if("INPUT".equals(phase))return "INPUT_IO";
      if("HTTP_SEND".equals(phase))return "HTTP_IO";
      if("OWNER_READ".equals(phase)) {
        if(error instanceof NoSuchFileException)return "OWNER_NO_SUCH_FILE";
        if(error instanceof AccessDeniedException)return "OWNER_ACCESS_DENIED";
        if(error instanceof java.nio.charset.MalformedInputException)return "OWNER_MALFORMED_UTF8";
        if(error instanceof java.nio.charset.UnmappableCharacterException)return "OWNER_UNMAPPABLE_UTF8";
        if(error instanceof NotDirectoryException)return "OWNER_NOT_DIRECTORY";
        if(error instanceof FileSystemLoopException)return "OWNER_FILESYSTEM_LOOP";
        if(error instanceof FileSystemException)return "OWNER_FILESYSTEM_IO";
        return "OWNER_IO";
      }
      if("HEADER_PERSIST".equals(phase))return "HEADER_IO";
      if("BODY_READ".equals(phase))return "BODY_IO";
    }
    return "UNCLASSIFIED";
  }

  static String requestDigest(String body) {
    try{return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(body.getBytes(StandardCharsets.UTF_8)));}
    catch(java.security.GeneralSecurityException ignored){return null;}
  }
  static String serverCategory(byte[] bytes) {
    if(bytes==null||bytes.length>65536)return "SERVER_403_UNCLASSIFIED";
    String text;try{text=StandardCharsets.UTF_8.newDecoder().onMalformedInput(java.nio.charset.CodingErrorAction.REPORT).onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT).decode(java.nio.ByteBuffer.wrap(bytes)).toString();}catch(Exception ignored){return "SERVER_403_UNCLASSIFIED";}
    // Exact source LinkedHashMap DTO only. Ambiguous/escaped/extra-key shapes stay unclassified.
    StringBuilder compact=new StringBuilder();boolean quoted=false;
    for(int i=0;i<text.length();i++){char c=text.charAt(i);if(quoted){if(c=='\\'||c<32)return "SERVER_403_UNCLASSIFIED";if(c=='"')quoted=false;compact.append(c);}else{if(c=='"')quoted=true;if(c!=' '&&c!='\t'&&c!='\r'&&c!='\n')compact.append(c);}}
    if(quoted)return "SERVER_403_UNCLASSIFIED";
    String[] messages={"回归测试控制接口不可用","回归测试控制能力无效","回归恢复能力不可打开请求门","回归测试身份所有权校验失败"};
    String[] categories={"SERVER_403_CONTROL_UNAVAILABLE","SERVER_403_CAPABILITY_INVALID","SERVER_403_RECOVERY_OPEN_FORBIDDEN","SERVER_403_FIXTURE_OWNERSHIP_INVALID"};
    for(int i=0;i<messages.length;i++){String expected="{\"status\":403,\"error\":\"403 FORBIDDEN\",\"message\":\""+messages[i]+"\",\"reason\":\""+messages[i]+"\"}";if(expected.contentEquals(compact))return categories[i];}
    return "SERVER_403_UNCLASSIFIED";
  }
  static Object[] read403Body(InputStream stream,long deadlineNanos) {
    long remaining=Math.min(deadlineNanos-System.nanoTime(),java.util.concurrent.TimeUnit.SECONDS.toNanos(2));
    if(remaining<=0){try{stream.close();}catch(Exception ignored){}return new Object[]{null,null,false,"OBSERVATION_DEADLINE"};}
    var pool=java.util.concurrent.Executors.newSingleThreadExecutor(Thread.ofVirtual().factory());
    var task=pool.submit(()->stream.readNBytes(65537));
    try{byte[] bytes=task.get(remaining,java.util.concurrent.TimeUnit.NANOSECONDS);return new Object[]{bytes,bytes.length,bytes.length<=65536,bytes.length<=65536?"NONE":"BODY_LIMIT"};}
    catch(java.util.concurrent.TimeoutException ignored){return new Object[]{null,null,false,"BODY_TIMEOUT"};}
    catch(InterruptedException ignored){Thread.currentThread().interrupt();return new Object[]{null,null,false,"BODY_IO"};}
    catch(Exception ignored){return new Object[]{null,null,false,"BODY_IO"};}
    finally{task.cancel(true);try{stream.close();}catch(Exception ignored){}pool.shutdownNow();}
  }
  private static String fixedOrNull(String value,java.util.Set<String> allowed){return value!=null&&allowed.contains(value)?"\""+value+"\"":"null";}
  static String observationJson(Object[] observation,String phase,String refusal,String digest) {
    byte[] bytes=observation[0] instanceof byte[] b?b:null;Integer count=observation[1] instanceof Integer n&&n>=0&&n<=65537?n:null;boolean finished=Boolean.TRUE.equals(observation[2]);
    String error=observation[3] instanceof String code&&java.util.Set.of("NONE","BODY_TIMEOUT","BODY_IO","BODY_LIMIT","OBSERVATION_DEADLINE").contains(code)?code:"BODY_IO";
    String category=finished&&"NONE".equals(error)?serverCategory(bytes):"SERVER_403_UNCLASSIFIED";
    String p=fixedOrNull(phase,java.util.Set.of("INPUT","HTTP_SEND","OWNER_READ","HEADER_PERSIST","BODY_READ","BODY_LIMIT"));
    String r=fixedOrNull(refusal,java.util.Set.of("ARGUMENTS","INPUT_SHAPE","INPUT_IO","OWNER_SHAPE","BODY_LIMIT","HTTP_CONNECT_TIMEOUT","HTTP_CONNECT","HTTP_TIMEOUT","HTTP_IO","HEADER_EXISTS","OWNER_IO","OWNER_NO_SUCH_FILE","OWNER_ACCESS_DENIED","OWNER_MALFORMED_UTF8","OWNER_UNMAPPABLE_UTF8","OWNER_NOT_DIRECTORY","OWNER_FILESYSTEM_LOOP","OWNER_FILESYSTEM_IO","HEADER_IO","BODY_IO","UNCLASSIFIED"));
    String d=digest!=null&&digest.matches("[a-f0-9]{64}")?"\""+digest+"\"":"null";
    return "{\"kind\":\"A220_FIRST_403_OBSERVATION\",\"status\":403,\"serverCategory\":\""+category+"\",\"bodyByteCount\":"+count+",\"bodyFinished\":"+finished+",\"secondaryObservationError\":\""+error+"\",\"primaryClientPhase\":"+p+",\"primaryClientRefusal\":"+r+",\"requestBodySha256\":"+d+"}";
  }
  static void emitPrimaryThenObserve(Runnable emit,java.util.concurrent.Callable<?> observe){emit.run();try{observe.call();}catch(Exception ignored){}}
  private static void observe403(HttpResponse<InputStream> response,byte[] knownBody,boolean readAttempted,long deadline,String phase,String refusal,String digest)throws Exception {
    if(response==null||response.statusCode()!=403)return;
    Object[] observation=knownBody!=null?new Object[]{knownBody,knownBody.length,knownBody.length<=65536,knownBody.length<=65536?"NONE":"BODY_LIMIT"}:readAttempted?new Object[]{null,null,false,"BODY_IO"}:read403Body(response.body(),deadline);
    byte[] output=(observationJson(observation,phase,refusal,digest)+"\n").getBytes(StandardCharsets.UTF_8);
    Path target=Path.of("/run/a112/a220-first-403-observation.json");
    try(var channel=FileChannel.open(target,java.util.Set.of(StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE,LinkOption.NOFOLLOW_LINKS),PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))){var buffer=java.nio.ByteBuffer.wrap(output);while(buffer.hasRemaining())channel.write(buffer);channel.force(true);}
    try(var channel=FileChannel.open(target.getParent(),StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)){channel.force(true);}
  }
  public static void main(String[] args){
    if(args.length==2&&"--publish-owner".equals(args[0])){publicationMain(args[1]);return;}
    String phase="INPUT",guardRefusal=null,requestBodySha256=null;Integer httpStatus=null,bodyBytes=null;Boolean bodyFinished=null;
    HttpResponse<InputStream> response=null;byte[] observedBody=null;boolean bodyReadAttempted=false;long requestDeadline=0;
    try{
      if(args.length!=0){guardRefusal="ARGUMENTS";throw new IOException("CONTROL_ARGS_REFUSED");}
      var r=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
      String capability=line(r,32),body=line(r,8192);
      if(!capability.matches("[a-f0-9]{32}")||!body.startsWith("{")||!body.endsWith("}")||r.read()!=-1){guardRefusal="INPUT_SHAPE";throw new IOException("CONTROL_INPUT_REFUSED");}
      requestBodySha256=requestDigest(body);phase="HTTP_SEND";requestDeadline=System.nanoTime()+Duration.ofSeconds(35).toNanos();
      var request=HttpRequest.newBuilder(TARGET).timeout(Duration.ofSeconds(35)).header("Content-Type","application/json")
        .header("X-JDY-Regression-Fence-Capability",capability).POST(HttpRequest.BodyPublishers.ofString(body)).build();
      response=HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).connectTimeout(Duration.ofSeconds(5)).build()
        .send(request,HttpResponse.BodyHandlers.ofInputStream());
      httpStatus=response.statusCode();bodyFinished=false;phase="OWNER_READ";
      // Status survives a later body failure. This is inside the same owned tmp mount.
      String owner=Files.readString(Path.of("/run/a112/jdy-erp-regression-suite.lock/owner.json"));
      var revision=java.util.regex.Pattern.compile("\"ownerRevision\"\\s*:\\s*([0-9]+)").matcher(owner);
      if(owner.length()>1048576||!revision.find()){guardRefusal="OWNER_SHAPE";throw new IOException("CONTROL_OWNER_REFUSED");}
      phase="HEADER_PERSIST";
      Path receipt=Path.of("/run/a112/control-header-"+revision.group(1)+".json");
      byte[] header=("{\"status\":"+response.statusCode()+",\"bodyFinished\":false}\n").getBytes(StandardCharsets.UTF_8);
      Files.createFile(receipt,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
      try(var channel=FileChannel.open(receipt,StandardOpenOption.WRITE)){var bytes=java.nio.ByteBuffer.wrap(header);while(bytes.hasRemaining())channel.write(bytes);channel.force(true);}
      try(var channel=FileChannel.open(receipt.getParent(),StandardOpenOption.READ)){channel.force(true);}
      phase="BODY_READ";
      bodyReadAttempted=true;byte[] bytes;try(var stream=response.body()){bytes=stream.readNBytes(65537);}observedBody=bytes;
      bodyBytes=bytes.length;phase="BODY_LIMIT";
      if(bytes.length>65536){guardRefusal="BODY_LIMIT";throw new IOException("CONTROL_BODY_REFUSED");}
      bodyFinished=true;
      System.out.println("{\"status\":"+response.statusCode()+",\"bodyBase64\":\""+Base64.getEncoder().encodeToString(bytes)+"\",\"bodyFinished\":true}");
      if(response.statusCode()==403){System.out.flush();try{observe403(response,observedBody,true,requestDeadline,null,null,requestBodySha256);}catch(Exception observationIgnored){}}
    }catch(Exception ignored){
      final String primaryPhase=phase,primaryRefusal=refusal(ignored,phase,guardRefusal);final Integer primaryStatus=httpStatus,primaryBytes=bodyBytes;final Boolean primaryFinished=bodyFinished;
      final HttpResponse<InputStream> sameResponse=response;final byte[] sameBytes=observedBody;final boolean attempted=bodyReadAttempted;final long deadline=requestDeadline;final String digest=requestBodySha256;
      emitPrimaryThenObserve(()->{try{System.out.println("{\"kind\":\"A220_FENCE_CONTROL_FAILURE\",\"phase\":\""+primaryPhase+"\",\"httpStatus\":"+primaryStatus+",\"bodyBytes\":"+primaryBytes+",\"bodyFinished\":"+primaryFinished+",\"refusal\":\""+primaryRefusal+"\"}");System.out.flush();}catch(Exception diagnosticIgnored){}System.err.println("A112_NATIVE_CONTROL_FAILED");System.err.flush();},()->{observe403(sameResponse,sameBytes,attempted,deadline,primaryPhase,primaryRefusal,digest);return null;});
      System.exit(1);
    }
  }
}
