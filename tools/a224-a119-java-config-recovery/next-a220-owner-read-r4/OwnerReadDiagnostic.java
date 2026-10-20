import java.io.IOException;
import java.nio.charset.MalformedInputException;
import java.nio.charset.StandardCharsets;
import java.nio.charset.UnmappableCharacterException;
import java.nio.file.AccessDeniedException;
import java.nio.file.FileSystemException;
import java.nio.file.FileSystemLoopException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.NotDirectoryException;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Map;
import java.util.Set;

/** Fixed read-only owner I/O classification; never a fence or owner JSON validator. */
public final class OwnerReadDiagnostic {
    private static final Path ROOT = Path.of("/run/a112");
    private static final Path LOCK = ROOT.resolve("jdy-erp-regression-suite.lock");
    private static final Path OWNER = LOCK.resolve("owner.json");
    private static final long MAX_BYTES = 1024L * 1024L;
    private static final long EXPECTED_UID = 501L;
    private static final Set<PosixFilePermission> DIRECTORY_MODE = Set.of(
        PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE,
        PosixFilePermission.OWNER_EXECUTE);
    private static final Set<PosixFilePermission> FILE_MODE = Set.of(
        PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE);
    private static final String ATTRIBUTES =
        "unix:isRegularFile,isDirectory,isSymbolicLink,size,permissions,uid,gid,nlink,dev,ino,fileKey,lastModifiedTime,ctime";

    enum Stage { INPUT, BOUNDARY, OWNER_READ, POST_READ, COMPLETE, UNCLASSIFIED }
    enum Outcome {
        READ_OK, NO_SUCH_FILE, ACCESS_DENIED, MALFORMED_UTF8, UNMAPPABLE_UTF8,
        NOT_DIRECTORY, FILESYSTEM_LOOP, FILESYSTEM_IO, OTHER_IO, SECURITY,
        UNCLASSIFIED, BOUNDARY_REFUSED, CHANGED_DURING_READ
    }

    // Package-visible, pure, and independent of main, filesystem, and private data.
    static Outcome classify(Throwable error) {
        if (error instanceof BoundaryFailure) return Outcome.BOUNDARY_REFUSED;
        if (error instanceof NoSuchFileException) return Outcome.NO_SUCH_FILE;
        if (error instanceof AccessDeniedException) return Outcome.ACCESS_DENIED;
        if (error instanceof MalformedInputException) return Outcome.MALFORMED_UTF8;
        if (error instanceof UnmappableCharacterException) return Outcome.UNMAPPABLE_UTF8;
        if (error instanceof NotDirectoryException) return Outcome.NOT_DIRECTORY;
        if (error instanceof FileSystemLoopException) return Outcome.FILESYSTEM_LOOP;
        if (error instanceof FileSystemException) return Outcome.FILESYSTEM_IO;
        if (error instanceof IOException) return Outcome.OTHER_IO;
        if (error instanceof SecurityException) return Outcome.SECURITY;
        return Outcome.UNCLASSIFIED;
    }

    private static final class BoundaryFailure extends Exception {
        BoundaryFailure() { super(null, null, false, false); }
    }

    private record Metadata(
        boolean regular, boolean directory, boolean symbolicLink, long size,
        Set<?> permissions, long uid, long gid, long links, long device, long inode,
        Object fileKey, FileTime modified, FileTime changed
    ) { }

    private static void require(boolean condition) throws BoundaryFailure {
        if (!condition) throw new BoundaryFailure();
    }

    private static long number(Map<String, Object> values, String key) throws BoundaryFailure {
        Object value = values.get(key);
        require(value instanceof Integer || value instanceof Long);
        return ((Number) value).longValue();
    }

    private static boolean flag(Map<String, Object> values, String key) throws BoundaryFailure {
        Object value = values.get(key);
        require(value instanceof Boolean);
        return (Boolean) value;
    }

