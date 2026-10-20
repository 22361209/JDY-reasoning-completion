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
  public static void main(String[] args){
    try{
      if(args.length!=0)throw new IOException("CONTROL_ARGS_REFUSED");
      var r=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
      String capability=line(r,32),body=line(r,8192);
      if(!capability.matches("[a-f0-9]{32}")||!body.startsWith("{")||!body.endsWith("}")||r.read()!=-1)throw new IOException("CONTROL_INPUT_REFUSED");
      var request=HttpRequest.newBuilder(TARGET).timeout(Duration.ofSeconds(35)).header("Content-Type","application/json")
        .header("X-JDY-Regression-Fence-Capability",capability).POST(HttpRequest.BodyPublishers.ofString(body)).build();
      var response=HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).connectTimeout(Duration.ofSeconds(5)).build()
        .send(request,HttpResponse.BodyHandlers.ofInputStream());
      // Status survives a later body failure. This is inside the same owned tmp mount.
      String owner=Files.readString(Path.of("/run/a112/jdy-erp-regression-suite.lock/owner.json"));
      var revision=java.util.regex.Pattern.compile("\"ownerRevision\"\\s*:\\s*([0-9]+)").matcher(owner);
      if(owner.length()>1048576||!revision.find())throw new IOException("CONTROL_OWNER_REFUSED");
      Path receipt=Path.of("/run/a112/control-header-"+revision.group(1)+".json");
      byte[] header=("{\"status\":"+response.statusCode()+",\"bodyFinished\":false}\n").getBytes(StandardCharsets.UTF_8);
      Files.createFile(receipt,PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
      try(var channel=FileChannel.open(receipt,StandardOpenOption.WRITE)){var bytes=java.nio.ByteBuffer.wrap(header);while(bytes.hasRemaining())channel.write(bytes);channel.force(true);}
      try(var channel=FileChannel.open(receipt.getParent(),StandardOpenOption.READ)){channel.force(true);}
      byte[] bytes;try(var stream=response.body()){bytes=stream.readNBytes(65537);}
      if(bytes.length>65536)throw new IOException("CONTROL_BODY_REFUSED");
      System.out.println("{\"status\":"+response.statusCode()+",\"bodyBase64\":\""+Base64.getEncoder().encodeToString(bytes)+"\",\"bodyFinished\":true}");
    }catch(Exception ignored){System.err.println("A112_NATIVE_CONTROL_FAILED");System.exit(1);}
  }
}
