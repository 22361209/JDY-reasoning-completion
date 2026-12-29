package com.bld.erp.masterdata.application;

import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.DATA_SHEET;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.GUIDE_SHEET;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.MAX_CELL_CHARACTERS;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.MAX_COLUMNS;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.MAX_DATA_ROWS;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.MAX_EXPANDED_BYTES;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.MAX_FILE_BYTES;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.META_SHEET;
import static com.bld.erp.masterdata.application.MasterDataImportDefinitionRegistry.TEMPLATE_VERSION;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;

import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.poi.openxml4j.exceptions.InvalidFormatException;
import org.apache.poi.openxml4j.exceptions.OpenXML4JException;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.openxml4j.opc.PackageAccess;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.ss.util.CellReference;
import org.apache.poi.util.XMLHelper;
import org.apache.poi.xssf.eventusermodel.XSSFReader;
import org.apache.poi.xssf.eventusermodel.XSSFSheetXMLHandler;
import org.apache.poi.xssf.model.SharedStrings;
import org.apache.poi.xssf.model.Styles;
import com.bld.erp.shared.application.StreamingWorkbook;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;
import org.apache.poi.xssf.usermodel.XSSFComment;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.XMLReader;
import org.xml.sax.helpers.DefaultHandler;
import org.xml.sax.helpers.XMLFilterImpl;

/**
 * Handles untrusted A143 workbooks without touching tenant or business data.
 *
 * <p>The input is staged to a bounded temporary file, fully subjected to ZIP expansion limits, and then parsed
 * through POI's event model. Structural/security failures are HTTP 400/413 errors; field failures are returned as
 * stable, structured row errors so the import workflow can persist an INVALID preview.</p>
 */
@Service
public final class MasterDataImportWorkbookService {
    public static final int MAX_ERROR_VALUE_CHARACTERS = 256;

    private static final int BUFFER_SIZE = 16 * 1024;
    private static final long MAX_XML_CONTROL_PART_BYTES = 1024L * 1024;
    private static final String WORKBOOK_CONTENT_TYPE =
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
    private static final Pattern ORDINARY_INTEGER = Pattern.compile("[0-9]+");
    private static final Pattern ORDINARY_DECIMAL = Pattern.compile("[0-9]+(?:\\.[0-9]+)?");
    private static final Pattern NEGATIVE_INTEGER = Pattern.compile("-[0-9]+");
    private static final Pattern NEGATIVE_DECIMAL = Pattern.compile("-[0-9]+(?:\\.[0-9]+)?");
    private static final Set<String> REQUIRED_PACKAGE_PARTS = Set.of(
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels"
    );
    private static final Set<String> REQUIRED_SHEETS = Set.of(DATA_SHEET, GUIDE_SHEET, META_SHEET);

    private final MasterDataImportDefinitionRegistry definitions;

    public MasterDataImportWorkbookService(MasterDataImportDefinitionRegistry definitions) {
        this.definitions = Objects.requireNonNull(definitions, "definitions");
    }

    /**
     * Parses an A143 workbook and returns normalized, whitelist-only row payloads.
     * The caller retains ownership of {@code source}; this method consumes but does not close it.
     */
    public ParsedWorkbook parse(
        MasterDataImportDefinitionRegistry.ImportDefinition definition,
        String originalFilename,
        long declaredSize,
        InputStream source
    ) {
        Objects.requireNonNull(definition, "definition");
        Objects.requireNonNull(source, "source");
        validateFilename(originalFilename);
        if (declaredSize > MAX_FILE_BYTES) {
            throw payloadTooLarge("Excel 文件不能超过 10 MiB");
        }

        StagedFile staged = null;
        try {
            staged = stage(source);
            validateZipSignature(staged.path());
            scanPackage(staged.path());
            var rows = parseOoxml(staged.path(), definition);
            return new ParsedWorkbook(
                definition.type(),
                TEMPLATE_VERSION,
                staged.sizeBytes(),
                staged.sha256(),
                rows
            );
        } catch (ResponseStatusException error) {
            throw error;
        } catch (IOException | OpenXML4JException | SAXException | RuntimeException error) {
            if (isZipBomb(error)) {
                throw badRequest("Excel 解压内容超出安全上限");
            }
            throw badRequest("无法解析 Excel 文件，文件可能已损坏或格式不正确");
        } finally {
            if (staged != null) {
                try {
                    Files.deleteIfExists(staged.path());
                } catch (IOException ignored) {
                    // Best-effort cleanup; no path is surfaced to the client.
                }
            }
        }
    }

    /** Adapt the retained V1 template on download. Previously downloaded files remain readable. */
    public static void refreshCategoryLabels(org.apache.poi.xssf.usermodel.XSSFWorkbook book,
                                             MasterDataImportDefinitionRegistry.ImportDefinition definition) {
        var data = book.getSheet(DATA_SHEET);
        var guide = book.getSheet("填写说明");
        for (var sheet : List.of(data,guide)) {
            for (var row : sheet) {
                if (sheet==data && row.getRowNum()>1) break;
                for (var cell : row) {
                    if (cell.getCellType()!=org.apache.poi.ss.usermodel.CellType.STRING) continue;
                    String label = cell.getStringCellValue();
                    if (label.contains("类别")) cell.setCellValue(label.replace("类别","分类"));
                }
            }
        }
        if (!"productCategory".equals(definition.type()) || !"排序".equals(data.getRow(1).getCell(3).getStringCellValue())) return;
        var header = data.getRow(1);
        var labels = definition.headers();
        for (int i=0;i<labels.size();i++) {
            header.getCell(i).setCellValue(labels.get(i));
            data.setColumnWidth(i, 23*256);
        }
        // Legacy D held a whole-number validator and E held the status list.
        var validations = data.getCTWorksheet().getDataValidations();
        if (validations!=null) {
            validations.removeDataValidation(0);
            validations.setCount(1);
            validations.getDataValidationArray(0).setSqref(List.of("D3:D5002"));
        }
        for (var row : data) if (row.getRowNum()>1 && row.getCell(3)!=null && row.getCell(0)!=null)
            row.getCell(3).setCellStyle(row.getCell(0).getCellStyle());
        for (var row : guide) {
            var key = row.getCell(1);
            if (key==null || key.getCellType()!=org.apache.poi.ss.usermodel.CellType.STRING) continue;
            switch (key.getStringCellValue()) {
                case "code" -> row.getCell(5).setCellValue("仅填纯数字文本，保留前导零，最多 80 位。");
                case "parentCode" -> {
                    row.getCell(0).setCellValue(labels.get(2));
                    row.getCell(5).setCellValue("填已有分类或本文件内的数字编码或唯一名称。留空为一级分类。");
                }
                case "sortNo" -> {
                    for (var cell : row) cell.setBlank();
                    row.setZeroHeight(true);
                }
            }
        }
    }

    /** Convenience overload used by application services that only have a type key. */
    public ParsedWorkbook parse(String type, String originalFilename, long declaredSize, InputStream source) {
        return parse(definitions.require(type), originalFilename, declaredSize, source);
    }

