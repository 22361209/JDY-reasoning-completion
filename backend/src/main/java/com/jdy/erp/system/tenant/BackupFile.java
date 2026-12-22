package com.jdy.erp.system.tenant;

import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.nio.file.attribute.*;
import java.util.Set;

/** All artifact IO is relative to a pinned directory descriptor, including cleanup. */
final class BackupFile implements AutoCloseable {
    private final SecureDirectoryStream<Path> directory;
    private final DarwinBackupDirectory darwin;
    private final Object key;
    private final Path path;

    BackupFile(Path file) throws IOException {
        path = file;
        var parent = file.getParent();
        key = Files.readAttributes(parent, PosixFileAttributes.class, LinkOption.NOFOLLOW_LINKS).fileKey();
        com.jdy.erp.system.application.BackupLocationService.validateDirectory(parent.toString());
        if (System.getProperty("os.name").equals("Mac OS X")) {
            directory=null;
            darwin=new DarwinBackupDirectory(parent);
            try { verify(); }
            catch (Exception e) { darwin.close(); throw e; }
            return;
        }
        darwin=null;
        var root = Files.newDirectoryStream(parent.getRoot());
        if (!(root instanceof SecureDirectoryStream<Path> current)) {
            root.close();
            throw new IOException("需要安全目录句柄");
        }
        try {
            for (Path part : parent) {
                var next = current.newDirectoryStream(part, LinkOption.NOFOLLOW_LINKS);
                current.close();
                current = next;
            }
            directory = current;
            verify();
        } catch (Exception e) {
            current.close();
            throw e;
        }
    }

    private void verify() throws IOException {
        var parent = path.getParent();
        if (darwin!=null) darwin.verify(parent);
        var attrs = darwin==null ? directory.getFileAttributeView(PosixFileAttributeView.class).readAttributes()
            : Files.readAttributes(parent,PosixFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
        if (key == null || !key.equals(attrs.fileKey()) || !parent.equals(parent.toRealPath())
            || !key.equals(Files.readAttributes(parent,PosixFileAttributes.class,LinkOption.NOFOLLOW_LINKS).fileKey())
            || !attrs.owner().equals(parent.getFileSystem().getUserPrincipalLookupService()
                .lookupPrincipalByName(System.getProperty("user.name")))
            || !attrs.permissions().equals(PosixFilePermissions.fromString("rwx------")))
            throw new IOException("备份目录身份或权限已改变");
    }

    FileChannel open(boolean create) throws IOException {
        verify();
        if (darwin!=null) return darwin.open(path.getFileName(),create);
        return (FileChannel) directory.newByteChannel(path.getFileName(),
            create ? Set.of(StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE,StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS)
                   : Set.of(StandardOpenOption.READ,LinkOption.NOFOLLOW_LINKS),
            PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
    }

    void publish(Path target) throws IOException {
        verify();
        if (!path.getParent().equals(target.getParent())) throw new IOException("备份目录不一致");
        if (darwin!=null) darwin.publish(path.getFileName(), target.getFileName());
        else directory.move(path.getFileName(), directory, target.getFileName());
    }

    void delete() throws IOException { if (darwin!=null) darwin.delete(path.getFileName()); else directory.deleteFile(path.getFileName()); }
    @Override public void close() throws IOException { if (darwin!=null) darwin.close(); else directory.close(); }
}
