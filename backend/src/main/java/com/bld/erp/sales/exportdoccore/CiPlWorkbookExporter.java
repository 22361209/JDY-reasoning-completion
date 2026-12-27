package com.bld.erp.sales.exportdoccore;

import java.io.IOException;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;
import org.apache.poi.ss.usermodel.*;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

import static com.bld.erp.sales.exportdoccore.ExportPaymentGuard.*;
import static com.bld.erp.sales.exportdoccore.PalletPlanningEngine.*;

public final class CiPlWorkbookExporter {
    public record Buyer(String customerId, String branchId, String title, String address) {
        public Buyer { checkText(customerId, branchId, title, address); }
    }

    public record Document(String number, Seller seller, Buyer buyer, Plan plan, ContainerFitValidator.Container container) {
        public Document {
            checkText(number);
            require(plan != null && seller != null && buyer != null && container != null, "单证信息不完整");
        }
    }

    public Decision write(Document document, Confirmation confirmation, OutputStream output) throws IOException {
        Plan plan = document.plan;
        var orders = plan.lines().stream().map(Line::order).toList();
        Decision decision = verify(orders, document.seller, confirmation);
        require(orders.getFirst().customerId().equals(document.buyer.customerId), "客户抬头不属于来源客户");
        require(!ContainerFitValidator.check(plan, document.container).blocked(), "装柜红警未解除");
        try (var book = new XSSFWorkbook()) {
            CellStyle heading = book.createCellStyle();
            Font bold = book.createFont();
            bold.setBold(true);
            heading.setFont(bold);
            heading.setFillForegroundColor(IndexedColors.PALE_BLUE.getIndex());
            heading.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            Sheet ci = sheet(book, document, "CI", "Commercial Invoice", heading,
                    "Material code", "Material name", "Customer part no.", "Customer description", "Qty", "Unit price", "Amount");
            Sheet pl = sheet(book, document, "PL", "Packing List", heading,
                    "Pallet", "Carton no.", "Material code", "Customer part no.", "Qty", "N.W. kg", "G.W. kg", "CBM",
                    "Cartons", "Marks", "L × W × H cm", "Contents");
            Map<String, Line> source = new HashMap<>();
            for (Line line : plan.lines()) {
                source.put(line.id(), line);
                row(ci, line.code(), line.name(), line.customerCode(), line.customerName(),
                        line.quantity(), line.price(), line.price().multiply(BigDecimal.valueOf(line.quantity())).setScale(2, java.math.RoundingMode.HALF_UP));
            }
            Row total = subtotal(ci, "TOTAL", heading);
            for (String col : List.of("E", "G")) sum(total, col, col + "10:" + col + total.getRowNum());

            List<Integer> subtotals = new ArrayList<>();
            for (Pallet pallet : plan.pallets()) {
                String label = "PLT #" + pallet.number();
                int first = pl.getLastRowNum() + 2;
                List<Carton> cartons = pallet.cartons();
                for (int start = 0; start < cartons.size();) {
                    Carton carton = cartons.get(start);
                    int end = start + 1;
                    while (end < cartons.size() && carton.equals(cartons.get(end))) end++;
                    String range = Integer.toString(pallet.firstBox() + start);
                    if (end > start + 1) range += "-" + (pallet.firstBox() + end - 1);
                    boolean counted = false;
                    for (Item item : carton.items()) {
                        Line line = source.get(item.lineId());
                        long quantity = (long) item.quantity() * (end - start);
                        row(pl, label, range, line.code(), line.customerCode(), quantity,
                                line.spec().unitNet().multiply(BigDecimal.valueOf(quantity)), null, null,
                                counted ? null : end - start, line.mark(), null, carton.items().size() > 1 ? "Mixed Carton" : "");
                        counted = true;
                    }
                    start = end;
                }
                Row sub = subtotal(pl, label + " subtotal", heading);
                for (String col : List.of("E", "F", "I")) sum(sub, col, col + first + ":" + col + sub.getRowNum());
                number(sub.getCell(6), pallet.gross());
                number(sub.getCell(7), pallet.size().cbm());
                Size size = pallet.size();
                sub.getCell(10).setCellValue(size.length() + " × " + size.width() + " × " + size.height());
                subtotals.add(sub.getRowNum() + 1);
            }
            Row grand = subtotal(pl, "TOTAL", heading);
            for (String col : List.of("E","F","G","H","I"))
                sum(grand, col, subtotals.stream().map(i -> col + i).collect(Collectors.joining(",")));
            book.getCreationHelper().createFormulaEvaluator().evaluateAll();
            require(total.getCell(4).getNumericCellValue() == grand.getCell(4).getNumericCellValue(), "双表汇总不一致");
            book.write(output);
        }
        return decision;
    }

    private static Sheet sheet(Workbook book, Document doc, String name, String title, CellStyle style, String... columns) {
        Sheet sheet = book.createSheet(name);
        Bank bank = doc.seller.bank();
        String[][] fields = {
                {title, doc.number}, {"Seller", doc.seller.title()}, {"Bank", bank.bankName()},
                {"Account", bank.number()}, {"SWIFT", bank.swift()}, {"Buyer", doc.buyer.title},
                {"Ship to", doc.buyer.address}, {"Currency", bank.currency()}
        };
        for (int i = 0; i < fields.length; i++) {
            Row row = sheet.createRow(i);
            row.createCell(0).setCellValue(fields[i][0]);
            row.getCell(0).setCellStyle(style);
            row.createCell(1, CellType.STRING).setCellValue(safe(fields[i][1]));
            sheet.addMergedRegion(new CellRangeAddress(i, i, 1, columns.length - 1));
        }
        Row header = sheet.createRow(8);
        for (int i = 0; i < columns.length; i++) {
            sheet.setColumnWidth(i, 24 * 256);
            header.createCell(i).setCellValue(columns[i]);
            header.getCell(i).setCellStyle(style);
        }
        sheet.createFreezePane(0, 9);
        return sheet;
    }

    // Guard leading whitespace/control characters even if text is subsequently copied into CSV.
    static String safe(String value) {
        require(value.length() <= 512, "导出文本过长");
        return value.startsWith("\t") || value.startsWith("\r") || value.startsWith("\n")
                || value.matches("(?s)^[\\p{Z}\\p{Cc}\\p{Cf}]*[=+@\\-].*") ? "'" + value : value;
    }

    private static Row row(Sheet sheet, Object... values) {
        Row row = sheet.createRow(sheet.getLastRowNum() + 1);
        for (int i = 0; i < values.length; i++) {
            Object value = values[i];
            if (value instanceof Number n) number(row.createCell(i), new BigDecimal(n.toString()));
            else if (value != null) row.createCell(i, CellType.STRING).setCellValue(safe(value.toString()));
        }
        return row;
    }

    private static void number(Cell cell, BigDecimal value) {
        require(value.stripTrailingZeros().precision() <= 15, "超出 Excel 数字精度");
        cell.setCellValue(value.doubleValue());
    }

    private static Row subtotal(Sheet sheet, String label, CellStyle style) {
        Row row = row(sheet, label);
        for (int i = 0; i < sheet.getRow(8).getLastCellNum(); i++)
            row.getCell(i, Row.MissingCellPolicy.CREATE_NULL_AS_BLANK).setCellStyle(style);
        return row;
    }

    private static void sum(Row row, String column, String refs) {
        row.getCell(column.charAt(0) - 'A').setCellFormula("SUM(" + refs + ")");
    }
}
