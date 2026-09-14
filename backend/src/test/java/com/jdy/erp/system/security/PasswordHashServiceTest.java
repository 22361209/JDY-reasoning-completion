package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class PasswordHashServiceTest {
    private final PasswordHashService passwords = new PasswordHashService();

    @Test
    void saltsAreIndependentAndPasswordsKeepUnicodeSpacesAndLongSuffixes() {
        for (var password : Arrays.asList("  帐号🔒 Password1!  ", "A1!" + "x".repeat(100))) {
            var first = passwords.encode(password);
            var second = passwords.encode(password);
            assertThat(first).matches("\\{pbkdf2-sha256-v1\\}[0-9a-f]{96}").isNotEqualTo(second);
            assertThat(passwords.matches(password, first)).isTrue();
            assertThat(passwords.matches(password, second)).isTrue();
            assertThat(passwords.matches(password + "different", first)).isFalse();
            assertThat(passwords.matches(password.strip(), first)).isEqualTo(password.equals(password.strip()));
        }
    }

    @Test
    void rejectsBlankUnknownPlaintextAndMalformedFormats() {
        var valid = passwords.encode("A196!CorrectPassword");
        for (var input : Arrays.asList(null, "", " \t\n", "x".repeat(1025))) {
            assertThat(passwords.matches(input, valid)).isFalse();
            assertThatThrownBy(() -> passwords.encode(input)).isInstanceOf(ResponseStatusException.class);
        }
        for (var stored : Arrays.asList(null, "", " ", "{noop}A196!CorrectPassword", "A196!CorrectPassword",
            "{disabled}", "{unknown}abc", "$2a$12$bad", valid + "0", valid.substring(0, valid.length() - 1),
            valid.substring(0, PasswordHashService.PREFIX.length()) + "g".repeat(96))) {
            assertThat(passwords.matches("A196!CorrectPassword", stored)).isFalse();
        }
    }

    @Test
    void nodeFixtureEncoderMatchesTheJavaWireFormat() throws Exception {
        var process = new ProcessBuilder("node", "--input-type=module", "-e", """
            import { encodePassword } from '../scripts/helpers/password-hash.mjs';
            process.stdout.write(encodePassword('  A196!密码🔒  '));
            """).start();
        var encoded = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        assertThat(process.waitFor()).isZero();
        assertThat(passwords.matches("  A196!密码🔒  ", encoded)).isTrue();
    }
}
