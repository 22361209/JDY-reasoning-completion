package com.bld.erp.system.security;

import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder.SecretKeyFactoryAlgorithm;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Versioned credential storage. Never add a plaintext fallback to matches. */
@Service
public class PasswordHashService {
    public static final String PREFIX = "{pbkdf2-sha256-v1}";
    public static final String DISABLED = "{disabled}";
    private static final int MAX_PASSWORD_LENGTH = 1024;
    private final Pbkdf2PasswordEncoder encoder = new Pbkdf2PasswordEncoder(
        "", 16, 600_000, SecretKeyFactoryAlgorithm.PBKDF2WithHmacSHA256
    );

    public String requireInput(String password) {
        if (password == null || password.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "密码不能为空");
        }
        if (password.length() > MAX_PASSWORD_LENGTH) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "密码长度不能超过1024个字符");
        }
        return password;
    }

    public String encode(String password) {
        return PREFIX + encoder.encode(requireInput(password));
    }

    public boolean matches(String password, String encoded) {
        if (password == null || password.isBlank() || password.length() > MAX_PASSWORD_LENGTH
            || encoded == null || !encoded.matches("\\{pbkdf2-sha256-v1\\}[0-9a-f]{96}")) {
            return false;
        }
        return encoder.matches(password, encoded.substring(PREFIX.length()));
    }
}
