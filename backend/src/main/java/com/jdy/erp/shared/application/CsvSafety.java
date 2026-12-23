package com.jdy.erp.shared.application;

public final class CsvSafety {
    public static String cell(Object raw) {
        var value = raw == null ? "" : raw instanceof java.math.BigDecimal decimal
            ? decimal.stripTrailingZeros().toPlainString() : raw.toString();
        if (!(raw instanceof Number) && startsFormula(value)) value = "'" + value;
        return "\"" + value.replace("\"", "\"\"") + "\"";
    }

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
