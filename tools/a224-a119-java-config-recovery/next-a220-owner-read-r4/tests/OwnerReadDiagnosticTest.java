import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.MalformedInputException;
import java.nio.charset.UnmappableCharacterException;
import java.nio.file.AccessDeniedException;
import java.nio.file.FileSystemException;
import java.nio.file.FileSystemLoopException;
import java.nio.file.NoSuchFileException;
import java.nio.file.NotDirectoryException;

/** Synthetic exceptions only: no main invocation, paths opened, owner, or external I/O. */
public final class OwnerReadDiagnosticTest {
    private static final String SYNTHETIC_SECRET = "SYNTHETIC_PASSWORD_TOKEN_NOT_PUBLIC";
    private static int messageReads;
    private static int checks;
    private static Stage stage = Stage.NO_SUCH_FILE;

    private enum Stage {
        NO_SUCH_FILE, ACCESS_DENIED, MALFORMED_UTF8, UNMAPPABLE_UTF8,
        NOT_DIRECTORY, FILESYSTEM_LOOP, FILESYSTEM_IO, OTHER_IO,
        SECURITY, UNCLASSIFIED, NULL_INPUT, FILE_NOT_FOUND_FALLBACK,
        CHARACTER_CODING_FALLBACK, PRIVACY
    }

    private static void require(boolean condition) {
        if (!condition) throw new AssertionError("OWNER_READ_DIAGNOSTIC_TEST_ASSERTION");
    }

    private static String sensitiveMessage() {
        messageReads++;
        return SYNTHETIC_SECRET;
    }

    private static void expect(Stage at, Throwable input, OwnerReadDiagnostic.Outcome expected) {
        stage = at;
        int before = messageReads;
        OwnerReadDiagnostic.Outcome actual = OwnerReadDiagnostic.classify(input);
        require(actual == expected);
        require(actual != null && actual.name().equals(expected.name()));
        require(!actual.name().contains(SYNTHETIC_SECRET));
        require(messageReads == before);
        checks++;
    }

    private static void run() {
        // Specialized filesystem exceptions must win over FileSystemException/IOException.
        expect(Stage.NO_SUCH_FILE, new NoSuchFileException(SYNTHETIC_SECRET) {
            @Override public String getMessage() { return sensitiveMessage(); }
            @Override public String toString() { return sensitiveMessage(); }
        }, OwnerReadDiagnostic.Outcome.NO_SUCH_FILE);
        expect(Stage.ACCESS_DENIED, new AccessDeniedException(SYNTHETIC_SECRET, SYNTHETIC_SECRET, SYNTHETIC_SECRET),
                OwnerReadDiagnostic.Outcome.ACCESS_DENIED);
        // Both coding exceptions are IOExceptions; their exact subtypes must win.
        expect(Stage.MALFORMED_UTF8, new MalformedInputException(1), OwnerReadDiagnostic.Outcome.MALFORMED_UTF8);
        expect(Stage.UNMAPPABLE_UTF8, new UnmappableCharacterException(1), OwnerReadDiagnostic.Outcome.UNMAPPABLE_UTF8);
        expect(Stage.NOT_DIRECTORY, new NotDirectoryException(SYNTHETIC_SECRET), OwnerReadDiagnostic.Outcome.NOT_DIRECTORY);
        expect(Stage.FILESYSTEM_LOOP, new FileSystemLoopException(SYNTHETIC_SECRET), OwnerReadDiagnostic.Outcome.FILESYSTEM_LOOP);
        expect(Stage.FILESYSTEM_IO, new FileSystemException(SYNTHETIC_SECRET, SYNTHETIC_SECRET, SYNTHETIC_SECRET),
                OwnerReadDiagnostic.Outcome.FILESYSTEM_IO);
        expect(Stage.OTHER_IO, new IOException(SYNTHETIC_SECRET) {
            @Override public String getMessage() { return sensitiveMessage(); }
        }, OwnerReadDiagnostic.Outcome.OTHER_IO);
        expect(Stage.SECURITY, new SecurityException(SYNTHETIC_SECRET) {
            @Override public String getMessage() { return sensitiveMessage(); }
        }, OwnerReadDiagnostic.Outcome.SECURITY);
        expect(Stage.UNCLASSIFIED, new IllegalStateException(SYNTHETIC_SECRET) {
            @Override public String getMessage() { return sensitiveMessage(); }
            @Override public String toString() { return sensitiveMessage(); }
        }, OwnerReadDiagnostic.Outcome.UNCLASSIFIED);
        expect(Stage.NULL_INPUT, null, OwnerReadDiagnostic.Outcome.UNCLASSIFIED);
        // A generic missing-file message/type must not be promoted to the NIO subtype.
        expect(Stage.FILE_NOT_FOUND_FALLBACK, new FileNotFoundException(SYNTHETIC_SECRET),
                OwnerReadDiagnostic.Outcome.OTHER_IO);
        expect(Stage.CHARACTER_CODING_FALLBACK, new CharacterCodingException(), OwnerReadDiagnostic.Outcome.OTHER_IO);
        stage = Stage.PRIVACY;
        require(checks == 13 && messageReads == 0);
    }

    public static void main(String[] args) {
        try {
            require(args.length == 0);
            run();
            System.out.println("OWNER_READ_DIAGNOSTIC_TEST PASS checks=13");
        } catch (Throwable ignored) {
            System.out.println("OWNER_READ_DIAGNOSTIC_TEST FAIL stage=" + stage.name());
            System.exit(1);
        }
    }
}
