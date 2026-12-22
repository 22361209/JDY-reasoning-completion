package com.jdy.erp.system.tenant;

import java.nio.file.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class BackupFileTest {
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
            assertThatThrownBy(()->com.jdy.erp.system.application.BackupLocationService.validateDirectory(directory.toString()))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
            assertThat(moved.resolve("artifact")).doesNotExist();
        }
    }
}
