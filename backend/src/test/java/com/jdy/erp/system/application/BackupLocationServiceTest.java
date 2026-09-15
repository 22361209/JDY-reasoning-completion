package com.jdy.erp.system.application;

import static org.assertj.core.api.Assertions.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

class BackupLocationServiceTest {
    @TempDir Path temp;
    Path directory;

    @BeforeEach void prepare() throws Exception {
        directory = Files.createDirectory(temp.toRealPath().resolve("备份 files"));
        Files.setPosixFilePermissions(directory, PosixFilePermissions.fromString("rwx------"));
    }

    @Test void privateDirectoryAcceptsSpacesAndPreservesExistingBackups() throws Exception {
        var existing = Files.writeString(directory.resolve("existing.dump"), "preserve existing bytes");
        assertThat(BackupLocationService.validateDirectory(" " + directory + " ")).isEqualTo(directory.toString());
        assertThat(Files.readString(existing)).isEqualTo("preserve existing bytes");
        try (var files = Files.list(directory)) { assertThat(files.toList()).containsExactly(existing); }
    }

    @Test void missingRelativeAndTraversalPathsAreRejectedWithoutCreatingDirectories() {
        for (var value : new String[]{"relative/backups", directory.resolve("missing").toString(), directory + "/../other", "", "bad\npath"}) {
            assertThatThrownBy(() -> BackupLocationService.validateDirectory(value)).isInstanceOf(ResponseStatusException.class);
        }
        assertThat(directory.resolve("missing")).doesNotExist();
    }

    @Test void symbolicLinkAndLinkedAncestorAreRejected() throws Exception {
        var link = Files.createSymbolicLink(directory.getParent().resolve("link"), directory);
        var child = Files.createDirectory(directory.resolve("child"));
        Files.setPosixFilePermissions(child, PosixFilePermissions.fromString("rwx------"));
        assertThatThrownBy(() -> BackupLocationService.validateDirectory(link.toString())).isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> BackupLocationService.validateDirectory(link.resolve("child").toString())).isInstanceOf(ResponseStatusException.class);
    }

    @Test void groupReadableOrNonWritableLocationsAreRejected() throws Exception {
        for (var permissions : new String[]{"rwxr-xr-x", "r-x------"}) {
            Files.setPosixFilePermissions(directory, PosixFilePermissions.fromString(permissions));
            assertThatThrownBy(() -> BackupLocationService.validateDirectory(directory.toString())).isInstanceOf(ResponseStatusException.class);
        }
        Files.setPosixFilePermissions(directory, PosixFilePermissions.fromString("rwx------"));
    }

    @Test void ordinaryFileCannotBeSavedAsDirectory() throws Exception {
        var file = Files.writeString(directory.resolve("file"), "data");
        assertThatThrownBy(() -> BackupLocationService.validateDirectory(file.toString())).isInstanceOf(ResponseStatusException.class);
        assertThat(Files.readString(file)).isEqualTo("data");
    }
}
