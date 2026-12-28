package com.bld.erp.system.tenant;

import java.nio.file.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class BackupFileTest {
    @Test void boundedDiagnostic() {
        String input="pg_dump: PostgreSQL://actor:private@host/db PGPASSWORD=hidden\r\nPermission\tdenied";
        assertThat(MaintenanceChannel.diagnostic(input.getBytes())).isEqualTo("permission denied");
        assertThat(MaintenanceChannel.diagnostic(("x".repeat(4096)+"connection refused").getBytes()))
            .isEqualTo("未识别的工具错误");
        assertThat(MaintenanceChannel.diagnostic(("x".repeat(4078)+"connection refused").getBytes()))
            .isEqualTo("connection refused");
        assertThat(MaintenanceChannel.diagnostic(("connection refused ".repeat(300)).getBytes()))
            .isEqualTo("connection refused");
    }

    @Test void exclusiveCreationReadOnlyAndPermissions() throws Exception {
        var dir=Files.createTempDirectory(Path.of(System.getenv("DBPT_WORK")),"secure");
        var account=Files.createDirectory(dir.resolve(java.util.UUID.randomUUID().toString()));
        var orders=Files.createDirectory(account.resolve("sales-order-attachments"));
        var original=Files.writeString(orders.resolve("order.pdf"),"original");
        assertThatThrownBy(()->PrivateImageRoot.removeAccount(account)).isInstanceOf(java.io.IOException.class);
        assertThat(original).hasContent("original");
        Files.delete(original);
        PrivateImageRoot.removeAccount(account);
        assertThat(account).doesNotExist();
        var target=dir.resolve("target");
        var file=dir.resolve("new");
        var pinned=new BackupFile(file);
        try (pinned) {
            try (var channel=pinned.open(true)) {
                channel.write(java.nio.ByteBuffer.wrap(new byte[]{42}));
                assertThatThrownBy(()->pinned.open(true)).isInstanceOf(java.io.IOException.class);
            }
            assertThat(Files.getOwner(file)).isEqualTo(Files.getOwner(dir));
            String user=System.getProperty("user.name");
            try {
                System.setProperty("user.name", "root".equals(user) ? "nobody" : "root");
                assertThatThrownBy(()->pinned.open(false)).isInstanceOf(java.io.IOException.class);
            } finally { System.setProperty("user.name", user); }
            assertThat(java.nio.file.attribute.PosixFilePermissions.toString(Files.getPosixFilePermissions(file))).isEqualTo("rw-------");
            var read=pinned.open(false);
            try (read) {
                var buffer=java.nio.ByteBuffer.allocate(1);
                assertThat(read.read(buffer)).isOne();
                assertThat(buffer.get(0)).isEqualTo((byte)42);
                assertThatThrownBy(()->read.write(buffer)).isInstanceOf(java.nio.channels.NonWritableChannelException.class);
            }
            assertThatThrownBy(()->read.read(java.nio.ByteBuffer.allocate(1))).isInstanceOf(java.nio.channels.ClosedChannelException.class);
            pinned.publish(target);
            Files.createSymbolicLink(file,target);
            assertThatThrownBy(()->pinned.open(false)).isInstanceOf(java.io.IOException.class);
            Files.setPosixFilePermissions(dir,java.nio.file.attribute.PosixFilePermissions.fromString("rwxr-x---"));
            assertThatThrownBy(()->pinned.open(true)).isInstanceOf(java.io.IOException.class);
            Files.setPosixFilePermissions(dir,java.nio.file.attribute.PosixFilePermissions.fromString("rwx------"));
        }
        assertThatThrownBy(()->pinned.open(true)).isInstanceOfAny(java.io.IOException.class,ClosedDirectoryStreamException.class);
        assertThatThrownBy(()->pinned.open(false)).isInstanceOfAny(java.io.IOException.class,ClosedDirectoryStreamException.class);
    }

    @Test void rejectReplacedParentAndLinks() throws Exception {
        var root=Path.of(System.getenv("DBPT_WORK"));
        var directory=Files.createTempDirectory(root,"original");
        var moved=root.resolve("moved");
        var file=directory.resolve("artifact");
        try (var pinned=new BackupFile(file)) {
            Files.move(directory,moved);
            Files.createDirectory(directory,java.nio.file.attribute.PosixFilePermissions.asFileAttribute(
                java.nio.file.attribute.PosixFilePermissions.fromString("rwx------")));
            assertThatThrownBy(()->pinned.open(true)).isInstanceOf(java.io.IOException.class);
            Files.delete(directory);
            Files.createSymbolicLink(directory,moved);
            assertThatThrownBy(()->new BackupFile(file)).isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
            assertThatThrownBy(()->com.bld.erp.system.application.BackupLocationService.validateDirectory(directory.toString()))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
            assertThat(moved.resolve("artifact")).doesNotExist();
        }
    }
}