    /**
     * Creates a formula-free .xlsx receipt. The supplied list may combine parser and live database validation errors.
     */
    byte[] bomReceipt(MasterDataImportDefinitionRegistry.ImportDefinition definition, List<ParsedRow> rows) {
        var book = StreamingWorkbook.create(50, false, false);
        try (book; var output = new ByteArrayOutputStream()) {
            var style = textStyle(book);
            var sheet = book.createSheet("BOM 回执");
            sheet.createRow(0).createCell(0).setCellValue("BOM_IMPORT_V1");
            var header = sheet.createRow(1);
            var labels = new LinkedHashMap<String,String>();
            for (var field : definition.fields()) labels.put(field.key(),field.header());
            var metadata = rows.isEmpty() ? Map.<String,String>of() : rows.getFirst().payload();
            if (metadata.containsKey("_batchError"))
                setTextCell(sheet.getRow(0),1,metadata.get("_batchError"),style);
            var keys = metadata.containsKey("_columns")
                ? List.of(metadata.get("_columns").split(",", -1)) : List.copyOf(labels.keySet());
            var titles = new ArrayList<String>();
            for (var key : keys) titles.add(metadata.getOrDefault("_header."+key, labels.getOrDefault(key,"")));
            titles.addAll(List.of("Excel 原行号","解析仓库","告警","错误字段及原因"));
            for (int i=0;i<titles.size();i++) {
                setTextCell(header,i,titles.get(i),style);
                sheet.setColumnWidth(i,256*(i == titles.size()-1 ? 72 : 20));
            }
            for (var source : rows) {
                var row = sheet.createRow(source.rowNo()-1);
                int i=0;
                for (var key : keys) setTextCell(row,i++,source.payload().getOrDefault("_raw."+key, source.payload().get(key)),style);
                row.createCell(i++).setCellValue(source.rowNo());
                setTextCell(row,i++,source.payload().get("resolved"),style);
                setTextCell(row,i++,source.payload().get("warning"),style);
                setTextCell(row,i,source.errors().stream()
                    .map(e -> labels.getOrDefault(e.field(),e.field()) + "：" + e.message())
                    .collect(java.util.stream.Collectors.joining("；")),style);
            }
            book.write(output);
            return output.toByteArray();
        } catch (IOException ex) {
            throw new IllegalStateException("生成 BOM 回执失败",ex);
        } finally {
            book.dispose();
        }
    }

    byte[] fitmentReceipt(MasterDataImportDefinitionRegistry.ImportDefinition definition,
                          List<MasterDataImportService.StoredRow> rows,FitmentImportService.Summary plan) {
        var book=StreamingWorkbook.create(100, false, false);
        try (book; var out=new ByteArrayOutputStream()) {
            var sheet=book.createSheet("预检回执");
            var style=textStyle(book);
            var header=sheet.createRow(1);
            sheet.createFreezePane(0,2);
            var labels=new LinkedHashMap<String,String>();
            definition.fields().forEach(f->labels.put(f.key(),f.header()));
            var columns=new ArrayList<>(List.of("原行号","物料编码","字段","原值","问题与修正建议"));
            columns.addAll(labels.values());
            for (int i=0;i<columns.size();i++) {
                sheet.setColumnWidth(i,(i==4?52:22)*256);
                setTextCell(header,i,columns.get(i),headerStyle(book));
            }
            int line=2;
            for (var source:rows) {
                var data=source.payload();
                for (int i=0;i<Math.max(1,source.errors().size());i++) {
                    var row=sheet.createRow(line++);
                    row.createCell(0).setCellValue(source.rowNo());
                    setTextCell(row,1,data.getOrDefault("_raw.code",data.get("code")),style);
                    if (!source.valid()) {
                        var err=source.errors().get(i);
                        setTextCell(row,2,labels.getOrDefault(err.field(),"明细"),style);
                        setTextCell(row,3,err.value(),style);
                        setTextCell(row,4,err.message()+"，请修正后重新预检",style);
                    }
                    int col=5;
                    for (String key:labels.keySet()) setTextCell(row,col++,data.getOrDefault("_raw."+key,data.get(key)),style);
                }
            }
            var summary=book.createSheet("物料差异与提醒");
            summary.setDefaultColumnWidth(32);
            int n=0;
            for (var diff:plan.differences()) {
                var row=summary.createRow(n++);
                setTextCell(row,0,diff.code(),style);
                setTextCell(row,1,"主条 "+diff.oldMain()+" → "+diff.newMain(),style);
                for (var entry:List.of(Map.entry("新增",diff.added()),Map.entry("补录",diff.changed()),Map.entry("删除",diff.removed()))) {
                    for (String value:entry.getValue()) {
                        row=summary.createRow(n++);
                        setTextCell(row,0,diff.code(),style);
                        setTextCell(row,1,entry.getKey(),style);
                        setTextCell(row,2,value,style);
                    }
                }
            }
            for (var warning:plan.warnings()) setTextCell(summary.createRow(n++),0,warning,style);
            for (var collision:plan.collisions()) setTextCell(summary.createRow(n++),0,"撞码 "+collision,style);
            book.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("生成适配回执失败",e);
        } finally {
            book.dispose();
        }
    }

    public byte[] createErrorReceipt(String type, List<ReceiptError> errors) {
        var definition = definitions.require(type);
        var stableErrors = errors == null
            ? List.<ReceiptError>of()
            : errors.stream()
                .filter(Objects::nonNull)
                .sorted(Comparator.comparingInt(ReceiptError::rowNo))
                .toList();

        var workbook = StreamingWorkbook.create(100, true, true);
        try (workbook; var output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("错误回执");
            sheet.createFreezePane(0, 2);
            sheet.setAutoFilter(new CellRangeAddress(1, 1, 0, 5));
            sheet.setColumnWidth(0, 12 * 256);
            sheet.setColumnWidth(1, 24 * 256);
            sheet.setColumnWidth(2, 20 * 256);
            sheet.setColumnWidth(3, 24 * 256);
            sheet.setColumnWidth(4, 48 * 256);
            sheet.setColumnWidth(5, 32 * 256);

            var titleStyle = titleStyle(workbook);
            var headerStyle = headerStyle(workbook);
            var textStyle = textStyle(workbook);

            var titleRow = sheet.createRow(0);
            titleRow.setHeightInPoints(28);
            var titleCell = titleRow.createCell(0);
            titleCell.setCellValue(definition.title() + " Excel 导入错误回执");
            titleCell.setCellStyle(titleStyle);
            sheet.addMergedRegion(new CellRangeAddress(0, 0, 0, 5));

            var header = sheet.createRow(1);
            var headers = List.of("行号", "业务编码", "字段", "错误码", "错误信息", "原值");
            for (int column = 0; column < headers.size(); column++) {
                var cell = header.createCell(column);
                cell.setCellValue(headers.get(column));
                cell.setCellStyle(headerStyle);
            }

            var rowIndex = 2;
            for (var error : stableErrors) {
                var row = sheet.createRow(rowIndex++);
                row.createCell(0).setCellValue(error.rowNo());
                setTextCell(row, 1, error.businessCode(), textStyle);
                setTextCell(row, 2, error.field(), textStyle);
                setTextCell(row, 3, error.code(), textStyle);
                setTextCell(row, 4, error.message(), textStyle);
                setTextCell(row, 5, error.value(), textStyle);
            }
            workbook.write(output);
            return output.toByteArray();
        } catch (IOException error) {
            throw new IllegalStateException("生成 Excel 错误回执失败", error);
        } finally {
            workbook.dispose();
        }
    }

