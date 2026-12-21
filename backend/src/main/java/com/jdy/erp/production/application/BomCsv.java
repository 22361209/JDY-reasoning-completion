package com.jdy.erp.production.application;

import java.util.*;
import java.util.stream.Collectors;

public final class BomCsv {
    private BomCsv() {}
    public static String export(BomQueryService.Result result, boolean reverse) {
        String prefix = reverse
            ? "深度,路径,母件编码,物料名称,规格型号,母件单位,状态,当前版本,启用,"
            : "层级,路径,";
        String keys = reverse
            ? "depth path productCode productName spec parentUnit status isCurrent enabled "
            : "level path ";
        var out = new StringBuilder("\ufeff").append(prefix)
            .append("BOM编码,版本,子件编码,子件名称,子件规格型号,单位,产品产量,材料用量,单位用量,损耗率%,固定损耗,")
            .append(reverse ? "" : "需求用量,").append("引用方式,子件BOM,子件版本,行备注\r\n");
        var fields = (keys+"bomCode bomVersion childProductCode childProductName childProductSpec unit "+
            "productQtyText qtyText unitUsageText lossRateText fixedLossQtyText "+(reverse ? "" : "extendedQtyText ")+
            "linkType childBomCode childBomVersion lineRemark").split(" ");
        for (var row : result.nodes()) {
            out.append(Arrays.stream(fields).map(key -> cell(row.get(key))).collect(Collectors.joining(","))).append("\r\n");
        }
        return out.toString();
    }

    private static String cell(Object value) {
        String s = Objects.toString(value,"");
        if (s.matches("(?s)^[\\p{Z}\\p{C}]*[=+@＝＋＠－-].*") || s.startsWith("\t") || s.startsWith("\r") || s.startsWith("\n"))
            s = "'"+s;
        return "\"" + s.replace("\"","\"\"") + "\"";
    }
}
