package com.bld.erp.system.tenant;

import com.sun.jna.*;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.channels.FileChannel;
import java.nio.file.*;

/** Darwin's JDK lacks SecureDirectoryStream. Use Darwin openat and duplicate the FD via devfs. */
final class DarwinBackupDirectory implements AutoCloseable {
    private interface LibC extends Library {
        int open(String path, int flags);
        int openat(int directory, String name, int flags, Object... mode);
        int renameat(int from, String name, int to, String target);
        int unlinkat(int directory, String name, int flags);
        int close(int fd);
        int geteuid();
    }
    private static final LibC C = Native.load("c",LibC.class);
    private static final int DIRECTORY=0x100000, CLOEXEC=0x1000000, NOFOLLOW_ANY=0x20000000;
    private static final int NOFOLLOW=0x100, CREATE=0x200, EXCLUSIVE=0x800, READ_WRITE=2;
    private int fd;

    DarwinBackupDirectory(Path directory) throws IOException {
        fd=C.open(directory.toString(),DIRECTORY|CLOEXEC|NOFOLLOW_ANY);
        if (fd<0) throw new IOException("无法安全打开备份目录");
    }

    void verify(Path path) throws IOException {
        var expected=Files.readAttributes(path,"unix:dev,ino",LinkOption.NOFOLLOW_LINKS);
        // sys/stat.h __DARWIN_STRUCT_STAT64 starts with dev, mode, nlink, ino and uid.
        var stat=NativeLibrary.getInstance("c").getFunction(Platform.isARM()?"fstat":"fstat$INODE64");
        try (var attributes=new Memory(256)) {
            if (stat.invokeInt(new Object[]{fd,attributes})!=0
                || attributes.getInt(0)!=((Number)expected.get("dev")).intValue()
                || attributes.getLong(8)!=((Number)expected.get("ino")).longValue()
                || (attributes.getShort(4)&07777)!=0700 || attributes.getInt(16)!=C.geteuid())
                throw new IOException("备份目录身份或权限已改变");
        }
    }

    FileChannel open(Path name,boolean create) throws IOException {
        int file=C.openat(fd,name.toString(),CLOEXEC|NOFOLLOW|(create?CREATE|EXCLUSIVE|READ_WRITE:0),0600);
        if (file<0) throw new IOException("无法安全打开备份文件");
        try {
            return new RandomAccessFile("/dev/fd/"+file,create?"rw":"r").getChannel();
        } finally {
            C.close(file);
        }
    }

    void publish(Path name, Path target) throws IOException {
        if (C.renameat(fd,name.toString(),fd,target.toString())!=0) throw new IOException("无法提交备份");
    }

    void delete(Path name) throws IOException {
        if (C.unlinkat(fd,name.toString(),0)!=0) throw new IOException("删除失败的备份制品时出错");
    }

    @Override public void close() { if (fd>=0) C.close(fd); fd=-1; }
}
