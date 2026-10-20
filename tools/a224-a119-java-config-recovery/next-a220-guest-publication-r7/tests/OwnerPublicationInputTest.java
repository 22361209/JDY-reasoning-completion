import java.nio.charset.StandardCharsets;
/** Pure byte-boundary tests. No filesystem, HTTP, native resources or main call. */
public final class OwnerPublicationInputTest {
  private static void refuse(byte[] input,String digest)throws Exception {
    try{FenceControl.publicationText(input,digest);throw new AssertionError("INPUT_ACCEPTED");}
    catch(java.io.IOException expected){}
  }
  public static void main(String[] args)throws Exception {
    String text="汉字😀\n";
    byte[] bytes=text.getBytes(StandardCharsets.UTF_8);
    if(!FenceControl.publicationText(bytes,FenceControl.requestDigest(text)).equals(text))throw new AssertionError("UTF8_ROUNDTRIP");
    String boundary="a".repeat(1048575)+"\n";
    if(FenceControl.publicationText(boundary.getBytes(StandardCharsets.UTF_8),FenceControl.requestDigest(boundary)).length()!=1048576)throw new AssertionError("EXACT_BOUNDARY");
    refuse(new byte[1048577],"0".repeat(64));
    refuse(new byte[0],"0".repeat(64));
    refuse(new byte[]{(byte)0xc3,0x28},"0".repeat(64));
    refuse(bytes,"0".repeat(64));
    refuse(bytes,"not-a-digest");
    System.out.println("OWNER_PUBLICATION_INPUT PASS cases=7 native=0");
  }
}
