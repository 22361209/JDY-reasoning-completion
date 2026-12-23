package com.jdy.erp.shared.application;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

public final class OperationReason {
    private OperationReason() {}

    public static final class TooLong extends ResponseStatusException {
        private TooLong() { super(HttpStatus.BAD_REQUEST, "原因不能超过1000字"); }
    }

    private static boolean space(char c) {
        return Character.isWhitespace(c) || Character.isSpaceChar(c) || c == 0xfeff || c >= 0x200b && c <= 0x200d;
    }

    public static String clean(String input) {
        if (input == null) return "";
        int start = 0, end = input.length();
        while (start < end && space(input.charAt(start))) start++;
        while (end > start && space(input.charAt(end - 1))) end--;
        if (end - start > 1000) throw new TooLong();
        return input.substring(start, end);
    }
}
