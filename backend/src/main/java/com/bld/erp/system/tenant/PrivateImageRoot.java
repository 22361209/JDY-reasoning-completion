package com.bld.erp.system.tenant;

import java.io.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.UUID;

public final class PrivateImageRoot {
    private PrivateImageRoot() {}

    private static void check(boolean condition) {
        if(!condition) throw new IllegalStateException("私图根目录未配置或权限不安全");
    }

    public static Path root() {
        var value=System.getenv("BLD_PRIVATE_ROOT");
        check(value!=null && Path.of(value).isAbsolute());
        var root=Path.of(value);
        for(Path p=root;p!=null;p=p.getParent()) check(!Files.isSymbolicLink(p));
        check(root.normalize().equals(root) && Files.isDirectory(root)
            && Files.isReadable(root) && Files.isWritable(root) && Files.isExecutable(root));
        try {
            check(java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(root)).equals("rwx------"));
        } catch(IOException e) { throw new UncheckedIOException(e); }
        return root;
    }

    static Path account(UUID account,boolean required) throws IOException {
        if(!required && System.getenv("BLD_PRIVATE_ROOT")==null) return null;
        var base=root();
        var directory=base.resolve(account.toString());
        if(Files.notExists(directory,LinkOption.NOFOLLOW_LINKS)) {
            check(!required);
            return null;
        }
        check(Files.isDirectory(directory,LinkOption.NOFOLLOW_LINKS)
            && Files.isReadable(directory) && Files.isWritable(directory) && Files.isExecutable(directory)
            && directory.toRealPath().getParent().equals(base.toRealPath()));
        protectOrders(directory);
        return directory;
    }

    private static void protectOrders(Path directory) throws IOException {
        Path orders=directory.resolve("sales-order-attachments");
        if(Files.notExists(orders,LinkOption.NOFOLLOW_LINKS)) return;
        check(Files.isDirectory(orders,LinkOption.NOFOLLOW_LINKS));
        try(var files=Files.list(orders)) {
            if(files.findAny().isPresent()) throw new IOException("订单附件尚未迁出，禁止删除账套目录");
        }
    }

    static void removeAccount(Path directory) throws IOException {
        if(directory==null) return;
        protectOrders(directory);
        // walkFileTree does not follow symlinks. Delete the link itself, never its target.
        Files.walkFileTree(directory,new SimpleFileVisitor<>() {
            @Override public FileVisitResult visitFile(Path file,BasicFileAttributes attrs) throws IOException {
                Files.delete(file);
                return FileVisitResult.CONTINUE;
            }
            @Override public FileVisitResult postVisitDirectory(Path dir,IOException error) throws IOException {
                if(error!=null) throw error;
                Files.delete(dir);
                return FileVisitResult.CONTINUE;
            }
        });
    }
}