    private List<ParsedRow> parseOoxml(
        Path path,
        MasterDataImportDefinitionRegistry.ImportDefinition definition
    ) throws IOException, OpenXML4JException, SAXException {
        try (var pkg = OPCPackage.open(path.toFile(), PackageAccess.READ)) {
            var reader = new XSSFReader(pkg, true);
            var workbookSheets = readWorkbookSheets(reader);
            if (definition.bomImport() || definition.partner()) {
                if (workbookSheets.size() != 1 || !DATA_SHEET.equals(workbookSheets.getFirst().name()))
                    throw badRequest("仅允许一个导入数据工作表");
            } else validateWorkbookSheets(workbookSheets);

            Styles styles = reader.getStylesTable();
            SharedStrings sharedStrings = new LimitedStrings(pkg);
            var budget = new CellBudget();
            var formatter = new DataFormatter(Locale.ROOT, false, false);
            var iterator = reader.getSheetIterator();
            DataSheetHandler dataHandler = null;
            MetaSheetHandler metaHandler = null;
            var parsedNames = new LinkedHashSet<String>();

            while (iterator.hasNext()) {
                try (var sheetInput = iterator.next()) {
                    var sheetName = iterator.getSheetName();
                    if (!REQUIRED_SHEETS.contains(sheetName) || !parsedNames.add(sheetName)) {
                        throw badRequest("工作簿只允许导入数据、填写说明和 __meta 三个固定 sheet");
                    }
                    BaseSheetHandler handler;
                    if (DATA_SHEET.equals(sheetName)) {
                        dataHandler = new DataSheetHandler(definition);
                        handler = dataHandler;
                    } else if (META_SHEET.equals(sheetName)) {
                        metaHandler = new MetaSheetHandler();
                        handler = metaHandler;
                    } else {
                        handler = new DiscardingSheetHandler();
                    }
                    handler.budget = budget;
                    var protectedSheet = parseSheet(sheetInput, styles, sharedStrings, formatter, handler);
                    if (META_SHEET.equals(sheetName) && !protectedSheet) {
                        throw badRequest("__meta sheet 必须受保护");
                    }
                }
            }
            if (definition.partner() && dataHandler != null) {
                dataHandler.validateHeaders();
                return dataHandler.rows();
            }
            if (definition.bomImport() && dataHandler != null) {
                if (!dataHandler.signed) throw badRequest("请使用 BOM_IMPORT_V1 模板");
                dataHandler.validateHeaders();
                return dataHandler.rows();
            }
            if (!parsedNames.equals(REQUIRED_SHEETS) || dataHandler == null || metaHandler == null) {
                throw badRequest("工作簿 sheet 结构不完整");
            }
            dataHandler.validateHeaders();
            metaHandler.validate(definition);
            return definition.fitment() ? dataHandler.rows() : addDuplicateCodeErrors(dataHandler.rows());
        }
    }

    private boolean parseSheet(
        InputStream input,
        Styles styles,
        SharedStrings sharedStrings,
        DataFormatter formatter,
        BaseSheetHandler handler
    ) throws IOException, SAXException {
        XMLReader parser = newXmlReader();
        var guard = new FormulaAndProtectionGuard(parser, handler, styles);
        guard.setContentHandler(new XSSFSheetXMLHandler(styles, sharedStrings, handler, formatter, false));
        guard.parse(new InputSource(new BufferedInputStream(input)));
        return guard.protectedSheet();
    }

    private List<WorkbookSheet> readWorkbookSheets(XSSFReader reader)
        throws IOException, InvalidFormatException, SAXException {
        var handler = new WorkbookSheetHandler();
        try (var input = reader.getWorkbookData()) {
            XMLReader parser = newXmlReader();
            parser.setContentHandler(handler);
            parser.parse(new InputSource(new BufferedInputStream(input)));
        }
        return handler.sheets();
    }

    private void validateWorkbookSheets(List<WorkbookSheet> sheets) {
        var names = new LinkedHashSet<String>();
        for (var sheet : sheets) {
            if (!names.add(sheet.name())) {
                throw badRequest("工作簿包含重复 sheet");
            }
            if (META_SHEET.equals(sheet.name()) && !"veryHidden".equals(sheet.state())) {
                throw badRequest("__meta sheet 必须隐藏");
            }
        }
        if (sheets.size() != REQUIRED_SHEETS.size() || !names.equals(REQUIRED_SHEETS)) {
            throw badRequest("工作簿只允许导入数据、填写说明和 __meta 三个固定 sheet");
        }
    }

    private List<ParsedRow> addDuplicateCodeErrors(List<ParsedRow> sourceRows) {
        var codeRows = new LinkedHashMap<String, List<Integer>>();
        for (int index = 0; index < sourceRows.size(); index++) {
            var code = normalized(sourceRows.get(index).payload().get("code"));
            if (!code.isBlank()) {
                codeRows.computeIfAbsent(code, ignored -> new ArrayList<>()).add(index);
            }
        }
        var duplicateIndexes = new HashSet<Integer>();
        codeRows.values().stream()
            .filter(indexes -> indexes.size() > 1)
            .forEach(duplicateIndexes::addAll);
        if (duplicateIndexes.isEmpty()) {
            return sourceRows;
        }
        var result = new ArrayList<ParsedRow>(sourceRows.size());
        for (int index = 0; index < sourceRows.size(); index++) {
            var row = sourceRows.get(index);
            if (!duplicateIndexes.contains(index)) {
                result.add(row);
                continue;
            }
            var errors = new ArrayList<>(row.errors());
            errors.add(new RowError(
                row.rowNo(),
                "code",
                "DUPLICATE_FILE_CODE",
                "编码在当前工作簿内重复",
                row.payload().get("code")
            ));
            result.add(new ParsedRow(row.rowNo(), row.payload(), errors));
        }
        return List.copyOf(result);
    }

    private StagedFile stage(InputStream source) throws IOException {
        var path = Files.createTempFile("bld-a143-import-", ".xlsx");
        var digest = sha256Digest();
        long total = 0;
        try (OutputStream output = Files.newOutputStream(path)) {
            var buffer = new byte[BUFFER_SIZE];
            int read;
            while ((read = source.read(buffer)) != -1) {
                total += read;
                if (total > MAX_FILE_BYTES) {
                    throw payloadTooLarge("Excel 文件不能超过 10 MiB");
                }
                digest.update(buffer, 0, read);
                output.write(buffer, 0, read);
            }
        } catch (RuntimeException | IOException error) {
            Files.deleteIfExists(path);
            throw error;
        }
        if (total == 0) {
            Files.deleteIfExists(path);
            throw badRequest("Excel 文件不能为空");
        }
        return new StagedFile(path, total, toHex(digest.digest()));
    }

    private void validateZipSignature(Path path) throws IOException {
        try (var input = Files.newInputStream(path)) {
            var signature = input.readNBytes(4);
            if (signature.length != 4
                || signature[0] != 'P'
                || signature[1] != 'K'
                || signature[2] != 3
                || signature[3] != 4) {
                throw badRequest("文件不是有效的 .xlsx OOXML 工作簿");
            }
        }
    }

