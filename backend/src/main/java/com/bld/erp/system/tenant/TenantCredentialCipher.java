package com.bld.erp.system.tenant;

import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import static java.nio.charset.StandardCharsets.UTF_8;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public final class TenantCredentialCipher {
    private final SecretKeySpec key;

    public TenantCredentialCipher(@Value("${BLD_TENANT_CREDENTIAL_KEY:${JDY_TENANT_CREDENTIAL_KEY}}") String encoded) {
        byte[] bytes = Base64.getDecoder().decode(encoded);
        if (bytes.length != 32) throw new IllegalArgumentException("需要 256 位凭据密钥");
        key = new SecretKeySpec(bytes, "AES");
    }

    public String encrypt(String password, String identity) {
        byte[] iv = new byte[12];
        new SecureRandom().nextBytes(iv);
        var encrypted = transform(Cipher.ENCRYPT_MODE, iv, password.getBytes(UTF_8), identity);
        return Base64.getEncoder().encodeToString(java.nio.ByteBuffer.allocate(12 + encrypted.length)
            .put(iv).put(encrypted).array());
    }

    // Domain-separated AAD. Never allow ticket callers to supply a credential identity.
    public String sealTicket(String token, java.util.UUID line, long version) {
        return encrypt(token, ticketIdentity(line, version));
    }

    public String openTicket(String value, java.util.UUID line, long version) {
        return decrypt(value, ticketIdentity(line, version));
    }

    private String ticketIdentity(java.util.UUID line, long version) {
        return "BLD-PT:1:" + TenantContext.requireTenant().accountSetId() + ":" + line + ":" + version;
    }

    String decrypt(String value, String identity) {
        byte[] bytes = Base64.getDecoder().decode(value);
        if (bytes.length <= 28) throw new IllegalArgumentException("凭据无效");
        return new String(transform(Cipher.DECRYPT_MODE, java.util.Arrays.copyOf(bytes, 12),
            java.util.Arrays.copyOfRange(bytes, 12, bytes.length), identity), UTF_8);
    }

    private byte[] transform(int mode, byte[] iv, byte[] data, String identity) {
        try {
            var cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(mode, key, new GCMParameterSpec(128, iv));
            cipher.updateAAD(identity.getBytes(UTF_8));
            return cipher.doFinal(data);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("凭据认证失败");
        }
    }
}