    private static Metadata metadata(Path path) throws IOException, BoundaryFailure {
        Map<String, Object> values = Files.readAttributes(path, ATTRIBUTES, LinkOption.NOFOLLOW_LINKS);
        require(values.get("permissions") instanceof Set<?>);
        require(values.get("fileKey") != null);
        require(values.get("lastModifiedTime") instanceof FileTime);
        require(values.get("ctime") instanceof FileTime);
        return new Metadata(
            flag(values, "isRegularFile"), flag(values, "isDirectory"), flag(values, "isSymbolicLink"),
            number(values, "size"), Set.copyOf((Set<?>) values.get("permissions")),
            number(values, "uid"), number(values, "gid"), number(values, "nlink"),
            number(values, "dev"), number(values, "ino"), values.get("fileKey"),
            (FileTime) values.get("lastModifiedTime"), (FileTime) values.get("ctime"));
    }

    private static void requireDirectory(Metadata value) throws BoundaryFailure {
        require(value.directory() && !value.symbolicLink() && value.uid() == EXPECTED_UID
            && value.permissions().equals(DIRECTORY_MODE));
    }

    private static void requireOwner(Metadata value) throws BoundaryFailure {
        require(value.regular() && !value.symbolicLink() && value.uid() == EXPECTED_UID
            && value.permissions().equals(FILE_MODE) && value.links() == 1
            && value.size() >= 0 && value.size() <= MAX_BYTES);
    }

    public static void main(String[] args) {
        Stage stage = Stage.INPUT;
        Outcome outcome = Outcome.UNCLASSIFIED;
        Long bytes = null;
        Integer charCount = null;
        boolean readAttempted = false, stable = false, metadataValid = false;
        Metadata rootBefore = null, lockBefore = null, ownerBefore = null;
        try {
            require(args != null && args.length == 0);
            stage = Stage.BOUNDARY;
            rootBefore = metadata(ROOT);
            lockBefore = metadata(LOCK);
            requireDirectory(rootBefore);
            requireDirectory(lockBefore);
            stage = Stage.BOUNDARY;
            ownerBefore = metadata(OWNER);
            requireOwner(ownerBefore);
            metadataValid = true;
            bytes = ownerBefore.size();
            stage = Stage.OWNER_READ;
            readAttempted = true;
            // Exactly the original control's UTF-8 primitive, once and at a fixed path.
            // The caller must freeze all writers; read-only bind alone cannot freeze a host writer.
            String owner = Files.readString(OWNER, StandardCharsets.UTF_8);
            require(owner.length() <= MAX_BYTES);
            charCount = owner.length();
            outcome = Outcome.READ_OK;
        } catch (Throwable first) {
            outcome = classify(first);
        } finally {
            if (readAttempted) {
                try {
                    Metadata rootAfter = metadata(ROOT);
                    Metadata lockAfter = metadata(LOCK);
                    Metadata ownerAfter = metadata(OWNER);
                    requireDirectory(rootAfter);
                    requireDirectory(lockAfter);
                    requireOwner(ownerAfter);
                    // atime is deliberately excluded: this tool's read may update it.
                    stable = rootBefore.equals(rootAfter) && lockBefore.equals(lockAfter)
                        && ownerBefore.equals(ownerAfter);
                    if (outcome == Outcome.READ_OK && !stable) {
                        stage = Stage.POST_READ;
                        outcome = Outcome.CHANGED_DURING_READ;
                    }
                } catch (Throwable secondary) {
                    stable = false;
                    // Preserve a read exception as primary; post-check errors cannot replace it.
                    if (outcome == Outcome.READ_OK) {
                        stage = Stage.POST_READ;
                        outcome = classify(secondary);
                    }
                }
            }
        }
        if (outcome == Outcome.READ_OK) {
            if (metadataValid && stable) stage = Stage.COMPLETE;
            else { stage = Stage.POST_READ; outcome = Outcome.BOUNDARY_REFUSED; }
        }
        // Enum identifiers and primitive scalars only. Never exceptions, owner text, paths, or hashes.
        System.out.println("{\"kind\":\"A220_OWNER_READ_DIAGNOSTIC\",\"stage\":\"" + stage.name() + "\",\"outcome\":\"" + outcome.name()
            + "\",\"bytes\":" + bytes + ",\"charCount\":" + charCount
            + ",\"readAttempted\":" + readAttempted + ",\"stable\":" + stable
            + ",\"metadataValid\":" + metadataValid + "}");
        if (outcome != Outcome.READ_OK) System.exit(1);
    }
}
