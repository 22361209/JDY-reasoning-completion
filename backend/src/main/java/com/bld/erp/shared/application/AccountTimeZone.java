package com.bld.erp.shared.application;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Objects;

/**
 * Single account-set timezone formatting entry point for all PDF, Excel, CSV and print outputs.
 */
public final class AccountTimeZone {
    public static final ZoneId DEFAULT_ZONE = ZoneId.of("Asia/Shanghai");
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");

    private AccountTimeZone() {}

    public static ZoneId currentZone() {
        return com.bld.erp.system.tenant.TenantContext.timeZone().orElse(DEFAULT_ZONE);
    }

    public static String formatDateTime(Instant instant) {
        return formatDateTime(instant, currentZone());
    }

    public static String formatDateTime(Instant instant, ZoneId zone) {
        if (instant == null) return "";
        return DATE_TIME.format(instant.atZone(zone == null ? DEFAULT_ZONE : zone));
    }

    public static String formatDateTime(OffsetDateTime value) {
        return value == null ? "" : formatDateTime(value.toInstant());
    }

    public static String formatDateTime(ZonedDateTime value) {
        return value == null ? "" : formatDateTime(value.toInstant());
    }

    public static String formatDateTime(Timestamp value) {
        return value == null ? "" : formatDateTime(value.toInstant());
    }

    /** Formats timestamp/instant values in the account timezone; leaves dates/numbers/strings untouched. */
    public static String formatIfInstant(Object value) {
        if (value == null) return "";
        if (value instanceof Instant instant) return formatDateTime(instant);
        if (value instanceof OffsetDateTime offset) return formatDateTime(offset);
        if (value instanceof ZonedDateTime zoned) return formatDateTime(zoned);
        if (value instanceof Timestamp ts) return formatDateTime(ts);
        if (value instanceof String text && text.length() >= 20 && text.charAt(10) == 'T') {
            try {
                return formatDateTime(OffsetDateTime.parse(text));
            } catch (java.time.format.DateTimeParseException ignored) {
                // Free text is not a timestamp.
            }
        }
        return Objects.toString(value, "");
    }
}
