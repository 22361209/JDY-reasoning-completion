package db.migration;

import java.sql.Connection;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.UUID;

import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder.SecretKeyFactoryAlgorithm;

/** Frozen V124 storage conversion; do not delegate to evolving application services. */
public class V124__secure_user_passwords extends BaseJavaMigration {
    private static final String PREFIX = "{pbkdf2-sha256-v1}";
    private static final String DISABLED = "{disabled}";
    private static final String TOMBSTONE = "{noop}JDY_REGRESSION_FIXTURE_V1_DISABLED";

    @Override
    public Integer getChecksum() {
        // Explicit immutable migration-contract revision, not a source-file checksum.
        return 124_196_001;
    }

    @Override
    public void migrate(Context context) throws Exception {
        try {
            convert(context.getConnection());
        } catch (SQLException exception) {
            // PostgreSQL exceptions can contain parameter values or a failing row.
            throw new SQLException("V124 credential migration failed; transaction must roll back", exception.getSQLState());
        }
    }

    private void convert(Connection connection) throws SQLException {
        try (var statement = connection.createStatement()) {
            statement.execute("LOCK TABLE public.sys_user IN SHARE ROW EXCLUSIVE MODE");
        }
        var credentials = new ArrayList<Credential>();
        int unknown = 0;
        try (var statement = connection.createStatement(); var rows = statement.executeQuery("""
            SELECT id, username, password_hash, enabled, created_by, updated_by
            FROM public.sys_user ORDER BY id
            """)) {
            while (rows.next()) {
                var id = rows.getObject("id", UUID.class);
                var stored = rows.getString("password_hash");
                var username = rows.getString("username");
                var fixtureName = username.matches("r_[a-z0-9_]{1,58}_[0-9a-f]{12,32}");
                if (stored != null && (stored.equals(DISABLED) || stored.matches("\\{pbkdf2-sha256-v1\\}[0-9a-f]{96}"))) {
                    continue;
                }
                if (fixtureName && stored != null &&
                    (stored.equals(TOMBSTONE) || stored.matches("\\{noop\\}disabled-[A-Za-z0-9_-]{32}"))) {
                    if (stored.equals(TOMBSTONE) && !rows.getBoolean("enabled")
                        && id.equals(rows.getObject("created_by", UUID.class))
                        && id.equals(rows.getObject("updated_by", UUID.class))) {
                        credentials.add(new Credential(id, null));
                    } else {
                        unknown++;
                    }
                    continue;
                }
                if (stored != null && stored.startsWith("{noop}")) {
                    stored = stored.substring(6);
                } else if (stored != null && (stored.startsWith("{") || stored.startsWith("$"))) {
                    unknown++;
                    continue;
                }
                credentials.add(new Credential(id, stored == null || stored.isBlank() ? null : stored));
            }
        }
        if (unknown > 0) {
            throw new IllegalStateException("V124 unknown credential format count=" + unknown + "; no credentials changed");
        }
        var encoder = new Pbkdf2PasswordEncoder("", 16, 600_000, SecretKeyFactoryAlgorithm.PBKDF2WithHmacSHA256);
        try (var update = connection.prepareStatement("""
                 UPDATE public.sys_user SET password_hash = ?, updated_at = now(), version = version + 1
                 WHERE id = ?
                 """);
             var revoke = connection.prepareStatement("""
                 UPDATE public.sys_user SET active_session_token = NULL, active_session_started_at = NULL,
                     last_session_replaced_at = now(), session_generation = session_generation + 1
                 WHERE id = ?
                 """);
             var scopes = connection.prepareStatement("DELETE FROM public.sys_session_account_scope WHERE user_id = ?")) {
            for (var credential : credentials) {
                update.setString(1, credential.password() == null ? DISABLED : PREFIX + encoder.encode(credential.password()));
                update.setObject(2, credential.id());
                update.executeUpdate();
                if (credential.password() == null) {
                    revoke.setObject(1, credential.id());
                    revoke.executeUpdate();
                    scopes.setObject(1, credential.id());
                    scopes.executeUpdate();
                }
            }
        }
        try (var statement = connection.createStatement()) {
            statement.execute("""
                CREATE FUNCTION public.jdy_require_secure_user_password() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $guard$
                BEGIN
                    IF NEW.password_hash IS NULL OR NOT (
                        NEW.password_hash = '{disabled}' OR
                        NEW.password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
                    ) THEN
                        RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Invalid credential storage format';
                    END IF;
                    RETURN NEW;
                END;
                $guard$
                """);
            statement.execute("""
                CREATE TRIGGER trg_sys_user_secure_password BEFORE INSERT OR UPDATE OF password_hash
                ON public.sys_user FOR EACH ROW EXECUTE FUNCTION public.jdy_require_secure_user_password()
                """);
            statement.execute("""
                ALTER TABLE public.sys_user ALTER COLUMN password_hash SET NOT NULL,
                    ADD CONSTRAINT ck_sys_user_secure_password CHECK (
                        password_hash = '{disabled}' OR password_hash ~ '^[{]pbkdf2-sha256-v1[}][0-9a-f]{96}$'
                    )
                """);
        }
    }

    private record Credential(UUID id, String password) {
        @Override
        public String toString() {
            return "Credential[redacted]";
        }
    }
}