    private void scanPackage(Path path) throws IOException, SAXException {
        var names = new HashSet<String>();
        var controlParts = new LinkedHashMap<String, byte[]>();
        long expanded = 0;

        try (var zip = new ZipSecureFile(path.toFile())) {
            Enumeration<ZipArchiveEntry> entries = zip.getEntries();
            while (entries.hasMoreElements()) {
                if (names.size() >= 1024) throw badRequest("工作簿 ZIP 部件超过 1024 个");
                var entry = entries.nextElement();
                var name = entry.getName();
                validateEntryName(name);
                if (!names.add(name)) {
                    throw badRequest("工作簿 ZIP 包含重复部件");
                }
                var lowerName = name.toLowerCase(Locale.ROOT);
                if (lowerName.endsWith("vbaproject.bin")
                    || lowerName.endsWith("encryptedpackage")
                    || lowerName.endsWith("encryptioninfo")
                    || lowerName.startsWith("xl/externallinks/")) {
                    throw badRequest("工作簿不允许宏或外部链接");
                }
                if (entry.isDirectory()) {
                    continue;
                }
                var collect = "[Content_Types].xml".equals(name) || lowerName.endsWith(".rels");
                ByteArrayOutputStream captured = collect ? new ByteArrayOutputStream() : null;
                try (var input = zip.getInputStream(entry)) {
                    var buffer = new byte[BUFFER_SIZE];
                    int read;
                    long entryExpanded = 0;
                    while ((read = input.read(buffer)) != -1) {
                        entryExpanded += read;
                        expanded += read;
                        if (expanded > MAX_EXPANDED_BYTES) {
                            throw badRequest("Excel 解压内容不能超过 50 MiB");
                        }
                        if (captured != null) {
                            if (entryExpanded > MAX_XML_CONTROL_PART_BYTES) {
                                throw badRequest("Excel OOXML 控制部件过大");
                            }
                            captured.write(buffer, 0, read);
                        }
                    }
                    if (entryExpanded != entry.getSize()) throw badRequest("Excel ZIP 部件大小与实际内容不符");
                }
                if (captured != null) {
                    controlParts.put(name, captured.toByteArray());
                }
            }
        }

        if (!names.containsAll(REQUIRED_PACKAGE_PARTS)) {
            throw badRequest("Excel OOXML 工作簿结构不完整");
        }
        validateContentTypes(controlParts.get("[Content_Types].xml"));
        for (var entry : controlParts.entrySet()) {
            if (entry.getKey().toLowerCase(Locale.ROOT).endsWith(".rels")) {
                validateRelationships(entry.getValue());
            }
        }
    }

    private void validateContentTypes(byte[] xml) throws IOException, SAXException {
        if (xml == null) {
            throw badRequest("Excel OOXML 缺少内容类型定义");
        }
        var handler = new ContentTypesHandler();
        parseControlXml(xml, handler);
        if (!WORKBOOK_CONTENT_TYPE.equals(handler.effectiveWorkbookContentType()) || handler.hasMacroContent()) {
            throw badRequest("只允许无宏 .xlsx 工作簿");
        }
    }

    private void validateRelationships(byte[] xml) throws IOException, SAXException {
        var handler = new RelationshipHandler();
        parseControlXml(xml, handler);
        if (handler.external()) {
            throw badRequest("工作簿不允许外部链接");
        }
    }

    private void parseControlXml(byte[] xml, DefaultHandler handler) throws IOException, SAXException {
        XMLReader parser = newXmlReader();
        parser.setContentHandler(handler);
        parser.parse(new InputSource(new ByteArrayInputStream(xml)));
    }

    private static XMLReader newXmlReader() throws SAXException {
        try {
            return XMLHelper.newXMLReader();
        } catch (javax.xml.parsers.ParserConfigurationException error) {
            throw new SAXException("Unable to configure secure XML parser", error);
        }
    }

    private void validateEntryName(String name) {
        if (name == null
            || name.isBlank()
            || name.startsWith("/")
            || name.startsWith("\\")
            || name.contains("\\")
            || List.of(name.split("/", -1)).contains("..")) {
            throw badRequest("Excel OOXML 包含非法部件路径");
        }
    }

    private void validateFilename(String originalFilename) {
        var filename = originalFilename == null ? "" : originalFilename.strip();
        if (filename.isBlank() || !filename.toLowerCase(Locale.ROOT).endsWith(".xlsx")) {
            throw badRequest("只允许上传 .xlsx 文件");
        }
    }

