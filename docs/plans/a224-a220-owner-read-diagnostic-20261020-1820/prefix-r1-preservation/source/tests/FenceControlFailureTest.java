import java.io.IOException;
import java.nio.charset.MalformedInputException;
import java.nio.charset.UnmappableCharacterException;
import java.nio.file.AccessDeniedException;
import java.nio.file.FileSystemException;
import java.nio.file.FileSystemLoopException;
import java.nio.file.NoSuchFileException;
import java.nio.file.NotDirectoryException;

/** Only synthetic exception classification; FenceControl.main is never called. */
public final class FenceControlFailureTest {
    private static final String SECRET = "SYNTHETIC_PASSWORD_HEADER_NEVER_PUBLIC";
    private static int messageReads;
    private static int checks;
    private static Stage stage = Stage.NO_SUCH_FILE;
    private enum Stage {
        NO_SUCH_FILE, ACCESS_DENIED, MALFORMED_UTF8, UNMAPPABLE_UTF8,
        NOT_DIRECTORY, FILESYSTEM_LOOP, FILESYSTEM_IO, OTHER_OWNER_IO,
        GUARD_PRIORITY, OTHER_PHASE_UNCHANGED, UNKNOWN_RUNTIME, NULL_ERROR, PRIVACY
    }
    private static void need(boolean condition) {
        if (!condition) throw new AssertionError("A220_FENCE_CLASSIFIER_TEST_ASSERTION");
    }
    private static String sensitiveMessage() { messageReads++; return SECRET; }
    private static void expect(Stage at, Exception error, String phase, String guard, String expected) {
        stage = at;
        int before = messageReads;
        String actual = FenceControl.refusal(error, phase, guard);
        need(expected.equals(actual));
        need(actual != null && !actual.contains(SECRET) && messageReads == before);
        checks++;
    }
    private static void run() {
        expect(Stage.NO_SUCH_FILE, new NoSuchFileException(SECRET) {
            @Override public String getMessage() { return sensitiveMessage(); }
            @Override public String toString() { return sensitiveMessage(); }
        }, "OWNER_READ", null, "OWNER_NO_SUCH_FILE");
        expect(Stage.ACCESS_DENIED, new AccessDeniedException(SECRET, SECRET, SECRET),
                "OWNER_READ", null, "OWNER_ACCESS_DENIED");
        expect(Stage.MALFORMED_UTF8, new MalformedInputException(1), "OWNER_READ", null, "OWNER_MALFORMED_UTF8");
        expect(Stage.UNMAPPABLE_UTF8, new UnmappableCharacterException(1), "OWNER_READ", null, "OWNER_UNMAPPABLE_UTF8");
        expect(Stage.NOT_DIRECTORY, new NotDirectoryException(SECRET), "OWNER_READ", null, "OWNER_NOT_DIRECTORY");
        expect(Stage.FILESYSTEM_LOOP, new FileSystemLoopException(SECRET), "OWNER_READ", null, "OWNER_FILESYSTEM_LOOP");
        expect(Stage.FILESYSTEM_IO, new FileSystemException(SECRET, SECRET, SECRET), "OWNER_READ", null, "OWNER_FILESYSTEM_IO");
        expect(Stage.OTHER_OWNER_IO, new IOException(SECRET), "OWNER_READ", null, "OWNER_IO");
        expect(Stage.GUARD_PRIORITY, new AccessDeniedException(SECRET), "OWNER_READ", "OWNER_SHAPE", "OWNER_SHAPE");
        expect(Stage.OTHER_PHASE_UNCHANGED, new NoSuchFileException(SECRET), "HTTP_SEND", null, "HTTP_IO");
        expect(Stage.UNKNOWN_RUNTIME, new IllegalStateException(SECRET) {
            @Override public String getMessage() { return sensitiveMessage(); }
            @Override public String toString() { return sensitiveMessage(); }
        }, "OWNER_READ", null, "UNCLASSIFIED");
        expect(Stage.NULL_ERROR, null, "OWNER_READ", null, "UNCLASSIFIED");
        stage = Stage.PRIVACY;
        need(checks == 12 && messageReads == 0);
    }
    public static void main(String[] args) {
        try {
            need(args.length == 0);
            run();
            System.out.println("A220_FENCE_CLASSIFIER_TEST PASS checks=12");
        } catch (Throwable ignored) {
            System.out.println("A220_FENCE_CLASSIFIER_TEST FAIL stage=" + stage.name());
            System.exit(1);
        }
    }
}
