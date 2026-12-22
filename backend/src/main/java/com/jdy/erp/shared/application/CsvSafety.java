package com.jdy.erp.shared.application;

public final class CsvSafety {
    private CsvSafety() {}

    public static boolean isDecimal(String value) {
        return value.matches("-?[0-9]+(?:\\.[0-9]+)?");
    }

    public static boolean startsFormula(String value) {
        for (var offset = 0; offset < value.length(); offset++) {
            var character = value.charAt(offset);
            if (character == '\t' || character == '\r') {
                return true;
            }
            if (Character.isWhitespace(character) || Character.isSpaceChar(character)
                || Character.isISOControl(character) || character == '\ufeff') {
                continue;
            }
            return character == '=' || character == '+' || character == '-' || character == '@';
        }
        return false;
    }

}
