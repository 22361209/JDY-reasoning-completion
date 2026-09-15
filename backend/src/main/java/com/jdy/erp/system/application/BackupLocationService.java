package com.jdy.erp.system.application;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Map;
import com.jdy.erp.shared.application.OperationLogCommand;
import com.jdy.erp.shared.application.OperationLogService;
import com.jdy.erp.system.security.CurrentSessionService;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class BackupLocationService {
    private static final String KEY = "backup.default_directory";
    private final JdbcTemplate jdbc;
    private final CurrentSessionService session;
    private final OperationLogService logs;

    public BackupLocationService(@Qualifier("platformJdbcTemplate") JdbcTemplate jdbc,
                                 CurrentSessionService session, OperationLogService logs) {
        this.jdbc = jdbc;
        this.session = session;
        this.logs = logs;
    }

    public Map<String, Object> settings() {
        var values = jdbc.queryForList("SELECT setting_value FROM public.sys_setting WHERE setting_key = ?", String.class, KEY);
        return Map.of("directory", values.isEmpty() ? "" : values.getFirst());
    }

    @Transactional(transactionManager = "platformTransactionManager")
    public Map<String, Object> update(String directory) {
        var normalized = validateDirectory(directory);
        var before = settings().get("directory");
        jdbc.update("""
            INSERT INTO public.sys_setting (setting_key, setting_value, updated_by)
            VALUES (?, ?, (SELECT id FROM public.sys_user WHERE username = ?))
            ON CONFLICT (setting_key) DO UPDATE
            SET setting_value = EXCLUDED.setting_value, updated_by = EXCLUDED.updated_by,
                updated_at = now(), version = sys_setting.version + 1
            """, KEY, normalized, session.currentUsername());
        logs.logPlatform(OperationLogCommand.success("SYSTEM", "UPDATE_BACKUP_LOCATION", "sys_setting", null, KEY,
            OperationLogCommand.ActorMode.CURRENT_USER, null,
            OperationLogCommand.state(OperationLogCommand.StateField.BACKUP_DIRECTORY, before),
            OperationLogCommand.state(OperationLogCommand.StateField.BACKUP_DIRECTORY, normalized), null));
        return Map.of("directory", normalized, "message", "完整备份文件默认位置已保存。");
    }

    static String validateDirectory(String value) {
        if (value == null || value.isBlank() || value.length() > 2048 || value.chars().anyMatch(Character::isISOControl)) {
            throw invalid("请填写服务器上的备份目录绝对路径（不超过2048字符）");
        }
        try {
            var directory = Path.of(value.trim());
            if (!directory.isAbsolute() || !directory.equals(directory.normalize())) {
                throw invalid("备份目录必须为绝对路径，且不能包含 . 或 ..");
            }
            for (var current = directory; current != null; current = current.getParent()) {
                if (Files.isSymbolicLink(current)) throw invalid("备份目录及其父目录不能为符号链接");
            }
            if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) throw invalid("备份目录不存在，请先在服务器创建目录");
            var owner = directory.getFileSystem().getUserPrincipalLookupService()
                .lookupPrincipalByName(System.getProperty("user.name"));
            if (!Files.getOwner(directory, LinkOption.NOFOLLOW_LINKS).equals(owner)
                || !Files.getPosixFilePermissions(directory, LinkOption.NOFOLLOW_LINKS).equals(PosixFilePermissions.fromString("rwx------"))) {
                throw invalid("备份目录需由当前服务用户所有，权限为0700（仅本人可访问）");
            }
            // Verify an actual create/delete, leaving existing backup files untouched.
            var probe = Files.createTempFile(directory, ".jdy-write-probe-", ".tmp", PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
            Files.delete(probe);
            return directory.toString();
        } catch (InvalidPathException exception) {
            throw invalid("备份目录路径不合法");
        } catch (IOException | UnsupportedOperationException | SecurityException exception) {
            throw invalid("无法验证备份目录，请检查服务用户的访问权限及目录是否支持POSIX权限");
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
