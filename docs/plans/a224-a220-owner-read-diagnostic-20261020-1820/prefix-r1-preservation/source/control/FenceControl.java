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
  public static void main(String[] args){
    String phase="INPUT",guardRefusal=null;Integer httpStatus=null,bodyBytes=null;Boolean bodyFinished=null;
    try{
      if(args.length!=0){guardRefusal="ARGUMENTS";throw new IOException("CONTROL_ARGS_REFUSED");}
      var r=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
      String capability=line(r,32),body=line(r,8192);
      if(!capability.matches("[a-f0-9]{32}")||!body.startsWith("{")||!body.endsWith("}")||r.read()!=-1){guardRefusal="INPUT_SHAPE";throw new IOException("CONTROL_INPUT_REFUSED");}
      phase="HTTP_SEND";
      var request=HttpRequest.newBuilder(TARGET).timeout(Duration.ofSeconds(35)).header("Content-Type","application/json")
        .header("X-JDY-Regression-Fence-Capability",capability).POST(HttpRequest.BodyPublishers.ofString(body)).build();
      var response=HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).connectTimeout(Duration.ofSeconds(5)).build()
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
      byte[] bytes;try(var stream=response.body()){bytes=stream.readNBytes(65537);}
      bodyBytes=bytes.length;phase="BODY_LIMIT";
      if(bytes.length>65536){guardRefusal="BODY_LIMIT";throw new IOException("CONTROL_BODY_REFUSED");}
      bodyFinished=true;
      System.out.println("{\"status\":"+response.statusCode()+",\"bodyBase64\":\""+Base64.getEncoder().encodeToString(bytes)+"\",\"bodyFinished\":true}");
    }catch(Exception ignored){
      try{System.out.println("{\"kind\":\"A220_FENCE_CONTROL_FAILURE\",\"phase\":\""+phase+"\",\"httpStatus\":"+httpStatus+",\"bodyBytes\":"+bodyBytes+",\"bodyFinished\":"+bodyFinished+",\"refusal\":\""+refusal(ignored,phase,guardRefusal)+"\"}");}catch(Exception diagnosticIgnored){}
      System.err.println("A112_NATIVE_CONTROL_FAILED");System.exit(1);
    }
  }
}