    private static CellStyle titleStyle(SXSSFWorkbook workbook) {
        var style = workbook.createCellStyle();
        style.setFillForegroundColor(IndexedColors.DARK_BLUE.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        style.setAlignment(HorizontalAlignment.LEFT);
        var font = workbook.createFont();
        font.setBold(true);
        font.setColor(IndexedColors.WHITE.getIndex());
        font.setFontHeightInPoints((short) 14);
        style.setFont(font);
        return style;
    }

    private static CellStyle headerStyle(SXSSFWorkbook workbook) {
        var style = workbook.createCellStyle();
        style.setFillForegroundColor(IndexedColors.LIGHT_CORNFLOWER_BLUE.getIndex());
        style.setFillPattern(FillPatternType.SOLID_FOREGROUND);
        var font = workbook.createFont();
        font.setBold(true);
        style.setFont(font);
        return style;
    }

    private static CellStyle textStyle(SXSSFWorkbook workbook) {
        var style = workbook.createCellStyle();
        style.setDataFormat(workbook.createDataFormat().getFormat("@"));
        return style;
    }

    private static void setTextCell(org.apache.poi.ss.usermodel.Row row, int column, String value, CellStyle style) {
        var cell = row.createCell(column);
        cell.setCellStyle(style);
        if (value != null && value.length() > MAX_CELL_CHARACTERS) {
            int end = MAX_CELL_CHARACTERS - 1;
            if (Character.isHighSurrogate(value.charAt(end-1))) end--;
            value = value.substring(0,end) + "…";
        }
        cell.setCellValue(value == null ? "" : value);
    }

    private static MessageDigest sha256Digest() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is unavailable", error);
        }
    }

    private static String toHex(byte[] bytes) {
        var result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) {
            result.append(Character.forDigit((value >>> 4) & 0x0f, 16));
            result.append(Character.forDigit(value & 0x0f, 16));
        }
        return result.toString();
    }

    private static boolean isZipBomb(Throwable error) {
        for (Throwable current = error; current != null; current = current.getCause()) {
            var message = current.getMessage();
            if (message != null && message.toLowerCase(Locale.ROOT).contains("zip bomb")) {
                return true;
            }
        }
        return false;
    }

    private static ResponseStatusException badRequest(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }

    private static ResponseStatusException payloadTooLarge(String reason) {
        return new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE, reason);
    }

    private static String xmlName(String localName, String qName) {
        if (localName != null && !localName.isBlank()) {
            return localName;
        }
        var separator = qName == null ? -1 : qName.indexOf(':');
        return separator >= 0 ? qName.substring(separator + 1) : qName;
    }

    private static String attribute(Attributes attributes, String name) {
        var direct = attributes.getValue(name);
        if (direct != null) {
            return direct;
        }
        for (int index = 0; index < attributes.getLength(); index++) {
            if (name.equals(xmlName(attributes.getLocalName(index), attributes.getQName(index)))) {
                return attributes.getValue(index);
            }
        }
        return null;
    }

    public static String bomCode(String value) {
        return normalized(value).toUpperCase(Locale.ROOT);
    }

    private static String normalized(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        int start = 0;
        int end = value.length();
        while (start < end) {
            int codePoint = value.codePointAt(start);
            if (!Character.isWhitespace(codePoint) && !Character.isSpaceChar(codePoint)) {
                break;
            }
            start += Character.charCount(codePoint);
        }
        while (end > start) {
            int codePoint = value.codePointBefore(end);
            if (!Character.isWhitespace(codePoint) && !Character.isSpaceChar(codePoint)) {
                break;
            }
            end -= Character.charCount(codePoint);
        }
        return value.substring(start, end);
    }

    private static String limitedErrorValue(String value) {
        if (value == null) {
            return null;
        }
        if (value.length() <= MAX_ERROR_VALUE_CHARACTERS) {
            return value;
        }
        return value.substring(0, MAX_ERROR_VALUE_CHARACTERS - 1) + "…";
    }

    private static String safeRecordText(String value, String fallback) {
        var normalized = normalized(value);
        return normalized.isBlank() ? fallback : normalized;
    }

    public record ParsedWorkbook(
        String type,
        int templateVersion,
        long fileSizeBytes,
        String sha256,
        List<ParsedRow> rows
    ) {
        public ParsedWorkbook {
            type = safeRecordText(type, "unknown");
            sha256 = safeRecordText(sha256, "unknown");
            rows = rows == null ? List.of() : List.copyOf(rows);
        }
    }

    public record ParsedRow(int rowNo, Map<String, String> payload, List<RowError> errors) {
        public ParsedRow {
            if (rowNo < 1) {
                throw new IllegalArgumentException("rowNo must be positive");
            }
            payload = payload == null
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(payload));
            errors = errors == null ? List.of() : List.copyOf(errors);
        }
    }

    public record RowError(int rowNo, String field, String code, String message, String value) {
        public RowError {
            if (rowNo < 1) {
                throw new IllegalArgumentException("rowNo must be positive");
            }
            field = safeRecordText(field, "workbook");
            code = safeRecordText(code, "INVALID_VALUE");
            message = safeRecordText(message, "数据不符合导入规则");
            value = limitedErrorValue(value);
        }
    }

    public record ReceiptError(
        int rowNo,
        String businessCode,
        String field,
        String code,
        String message,
        String value
    ) {
        public ReceiptError {
            if (rowNo < 1) {
                throw new IllegalArgumentException("rowNo must be positive");
            }
            businessCode = limitedErrorValue(normalized(businessCode));
            field = safeRecordText(field, "workbook");
            code = safeRecordText(code, "INVALID_VALUE");
            message = safeRecordText(message, "数据不符合导入规则");
            value = limitedErrorValue(value);
        }

        public static ReceiptError from(ParsedRow row, RowError error) {
            Objects.requireNonNull(row, "row");
            Objects.requireNonNull(error, "error");
            return new ReceiptError(
                error.rowNo(),
                row.payload().get("code"),
                error.field(),
                error.code(),
                error.message(),
                error.value()
            );
        }
    }

    private record StagedFile(Path path, long sizeBytes, String sha256) {
    }

    private record WorkbookSheet(String name, String state) {
    }

    private static final class WorkbookSheetHandler extends DefaultHandler {
        private final List<WorkbookSheet> sheets = new ArrayList<>();

        @Override
        public void startElement(String uri, String localName, String qName, Attributes attributes) {
            if ("sheet".equals(xmlName(localName, qName))) {
                sheets.add(new WorkbookSheet(attribute(attributes, "name"), attribute(attributes, "state")));
            }
        }

        private List<WorkbookSheet> sheets() {
            return List.copyOf(sheets);
        }
    }

    private static final class ContentTypesHandler extends DefaultHandler {
        private String workbookContentType;
        private String defaultXmlContentType;
        private boolean macroContent;

        @Override
        public void startElement(String uri, String localName, String qName, Attributes attributes) {
            var contentType = attribute(attributes, "ContentType");
            if (contentType != null) {
                var normalizedContentType = contentType.toLowerCase(Locale.ROOT);
                if (normalizedContentType.contains("macro") || normalizedContentType.contains("vba")) {
                    macroContent = true;
                }
            }
            if ("Override".equals(xmlName(localName, qName))
                && "/xl/workbook.xml".equals(attribute(attributes, "PartName"))) {
                workbookContentType = contentType;
            }
            if ("Default".equals(xmlName(localName, qName))
                && "xml".equalsIgnoreCase(attribute(attributes, "Extension"))) {
                defaultXmlContentType = contentType;
            }
        }

        private String effectiveWorkbookContentType() {
            return workbookContentType == null ? defaultXmlContentType : workbookContentType;
        }

        private boolean hasMacroContent() {
            return macroContent;
        }
    }

    private static final class RelationshipHandler extends DefaultHandler {
        private boolean external;

        @Override
        public void startElement(String uri, String localName, String qName, Attributes attributes) {
            if ("Relationship".equals(xmlName(localName, qName))
                && "External".equalsIgnoreCase(attribute(attributes, "TargetMode"))) {
                external = true;
            }
        }

        private boolean external() {
            return external;
        }
    }

    // POI reads the table during its constructor. Check counts before it can size its list.
    private static final class LimitedStrings extends org.apache.poi.xssf.eventusermodel.ReadOnlySharedStringsTable {
        private long characters;
        private int entries;
        private int length;
        private boolean inText;

        LimitedStrings(OPCPackage pkg) throws IOException, SAXException {
            super(pkg, false);
        }

        @Override
        public void startElement(String uri, String local, String qName, Attributes attrs) throws SAXException {
            String tag = xmlName(local,qName);
            int limit = (MAX_DATA_ROWS + 100) * MAX_COLUMNS;
            if ("sst".equals(tag)) {
                String declared = attribute(attrs,"uniqueCount");
                if (declared != null && Long.parseLong(declared) > limit) throw badRequest("共享字符串数量超限");
            }
            if ("t".equals(tag)) inText = true;
            if ("si".equals(tag)) {
                if (++entries > limit) throw badRequest("共享字符串数量超限");
                length = 0;
            }
            super.startElement(uri,local,qName,attrs);
        }

        @Override
        public void endElement(String uri, String local, String qName) throws SAXException {
            if ("t".equals(xmlName(local,qName))) inText = false;
            super.endElement(uri,local,qName);
        }

        @Override
        public void characters(char[] ch, int start, int count) throws SAXException {
            if ((characters += count) > MAX_EXPANDED_BYTES || (inText && (length += count) > MAX_CELL_CHARACTERS))
                throw badRequest("共享字符串内容超限");
            super.characters(ch,start,count);
        }
    }

    private static final class CellBudget {
        private long remaining = MAX_EXPANDED_BYTES;
        void consume(String value) {
            // Charge every reference, including repeated values and discarded sheets.
            remaining -= value.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
            if (remaining < 0) throw badRequest("Excel 展开后的单元格内容超过 50 MiB");
        }
    }

    private static final class FormulaAndProtectionGuard extends XMLFilterImpl {
        private boolean protectedSheet;

        private final DataSheetHandler bom;
        private String codeReference;
        private int cellLength;
        private boolean inValue;

        @Override
        public void characters(char[] ch, int start, int length) throws SAXException {
            if (inValue && (cellLength += length) > MAX_CELL_CHARACTERS)
                throw badRequest("Excel 单元格不能超过 32,767 个字符");
            super.characters(ch,start,length);
        }

        @Override
        public void endElement(String uri, String localName, String qName) throws SAXException {
            inValue = false;
            super.endElement(uri,localName,qName);
        }

        private final Styles styles;

        private FormulaAndProtectionGuard(XMLReader parent, BaseSheetHandler handler, Styles styles) {
            super(parent);
            this.styles = styles;
            bom = handler instanceof DataSheetHandler data && (data.definition.bomImport() || data.definition.fitment() || data.definition.partner() || data.categoryImport()) ? data : null;
        }

        @Override
        public void startElement(String uri, String localName, String qName, Attributes attributes)
            throws SAXException {
            var name = xmlName(localName, qName);
            if ("c".equals(name)) cellLength = 0;
            inValue = "v".equals(name) || "t".equals(name);
            if ("f".equals(name)) {
                if (codeReference != null) throw badRequest(codeReference + " 编码不允许公式，请设为文本格式并粘贴为值");
                throw badRequest("工作簿不允许公式，请先粘贴为值再上传");
            }
            if (bom != null && "c".equals(name)) {
                var ref = new CellReference(attribute(attributes,"r"));
                int column = ref.getCol();
                var type = attribute(attributes,"t");
                codeReference = bom.textColumns.contains(column) ? ref.formatAsString() : null;
                if (codeReference != null && !"s".equals(type) && !"inlineStr".equals(type) && !"str".equals(type))
                    bom.nonTextCells.add(column);
                if ("e".equals(type)) bom.errorCells.add(column);
                if (bom.numericColumn(column) && ("b".equals(type) || "d".equals(type)))
                    bom.errorCells.add(column);
                boolean number = type == null || "n".equals(type);
                if (number && bom.definition.partner() && bom.numericColumn(column)) bom.numberCells.add(column);
                var styleIndex = attribute(attributes,"s");
                if (number && bom.numericColumn(column) && styles != null && styles.getNumCellStyles() > 0) {
                    var style = styles.getStyleAt(styleIndex == null ? 0 : Integer.parseInt(styleIndex));
                    if (style == null) throw badRequest("Excel 数字格式无效");
                    int format = style.getDataFormat();
                    // East Asian built-in dates may not have a format string in styles.xml.
                    if ((format >= 27 && format <= 36) || (format >= 50 && format <= 58)
                            || org.apache.poi.ss.usermodel.DateUtil.isADateFormat(format,style.getDataFormatString()))
                        bom.dateCells.add(column);
                }
                if (bom.nonTextCells.contains(column) || bom.errorCells.contains(column) || (number && bom.numericColumn(column))) {
                    // Pass the original <v> to the event handler without double conversion or number formatting.
                    var raw = new org.xml.sax.helpers.AttributesImpl(attributes);
                    if (type == null) raw.addAttribute("", "t", "t", "CDATA", "str");
                    else raw.setValue(raw.getIndex("t"),"str");
                    attributes = raw;
                }
            }
            if ("sheetProtection".equals(name)) {
                protectedSheet = "1".equals(attribute(attributes, "sheet"))
                    || "true".equalsIgnoreCase(attribute(attributes, "sheet"));
            }
            super.startElement(uri, localName, qName, attributes);
        }

        private boolean protectedSheet() {
            return protectedSheet;
        }
    }

    private abstract static class BaseSheetHandler implements XSSFSheetXMLHandler.SheetContentsHandler {
        private CellBudget budget;
        private int currentRow = -1;
        private Map<Integer, String> currentCells = Map.of();

        @Override
        public final void startRow(int rowNum) {
            if (rowNum <= currentRow || rowNum >= 1048576) throw badRequest("Excel 行号重复或超出范围");
            if (this instanceof DataSheetHandler data) {
                data.errorCells.clear();
                data.nonTextCells.clear();
                data.dateCells.clear();
                data.numberCells.clear();
            }
            currentRow = rowNum;
            currentCells = new TreeMap<>();
        }

        @Override
        public final void cell(String cellReference, String formattedValue, XSSFComment comment) {
            if (cellReference == null || cellReference.isBlank()) {
                throw badRequest("Excel 单元格引用不正确");
            }
            final int column;
            try {
                column = new CellReference(cellReference).getCol();
            } catch (RuntimeException error) {
                throw badRequest("Excel 单元格引用不正确");
            }
            if (column >= MAX_COLUMNS) {
                throw badRequest("Excel 工作簿不能超过 64 列");
            }
            var value = formattedValue == null ? "" : formattedValue;
            if (value.chars().anyMatch(c -> c < 32 && c != '\t' && c != '\n' && c != '\r')) {
                throw badRequest("Excel 单元格包含非法控制字符");
            }
            if (value.length() > MAX_CELL_CHARACTERS) {
                throw badRequest("Excel 单元格不能超过 32,767 个字符");
            }
            budget.consume(value);
            if (column < 0 || new CellReference(cellReference).getRow() != currentRow
                    || currentCells.put(column,value) != null) throw badRequest("单元格位置重复或行号不符");
        }

        @Override
        public final void endRow(int rowNum) {
            if (rowNum != currentRow) {
                throw badRequest("Excel 行结构不正确");
            }
            acceptRow(rowNum, currentCells);
            currentCells = Map.of();
        }

        protected abstract void acceptRow(int zeroBasedRow, Map<Integer, String> cells);
    }

    private static final class DiscardingSheetHandler extends BaseSheetHandler {
        @Override
        protected void acceptRow(int zeroBasedRow, Map<Integer, String> cells) {
            // The guide is intentionally not retained; BaseSheetHandler still enforces cell/column limits.
        }
    }

    private static final class MetaSheetHandler extends BaseSheetHandler {
        private final Map<Integer, Map<Integer, String>> rows = new TreeMap<>();

        @Override
        protected void acceptRow(int zeroBasedRow, Map<Integer, String> cells) {
            var nonBlank = new TreeMap<Integer, String>();
            cells.forEach((column, value) -> {
                var normalized = normalized(value);
                if (!normalized.isBlank()) {
                    nonBlank.put(column, normalized);
                }
            });
            if (!nonBlank.isEmpty()) {
                rows.put(zeroBasedRow, Collections.unmodifiableMap(nonBlank));
            }
        }

        private void validate(MasterDataImportDefinitionRegistry.ImportDefinition definition) {
            var expected = List.of(
                List.of("key", "value"),
                List.of("contract", "A143"),
                List.of("type", definition.type()),
                List.of("version", String.valueOf(TEMPLATE_VERSION)),
                List.of("dataSheet", DATA_SHEET),
                List.of("headerRow", "2"),
                List.of("maxDataRows", String.valueOf(MAX_DATA_ROWS))
            );
            if (rows.size() != expected.size()) {
                throw badRequest("__meta 元数据不匹配");
            }
            for (int row = 0; row < expected.size(); row++) {
                var actual = rows.get(row);
                if (actual == null
                    || actual.size() != 2
                    || !expected.get(row).get(0).equals(actual.get(0))
                    || !expected.get(row).get(1).equals(actual.get(1))) {
                    throw badRequest("__meta 元数据不匹配");
                }
            }
        }
    }

    private static final class DataSheetHandler extends BaseSheetHandler {
        private final MasterDataImportDefinitionRegistry.ImportDefinition definition;
        private final List<ParsedRow> rows = new ArrayList<>();
        private boolean signed;
        private final Set<Integer> textColumns = new HashSet<>();
        private final Set<Integer> nonTextCells = new HashSet<>();
        private final Set<Integer> numberCells = new HashSet<>();
        private final Set<Integer> dateCells = new HashSet<>();
        private final Set<Integer> errorCells = new HashSet<>();
        private final Map<String,Integer> columns = new LinkedHashMap<>();

        private boolean categoryImport() { return "productCategory".equals(definition.type()); }
        private boolean legacyOrder;

        private boolean numericColumn(int col) {
            if (definition.partner()) return col==6 || col==8;
            return List.of("qty","base","line").stream().anyMatch(key -> Objects.equals(columns.get(key),col));
        }

        private void mapHeaders() {
            for (var field : definition.fields()) {
                for (var entry : headerCells.entrySet()) {
                    if (!field.workbookHeader().equals(normalized(entry.getValue()))) continue;
                    if (field.textOnly()) textColumns.add(entry.getKey());
                    if (columns.put(field.key(),entry.getKey()) != null) throw badRequest("Excel 表头包含重复列");
                }
                if (field.required() && !columns.containsKey(field.key())) throw badRequest("缺少表头：" + field.header());
            }
            if (headerCells.entrySet().stream().anyMatch(e -> !columns.containsValue(e.getKey()) && !normalized(e.getValue()).isEmpty()))
                throw badRequest("Excel 表头包含未知列，禁止填写版本或审核状态");
        }
        private Map<Integer, String> headerCells = Map.of();

        private DataSheetHandler(MasterDataImportDefinitionRegistry.ImportDefinition definition) {
            this.definition = definition;
            if (categoryImport()) textColumns.addAll(Set.of(0,2));
            if (definition.fitment() || definition.partner()) for (int i=0;i<definition.fields().size();i++)
                if (definition.fields().get(i).textOnly()) textColumns.add(i);
        }

        @Override
        protected void acceptRow(int zeroBasedRow, Map<Integer, String> cells) {
            if (zeroBasedRow < 2 && !errorCells.isEmpty()) throw badRequest("模板签名或表头含错误值");
            if (zeroBasedRow == 0) signed = "BOM_IMPORT_V1".equals(cells.get(0));
            if (zeroBasedRow == 1) {
                legacyOrder = categoryImport() && "排序".equals(normalized(cells.get(3)));
                headerCells = Map.copyOf(cells);
                if (definition.bomImport()) mapHeaders();
                return;
            }
            if (zeroBasedRow < 2 || (!definition.partner() || errorCells.isEmpty()) && cells.values().stream().map(MasterDataImportWorkbookService::normalized).allMatch(String::isBlank)) {
                return;
            }
            if (rows.size() >= MAX_DATA_ROWS) {
                throw payloadTooLarge("Excel 非空数据行不能超过 5,000 行");
            }
            cells.entrySet().stream()
                .filter(entry -> definition.bomImport() ? !columns.containsValue(entry.getKey()) : entry.getKey() >= definition.fields().size() + (legacyOrder ? 1 : 0))
                .filter(entry -> !normalized(entry.getValue()).isBlank())
                .findFirst()
                .ifPresent(entry -> {
                    throw badRequest("数据行包含未定义列");
                });

            var rowNo = zeroBasedRow + 1;
            var payload = new LinkedHashMap<String, String>();
            var errors = new ArrayList<RowError>();
            for (int column = 0; column < definition.fields().size(); column++) {
                var field = definition.fields().get(column);
                int index = definition.bomImport() ? columns.getOrDefault(field.key(),-1) : (legacyOrder && column >= 3 ? column+1 : column);
                var original = cells.getOrDefault(index,"");
                var raw = normalized(original);
                if (categoryImport() && column==2 && nonTextCells.contains(index) && (!original.isEmpty() || errorCells.contains(index))) {
                    errors.add(new RowError(rowNo,"parentCode","CODE_TYPE","上级分类须为文本，请保留前导零",original));
                    continue;
                }
                if (categoryImport() && column==0 && (nonTextCells.contains(index) || !original.matches("[0-9]{1,80}"))) {
                    errors.add(new RowError(rowNo,"code","CATEGORY_CODE","分类编码须为纯数字文本，请保留前导零",original));
                    continue;
                }
                if (("product".equals(definition.type()) || "productName".equals(definition.type()) || "productCategory".equals(definition.type()))
                        && !raw.isBlank() && normalized(headerCells.get(index)).isEmpty())
                    throw badRequest("数据行包含无表头的预设列");
                if (definition.bomImport() || definition.fitment() || definition.partner()) {
                    // Keep the original value for the receipt only. Never use a display format as a key.
                    if (nonTextCells.contains(index) && (!raw.isBlank() || errorCells.contains(index))) {
                        payload.put("_raw."+field.key(),original);
                        errors.add(new RowError(rowNo,field.key(),"CODE_TYPE",
                            new CellReference(zeroBasedRow,index).formatAsString()+" "+field.header()+"请设为文本格式并重新输入",original));
                        continue;
                    }
                    if (definition.bomImport() && field.textOnly()) raw = bomCode(original);
                    if (dateCells.contains(index) && !raw.isBlank())
                        errors.add(new RowError(rowNo,field.key(),"DATE_CELL",field.header()+"不能使用日期或时间格式",original));
                    if (errorCells.contains(index))
                        errors.add(new RowError(rowNo,field.key(),"CELL_ERROR",field.header()+"含 Excel 错误值",original));
                    if (definition.partner() && numberCells.contains(index) && !dateCells.contains(index) && raw.length()<=128) {
                        try {
                            var decimal=new BigDecimal(raw).stripTrailingZeros();
                            if (decimal.scale()>=-12 && decimal.scale()<=6) raw=decimal.toPlainString();
                        } catch (ArithmeticException | NumberFormatException ignored) { /* invalid literals fail the field rules */ }
                    }
                    if (!definition.partner() && numericColumn(index) && raw.length() <= 128) {
                        try {
                            var exact = new BigDecimal(raw).stripTrailingZeros();
                            if (exact.scale() >= -16 && exact.scale() <= Math.max(4,field.scale())) raw = exact.toPlainString();
                        } catch (NumberFormatException ignored) { /* field validation below */ }
                    }
                    if (raw.isBlank() || !original.equals(raw)) payload.put("_raw."+field.key(),original);
                }
                if (raw.isBlank()) {
                    raw = field.defaultValue();
                }
                if (raw == null || raw.isBlank()) {
                    if (field.required()) {
                        errors.add(new RowError(rowNo, field.key(), "REQUIRED", field.header() + "为必填项", null));
                    }
                    continue;
                }
                if (definition.bomImport() && "method".equals(field.key())) {
                    try {
                        raw=com.bld.erp.production.application.ProductionIssuePolicy.resolve(null,raw).label;
                    } catch (org.springframework.web.server.ResponseStatusException invalid) {
                        errors.add(new RowError(rowNo,field.key(),"INVALID_ENUM",invalid.getReason(),raw));
                        continue;
                    }
                }
                var normalizedField = normalizeField(rowNo, field, raw, errors);
                if (definition.bomImport() && !original.equals(normalizedField)) payload.put("_raw."+field.key(),original);
                payload.put(field.key(), normalizedField);
            }
            if (definition.bomImport() && rows.isEmpty()) {
                var order = new String[Collections.max(columns.values())+1];
                java.util.Arrays.fill(order,"");
                columns.forEach((key,index) -> {
                    order[index] = key;
                    payload.put("_header."+key,headerCells.get(index));
                });
                payload.put("_columns",String.join(",",order));
            }

            definition.hiddenDefaults().forEach(payload::putIfAbsent);
            if ("productName".equals(definition.type()) && !payload.getOrDefault("categoryIds","").isBlank()
                    && "true".equals(payload.getOrDefault("isUniversal","true")))
                errors.add(new RowError(rowNo, "categoryIds", "BUSINESS_RULE",
                    "通用名称不能填写适用分类，请将是否通用设为否或清空分类", payload.get("categoryIds")));
            rows.add(new ParsedRow(rowNo, payload, errors));
        }

        private void validateHeaders() {
            if (definition.bomImport()) {
                if (columns.isEmpty()) throw badRequest("缺少 BOM 表头");
                return;
            }
            var expected = definition.headers();
            var actual = new ArrayList<String>(expected.size());
            for (int column = 0; column < expected.size(); column++) {
                String label = normalized(headerCells.get(legacyOrder && column>=3 ? column+1 : column));
                if (categoryImport() || Set.of("product","productName").contains(definition.type())) {
                    label = label.replace("类别","分类");
                    if (categoryImport() && column==2 && "上级分类编码".equals(label)) label=expected.get(column);
                }
                actual.add(label);
            }
            // Accept only the original partner template at the original column positions.
            if (definition.partner() && actual.subList(1,4).equals(List.of("我方物料编码","对方编码","对方名称"))) {
                for (int i=1; i<=3; i++) actual.set(i, expected.get(i));
            }
            var extra = headerCells.entrySet().stream()
                .filter(entry -> entry.getKey() >= expected.size() + (legacyOrder ? 1 : 0))
                .map(Map.Entry::getValue)
                .map(MasterDataImportWorkbookService::normalized)
                .filter(value -> !value.isBlank())
                .findFirst();
            // V24 dictionary downloads may omit the whole optional suffix. Never accept an unlabelled value.
            int legacy = switch(definition.type()) { case "product" -> expected.size()-1; case "productName" -> 2; case "productCategory" -> 5; default -> 0; };
            if (legacy>0 && extra.isEmpty() && actual.subList(0,legacy).equals(expected.subList(0,legacy))
                    && actual.subList(legacy,actual.size()).stream().allMatch(String::isBlank)) return;
            // Pre-currency customer and supplier templates omit only the final optional field.
            if (expected.getLast().equals("默认币种") && actual.getLast().isBlank() && extra.isEmpty()
                    && actual.subList(0,actual.size()-1).equals(expected.subList(0,expected.size()-1))) return;
            if (extra.isPresent() || !actual.equals(expected)) {
                var nonBlank = actual.stream().filter(value -> !value.isBlank()).toList();
                if (new HashSet<>(nonBlank).size() != nonBlank.size()) {
                    throw badRequest("Excel 表头包含重复列");
                }
                var expectedSet = new HashSet<>(expected);
                if (extra.isPresent() || nonBlank.stream().anyMatch(value -> !expectedSet.contains(value))) {
                    throw badRequest("Excel 表头包含未知列");
                }
                throw badRequest("Excel 表头缺失或顺序不匹配");
            }
        }

        private List<ParsedRow> rows() {
            return List.copyOf(rows);
        }

        private static String normalizeField(
            int rowNo,
            MasterDataImportDefinitionRegistry.FieldDefinition field,
            String value,
            List<RowError> errors
        ) {
            return switch (field.kind()) {
                case TEXT -> normalizeText(rowNo, field, value, errors);
                case INTEGER -> normalizeInteger(rowNo, field, value, errors);
                case DECIMAL -> normalizeDecimal(rowNo, field, value, errors);
                case BOOLEAN -> normalizeBoolean(rowNo, field, value, errors);
                case ENUM -> normalizeEnum(rowNo, field, value, errors);
            };
        }

        private static String normalizeText(
            int rowNo,
            MasterDataImportDefinitionRegistry.FieldDefinition field,
            String value,
            List<RowError> errors
        ) {
            if (field.maxLength() > 0 && value.length() > field.maxLength()) {
                errors.add(new RowError(
                    rowNo,
                    field.key(),
                    "TOO_LONG",
                    field.header() + "不能超过 " + field.maxLength() + " 个字符",
                    value
                ));
            }
            return value;
        }

        private static String normalizeInteger(
            int rowNo,
            MasterDataImportDefinitionRegistry.FieldDefinition field,
            String value,
            List<RowError> errors
        ) {
            if (NEGATIVE_INTEGER.matcher(value).matches()) {
                errors.add(new RowError(rowNo, field.key(), "OUT_OF_RANGE", field.header() + "不能为负数", value));
                return value;
            }
            if (!ORDINARY_INTEGER.matcher(value).matches()) {
                errors.add(new RowError(rowNo, field.key(), "TYPE_ERROR", field.header() + "必须为非负整数", value));
                return value;
            }
            try {
                var integer = new BigInteger(value);
                if (integer.toString().length() > field.precision() || integer.compareTo(BigInteger.valueOf(Integer.MAX_VALUE)) > 0) {
                    errors.add(new RowError(rowNo, field.key(), "OUT_OF_RANGE", field.header() + "超出可用范围", value));
                }
                return integer.toString();
            } catch (NumberFormatException error) {
                errors.add(new RowError(rowNo, field.key(), "TYPE_ERROR", field.header() + "必须为非负整数", value));
                return value;
            }
        }

        private static String normalizeDecimal(
            int rowNo,
            MasterDataImportDefinitionRegistry.FieldDefinition field,
            String value,
            List<RowError> errors
        ) {
            if (NEGATIVE_DECIMAL.matcher(value).matches()) {
                errors.add(new RowError(rowNo, field.key(), "OUT_OF_RANGE", field.header() + "不能为负数", value));
                return value;
            }
            if (!PartnerPriceWriter.DecimalLiteral.ordinary(value) || !ORDINARY_DECIMAL.matcher(value).matches()) {
                errors.add(new RowError(rowNo, field.key(), "TYPE_ERROR", field.header() + "必须为普通非负十进制数", value));
                return value;
            }
            try {
                var decimal = new BigDecimal(value);
                var integerDigits = Math.max(0, decimal.precision() - decimal.scale());
                if (decimal.precision() > field.precision()
                    || decimal.scale() > field.scale()
                    || integerDigits > field.precision() - field.scale()) {
                    errors.add(new RowError(
                        rowNo,
                        field.key(),
                        "OUT_OF_RANGE",
                        field.header() + "最多 " + field.precision() + " 位数字、" + field.scale() + " 位小数",
                        value
                    ));
                }
                var stripped = decimal.stripTrailingZeros();
                return stripped.signum() == 0 ? "0" : stripped.toPlainString();
            } catch (NumberFormatException error) {
                errors.add(new RowError(rowNo, field.key(), "TYPE_ERROR", field.header() + "必须为普通非负十进制数", value));
                return value;
            }
        }

        private static String normalizeBoolean(
            int rowNo,
            MasterDataImportDefinitionRegistry.FieldDefinition field,
            String value,
            List<RowError> errors
        ) {
            return switch (value) {
                case "是", "true" -> "true";
                case "否", "false" -> "false";
                default -> {
                    errors.add(new RowError(
                        rowNo,
                        field.key(),
                        "INVALID_BOOLEAN",
                        field.header() + "只允许 是/否/true/false",
                        value
                    ));
                    yield value;
                }
            };
        }

        private static String normalizeEnum(
            int rowNo,
            MasterDataImportDefinitionRegistry.FieldDefinition field,
            String value,
            List<RowError> errors
        ) {
            if (!field.allowedValues().contains(value)) {
                errors.add(new RowError(
                    rowNo,
                    field.key(),
                    "INVALID_ENUM",
                    field.header() + "不在允许值范围内",
                    value
                ));
            }
            return value;
        }
    }
}
