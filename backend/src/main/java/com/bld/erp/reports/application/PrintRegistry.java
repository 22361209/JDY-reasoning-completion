package com.bld.erp.reports.application;

import com.bld.erp.production.application.ProductionSnapshotSql;
import com.bld.erp.shared.application.AccountTimeZone;
import com.bld.erp.shared.application.CustomerPo;
import com.bld.erp.shared.application.PdfFont;

import java.io.ByteArrayOutputStream;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.shared.application.OperationLogCommand;
import static com.bld.erp.reports.application.PrintLayoutValidator.*;
import java.nio.charset.StandardCharsets;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionTemplate;

import com.bld.erp.shared.application.DocumentPermissionPolicy;
import com.bld.erp.shared.application.DocumentAction;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.security.CurrentPermissionService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

@org.springframework.stereotype.Service
public class PrintRegistry {
    private final OperationLogService logs;
    private final CurrentSessionService session;
    private final CurrentPermissionService permissionService;

    private final TenantJdbc jdbcTemplate;
    private final DocumentPermissionPolicy documentPermissionPolicy;

    private final TransactionTemplate readOnly;
    private final TransactionTemplate write;

    public PrintRegistry(
        TenantJdbc jdbcTemplate,
        DocumentPermissionPolicy documentPermissionPolicy,
        CurrentSessionService session,
        CurrentPermissionService permissionService, OperationLogService logs,
        @org.springframework.beans.factory.annotation.Qualifier("tenantTransactionManager")
        org.springframework.transaction.PlatformTransactionManager manager
    ) {
        readOnly=new TransactionTemplate(manager);
        readOnly.setReadOnly(true);
        write=new TransactionTemplate(manager);
        this.logs = logs;
        this.permissionService = permissionService;
        this.session = session;
        this.jdbcTemplate = jdbcTemplate;
        this.documentPermissionPolicy = documentPermissionPolicy;
    }

    @TenantTransactional(readOnly = true)
    public ResponseEntity<String> exportCsv(String documentType, String billNo) {
        return exportCsv(documentType, billNo, DisplayMode.OWN);
    }

    @TenantTransactional(readOnly = true)
    public ResponseEntity<String> exportCsv(String documentType, String billNo,
            DisplayMode displayMode) {
        var payload = payload(documentType, billNo, displayMode);
        var csv = new StringBuilder("\ufeff");
        csv.append("单据类型,").append(escapeCsv(title(documentType))).append('\n');
        csv.append("单据编号,").append(escapeCsv(String.valueOf(payload.header().get("billNo")))).append('\n');
        if (payload.header().containsKey("auditorName")) {
            csv.append("制单,").append(escapeCsv(String.valueOf(payload.header().get("createdByName")))).append('\n');
            csv.append("审核,").append(escapeCsv(String.valueOf(payload.header().get("auditorName")))).append('\n');
        }
        for (var c : payload.extras()) csv.append(c.title()).append(',').append(c.csv(payload.header())).append('\n');
        csv.append("往来单位,").append(escapeCsv(counterparty(payload))).append('\n');
        csv.append("业务日期,").append(escapeCsv(String.valueOf(payload.header().get("billDate")))).append('\n');
        if (payload.header().containsKey("currency"))
            csv.append("币种,").append(escapeCsv(String.valueOf(payload.header().get("currency")))).append('\n');
        if (payload.mode()!=null) csv.append("汇率,").append(payload.summary("exchangeRate")).append('\n')
            .append("本位币含税合计,").append(payload.summary("baseAmount")).append('\n');
        csv.append("状态,").append(escapeCsv(String.valueOf(payload.header().get("status")))).append('\n');
        csv.append('\n');
        var columns = payload.columns();
        csv.append(String.join(",", columns.stream().map(Column::title).toList())).append('\n');
        for (var line : payload.lines()) {
            csv.append(String.join(",", columns.stream().map(c -> c.csv(line)).toList())).append('\n');
        }
        var fileName = documentType + "-" + billNo + ".csv";
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(fileName, StandardCharsets.UTF_8).build().toString())
            .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
            .body(csv.toString());
    }

    @TenantTransactional(readOnly = true)
    public ResponseEntity<String> printHtml(String documentType, String billNo) {
        return printHtml(documentType, billNo, CommercialPrint.landscape(documentType) ? DisplayMode.BOTH : DisplayMode.OWN);
    }

    @TenantTransactional(readOnly = true)
    public ResponseEntity<String> printHtml(String documentType, String billNo,
            DisplayMode displayMode) {
        var payload = payload(documentType, billNo, displayMode);
        var template = effectiveTemplate(documentType);
        return ResponseEntity.ok()
            .contentType(new MediaType("text", "html", StandardCharsets.UTF_8))
            .body(CommercialPrint.render(documentType, title(documentType), payload, template, pageSpec(template)));
    }

    @TenantTransactional(readOnly = true)
    public Map<String, Object> printTemplateConfig(String documentType) {
        var entry = entry(documentType);
        if (!canManage() && !canRead(documentType))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "当前角色无权读取此单据");
        return templateResponse(entry.type(), printTemplate(documentType));
    }

    @TenantTransactional(readOnly = true)
    public List<Map<String, Object>> printTemplates() {
        return templates(null,null).stream()
            .filter(row -> Boolean.TRUE.equals(row.get("enabled")) && !Boolean.TRUE.equals(row.get("isBuiltin")))
            .toList();
    }

    @TenantTransactional
    public Map<String, Object> savePrintTemplate(String documentType, PrintTemplateRequest request) {
        if (!canManage()) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "当前角色无权维护打印模板");
        if ("purchase-plan".equals(documentType)) throw new com.bld.erp.shared.application.PurchasePlanRetired();
        if (!supportedDocumentTypes().contains(documentType)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "暂不支持该单据模板");
        }
        var templateCode = request.templateCode == null || request.templateCode.isBlank() ? "STANDARD" : request.templateCode.trim();
        if (request.templateName!=null) singleLine(request.templateName);
        var templateName = request.templateName == null || request.templateName.isBlank() ? "标准套打模板" : request.templateName.trim();
        var roleCode = request.roleCode == null || request.roleCode.isBlank() ? null : request.roleCode.trim();
        var companyName = request.companyName == null || request.companyName.isBlank() ? "" : request.companyName.trim();
        var headerNote = request.headerNote == null ? "" : request.headerNote.trim();
        var footerNote = request.footerNote == null ? "" : request.footerNote.trim();
        var showSignature = request.showSignature == null || request.showSignature;
        var showSeal = request.showSeal == null || request.showSeal;
        var isDefault = request.isDefault == null || request.isDefault;
        var paperSize = normalizePaperSize(request.paperSize);
        var pageOrientation = normalizeOrientation(request.pageOrientation);
        var marginTopMm = clampDecimal(request.marginTopMm, 0, 50, BigDecimal.valueOf(12));
        var marginRightMm = clampDecimal(request.marginRightMm, 0, 50, BigDecimal.valueOf(12));
        var marginBottomMm = clampDecimal(request.marginBottomMm, 0, 50, BigDecimal.valueOf(12));
        var marginLeftMm = clampDecimal(request.marginLeftMm, 0, 50, BigDecimal.valueOf(12));
        var copyCount = clampInt(request.copyCount, 1, 5, 1);
        lock(documentType);
        require(!BUILTIN.equalsIgnoreCase(templateCode));
        require(templateCode.matches("[A-Za-z0-9_-]{2,64}"));
        clean(companyName,200);
        clean(headerNote,240);
        clean(footerNote,240);
        clean(templateName,120);
        role(roleCode);
        var previousRows = jdbcTemplate.queryForList("""
            SELECT t.archived_at, max(r.schema_version) AS schema_version
            FROM sys_print_template t LEFT JOIN sys_print_template_revision r ON r.template_id=t.id
              AND r.revision_no IN (t.published_revision_no,t.draft_revision_no)
            WHERE t.document_type=? AND t.template_code=? GROUP BY t.id
            """,documentType,templateCode);
        for (var existing:previousRows) {
            conflict(existing.get("archived_at")==null);
            if (Integer.valueOf(2).equals(existing.get("schema_version")))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"新版模板请使用打印模板设计器维护");
        }
        if (isDefault) clearDefaults(documentType,roleCode,templateCode);
        jdbcTemplate.update("""
            INSERT INTO sys_print_template (
                document_type, template_code, template_name, role_code, company_name, header_note, footer_note,
                show_signature, show_seal, is_default, paper_size, page_orientation, margin_top_mm, margin_right_mm,
                margin_bottom_mm, margin_left_mm, copy_count, enabled, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, TRUE, now())
            ON CONFLICT (document_type, template_code) DO UPDATE
            SET template_name = EXCLUDED.template_name,
                role_code = EXCLUDED.role_code,
                company_name = EXCLUDED.company_name,
                header_note = EXCLUDED.header_note,
                footer_note = EXCLUDED.footer_note,
                show_signature = EXCLUDED.show_signature,
                show_seal = EXCLUDED.show_seal,
                is_default = EXCLUDED.is_default,
                paper_size = EXCLUDED.paper_size,
                page_orientation = EXCLUDED.page_orientation,
                margin_top_mm = EXCLUDED.margin_top_mm,
                margin_right_mm = EXCLUDED.margin_right_mm,
                margin_bottom_mm = EXCLUDED.margin_bottom_mm,
                margin_left_mm = EXCLUDED.margin_left_mm,
                copy_count = EXCLUDED.copy_count,
                enabled = TRUE,
                updated_at = now()
            WHERE NOT sys_print_template.builtin_pointer AND sys_print_template.archived_at IS NULL
            """, documentType, templateCode, templateName, roleCode, companyName, headerNote, footerNote, showSignature, showSeal, isDefault,
            paperSize, pageOrientation, marginTopMm, marginRightMm, marginBottomMm, marginLeftMm, copyCount);
        var row = find(documentType,templateCode,true);
        var meta = metadata(documentType,true,true);
        var previous = row.get("published") == null ? null : (ObjectNode)row.get("published");
        var next = validate(meta,merge(meta,templateResponse(documentType,templateFromRow(row)),previous));
        int no = revision(row.get("id"),next,true);
        // The compatibility endpoint publishes immediately. Keep any pending layout separate
        // and ahead of the new publication so a later publish cannot move history backwards.
        if (row.get("draftRevisionNo") != null) {
            conflict(jdbcTemplate.update("""
                UPDATE sys_print_template_revision SET revision_no=? WHERE template_id=? AND revision_no=? AND status='DRAFT'
                """,no+1,row.get("id"),row.get("draftRevisionNo")) == 1);
        }
        jdbcTemplate.update("""
            UPDATE sys_print_template SET published_revision_no=?,version=version+1,updated_by=?,
                draft_revision_no=CASE WHEN draft_revision_no IS NOT NULL THEN ? END WHERE id=?
            """,no,session.currentUsername(),no+1,row.get("id"));
        audit("PRINT_LEGACY",documentType,templateCode,roleCode);
        return describe(documentType,find(documentType,templateCode,true),true,isDefault);
    }

    private record PdfSource(DocumentPayload data, PrintTemplate template, UUID documentId) {}

    private static DisplayMode resolvedMode(String type,DisplayMode requested) {
        if(requested!=null) return requested;
        return CommercialPrint.landscape(type) ? DisplayMode.BOTH : DisplayMode.OWN;
    }

    private static String digest(String operation,DisplayMode mode,String template) {
        String params=operation+"\n"+mode.name()+"\n"+java.util.Objects.toString(template,"").strip();
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                .digest(params.getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    @TenantTransactional(propagation=Propagation.NEVER)
    public ResponseEntity<byte[]> printPdf(String documentType,String billNo) {
        return printPdf(documentType,billNo,null,null,true);
    }

    @TenantTransactional(propagation=Propagation.NEVER)
    public ResponseEntity<byte[]> printPdf(String documentType,String billNo,DisplayMode mode) {
        return printPdf(documentType,billNo,mode,null,true);
    }

    @TenantTransactional(propagation=Propagation.NEVER)
    public ResponseEntity<byte[]> printPdf(String documentType,String billNo,DisplayMode mode,UUID requestId) {
        return printPdf(documentType,billNo,mode,requestId,true);
    }

    @TenantTransactional(propagation=Propagation.NEVER)
    public ResponseEntity<byte[]> printPdf(String documentType,String billNo,DisplayMode displayMode,UUID requestId,boolean countEvent) {
        var mode=resolvedMode(documentType,displayMode);
        var source=readOnly.execute(tx->{
            var data=payload(documentType,billNo,mode);
            if(!metadata(documentType,true,false).allowedStatuses().contains(data.header().get("status")))
                throw new ResponseStatusException(HttpStatus.CONFLICT,"当前单据状态不允许打印");
            return new PdfSource(data,effectiveTemplate(documentType),(UUID)data.header().get("documentId"));
        });
        var fileName=documentType+"-"+billNo+".pdf";
        var response=ResponseEntity.ok().header("Cache-Control","private, no-store")
            .header(HttpHeaders.CONTENT_DISPOSITION,ContentDisposition.inline().filename(fileName,StandardCharsets.UTF_8).build().toString())
            .contentType(MediaType.APPLICATION_PDF);
        if(!countEvent) return response.build();

        // No tenant connection or row lock is held while embedding fonts and compressing the PDF.
        var pdf=renderPdf(documentType,source.data(),source.template());
        var key=requestId==null ? UUID.randomUUID() : requestId;
        var hash=digest("PDF",mode,source.template().templateCode());
        long count=write.execute(tx->countPrint(documentType,billNo,key,source.documentId(),hash));
        return response.header("X-Print-Count",Long.toString(count)).body(pdf);
    }

    @TenantTransactional
    public long recordPrint(String type,String no,UUID requestId,UUID documentId,DisplayMode mode,String templateCode) {
        if (documentId==null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"缺少单据标识");
        return countPrint(type,no,requestId,documentId,digest("PRINT",resolvedMode(type,mode),templateCode));
    }

    private long countPrint(String type,String no,UUID requestId,UUID documentId,String requestDigest) {
        if (requestId==null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"缺少打印请求标识");
        entry(type);
        if (!canRead(type)) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"当前角色无权打印此单据");
        return com.bld.erp.shared.application.DocumentHeader.printed(jdbcTemplate,type,no,requestId,documentId,
            requestDigest,metadata(type,true,false).allowedStatuses());
    }

    public enum DisplayMode { OWN, PARTNER, BOTH }

    public record PrintFieldDef(String key, String label, String level, String type, Integer precision,
                                String unit, boolean defaultVisible, String missingPolicy) {}

    public record PrintDocumentMeta(String documentType, String label, String category, String permissionPrefix,
            List<String> allowedStatuses, List<DisplayMode> supportsDisplayMode, boolean supportsPrice,
            boolean supportsCurrency, List<PrintFieldDef> headerFields, List<PrintFieldDef> lineColumns,
            List<PrintFieldDef> summaryFields, boolean canRead, boolean canManage) {}

    public record PrintDocumentPayload(String documentId,String documentType, DisplayMode displayMode, Map<String,String> header,
            List<Map<String,String>> lines, Map<String,String> summary, Map<String,Object> template, ObjectNode layout) {}

    private boolean canManage() {
        return permissionService.hasPermission("system.print_template.manage");
    }

    private boolean canRead(String type) {
        if (entry(type).category().equals("委外")) return permissionService.hasPermission("production.document.read");
        return documentPermissionPolicy.hasPermission(permissionDocumentType(type), DocumentAction.READ);
    }

    @TenantTransactional(readOnly = true)
    public List<PrintDocumentMeta> capabilities() {
        TenantContext.requireTenant();
        boolean manage = canManage();
        return supportedDocumentTypes().stream().map(type -> metadata(type, canRead(type), manage)).toList();
    }

    private static PrintFieldDef field(String level, Column column) {
        String key = column.key();
        boolean decimal = column.numeric() && !key.equals("lineNo");
        Integer precision = decimal ? switch (key) {
            case "exchangeRate", "originalUnitPrice", "unitPrice", "taxInclusiveUnitPrice" -> 6;
            case "qty", "pickingQty", "packedQty", "releasedQty", "closedShortQty", "reshipQty", "issueQty", "availableQty", "completedQty", "totalQty", "taxRate" -> 4;
            default -> 2;
        } : null;
        String unit = switch (key) {
            case "taxRate" -> "%";
            case "qty", "pickingQty", "packedQty", "releasedQty", "closedShortQty", "reshipQty", "issueQty", "availableQty", "completedQty", "totalQty" -> "unit";
            case "grossWeight", "netWeight" -> "kg";
            case "exchangeRate" -> "";
            case "baseAmount" -> "本位币";
            default -> decimal ? "单据币种" : "";
        };
        String missing = switch (key) {
            case "partnerCode", "partnerName" -> "未维护";
            case "ownCode", "ownName", "productCode", "productName", "spec", "unit", "warehouse",
                 "supplierCode", "bomCode", "sourceWarehouse", "counterparty", "currency", "taxIncluded" -> "历史未留存";
            default -> decimal ? "历史未留存" : "";
        };
        return new PrintFieldDef(key, column.title(), level, decimal ? "decimal" : key.equals("billDate") ? "date" : "text",
            precision, unit, !key.startsWith("partner"), missing);
    }

    private PrintDocumentMeta metadata(String type, boolean read, boolean manage) {
        String category = entry(type).category();
        boolean trade = category.equals("销售") || category.equals("采购");
        boolean production = category.equals("生产");
        var header = new ArrayList<>(List.of(new Column("billNo","单据编号"), new Column("billDate","业务日期"),
            new Column("status","状态"), new Column("counterparty",trade ? (category.equals("采购") ? "供应商" : "客户") : "往来单位"), new Column("createdByName","制单")));
        if (production) header.addAll(List.of(new Column("auditorName","审核"), new Column("currentWorkshopName","车间现名参考"),
            new Column("redSourceBillNo","红冲原单号")));
        if (type.equals("product-in")) header.add(new Column("moldNo","模具号"));
        if (trade) header.add(new Column("currency","币种"));
        if (!production) header.add(new Column("auditorName","审核"));
        var summary = new ArrayList<>(List.of(new Column("totalAmount","合计金额",true)));
        if (trade) summary.addAll(List.of(new Column("exchangeRate","汇率",true), new Column("baseAmount","本位币含税合计",true)));
        var columns = new ArrayList<>(columns(production, trade ? DisplayMode.BOTH : null, category));
        if (!trade) columns.add(columns.indexOf(new Column("qty","数量",true)), new Column("unit","单位"));
        if (CommercialPrint.SALES.contains(type)) columns.add(1,new Column("customerPoNo","客户订单号"));
        columns.add(new Column("netWeight","净重",true));
        columns.add(new Column("grossWeight","毛重",true));
        if (type.equals("delivery-notice")) columns.addAll(List.of(
            new Column("pickingQty","待拣打包中",true), new Column("packedQty","已打包待发",true),
            new Column("releasedQty","已释放",true),new Column("cartonCount","箱数",true),new Column("shippingMark","唛头")));
        if (type.equals("sales-order")) columns.addAll(List.of(
            new Column("closedShortQty","行关闭余量",true),new Column("reshipQty","需补发",true)));
        if (type.equals("material-issue")) columns.add(new Column("heatLotNo","炉批号"));
        boolean trace = entry(type).traceable();
        if (trace) {
            header = traceHeader(type);
            columns = traceColumns(type);
            summary.clear();
            summary.add(new Column("totalQty","合计数量",true));
        }
        if (CommercialPrint.landscape(type)) {
            header.addAll(List.of(new Column("exchangeRate","汇率",true),new Column("taxBasis","含税录入"),
                new Column("taxRates","税率"),new Column("warehouse","仓库")));
            summary.addAll(List.of(new Column("totalQty","合计数量",true),new Column("netTotal","未税金额",true),
                new Column("taxTotal","税额",true),new Column("grossTotal","含税合计",true),new Column("amountUpper","价税合计（人民币大写）")));
        } else if (type.equals("production-task")) {
            summary.add(new Column("totalCompleted","完工量合计",true));
        } else if (type.equals("stock-transfer")) {
            header.addAll(List.of(new Column("fromWarehouse","调出仓"),new Column("toWarehouse","调入仓"),new Column("vehicle","承运车辆")));
            summary.add(0,new Column("totalQty","合计数量",true));
        }
        String permission = category.equals("委外") ? "production.document.read" : documentPermissionPolicy.permissionCode(permissionDocumentType(type), DocumentAction.READ);
        return new PrintDocumentMeta(type, title(type), category, permission.substring(0, permission.lastIndexOf('.')),
            trace ? List.of("DRAFT","AUDITED") : List.of("DRAFT","AUDITED","REVERSED"),
            trade ? List.of(DisplayMode.values()) : List.of(DisplayMode.OWN), !trace, trade,
            header.stream().map(c -> field("header",c)).toList(), columns.stream().map(c -> field("line",c)).toList(),
            summary.stream().map(c -> field("summary",c)).toList(), read, manage);
    }

    private static Map<String,String> values(Map<String,Object> row, List<PrintFieldDef> fields, DisplayMode mode) {
        var result = new LinkedHashMap<String,String>();
        for (var field : fields) {
            String key = field.key();
            if (mode == DisplayMode.OWN && key.startsWith("partner") || mode == DisplayMode.PARTNER && (key.startsWith("own") || key.equals("productCode") || key.equals("productName") || internalNumber(key))) continue;
            if (unpriced(row,key)) {
                result.put(key, "");
                continue;
            }
            Object raw = key.equals("status") ? CommercialPrint.status(row.get(key)) : row.get(key);
            String text = raw instanceof BigDecimal number ? number.toPlainString()
                : com.bld.erp.shared.application.AccountTimeZone.formatIfInstant(raw);
            result.put(key, text.isBlank()
                ? field.missingPolicy() : text);
        }
        return java.util.Collections.unmodifiableMap(new LinkedHashMap<>(result));
    }

    @TenantTransactional(readOnly = true)
    public PrintDocumentPayload printData(String documentType, String billNo, DisplayMode mode) {
        return preview(documentType,billNo,mode,null,"published",null);
    }

    private Map<String,String> sample(List<PrintFieldDef> fields,DisplayMode mode) {
        var row = new LinkedHashMap<String,Object>();
        for (var field : fields) row.put(field.key(),switch (field.type()) {
            case "decimal" -> "12.00";
            case "date" -> "2026-01-01";
            default -> "示例" + field.label();
        });
        return values(row,fields,mode);
    }

    @TenantTransactional(readOnly=true)
    public PrintDocumentPayload preview(String type,String billNo,DisplayMode mode,String code,String stage,String requestedRole) {
        require(supportedDocumentTypes().contains(type));
        boolean sample = billNo == null;
        if (sample || "draft".equals(stage)) manage();
        if (!sample && !canRead(type)) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"当前角色无权读取此单据");
        require("published".equals(stage) || "draft".equals(stage));
        var meta = metadata(type,!sample,canManage());
        var role = viewRole(requestedRole);
        var active = selected(rows(type,role,false),role);
        if ("draft".equals(stage) && code == null && active != null) code = (String)active.get("templateCode");
        var row = code == null ? active : BUILTIN.equalsIgnoreCase(code) ? null : find(type,code,canManage());
        var layout = layout(type,row,"draft".equals(stage));
        var display = mode == null ? DisplayMode.valueOf(layout.get("codeMode").asText()) : mode;
        require(meta.supportsDisplayMode().contains(display));
        var template = describe(type,row,false,row == null ? active == null :
            active != null && row.get("id").equals(active.get("id")));
        String name = layout.at("/header/companyName").asText();
        if (!sample && name.isBlank()) {
            var account = session.currentAccountSet();
            name = account == null ? "" : java.util.Objects.toString(account.get("name"),"").trim();
        }
        template.put("companyName",name);
        template.put("printedAt",AccountTimeZone.formatDateTime(java.time.Instant.now()));
        ((ObjectNode)layout.get("header")).put("companyName",name);
        if (sample) return new PrintDocumentPayload(null,type,display,sample(meta.headerFields(),display),
            List.of(sample(meta.lineColumns(),display)),sample(meta.summaryFields(),display),template,layout);
        var data = entry(type).loader().load(billNo,display,true);
        if (!meta.allowedStatuses().contains(data.header().get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"当前单据状态不允许打印");
        var fields=CommercialPrint.previewFields(type,data);
        if ("published".equals(stage) && (row==null || row.get("publishedRevisionNo")==null) && CommercialPrint.compact(type))
            PrintLayoutValidator.paperDefaults(layout,type,data);
        return new PrintDocumentPayload(data.header().get("documentId").toString(),type,display,values(fields,meta.headerFields(),display),
            data.lines().stream().map(line -> values(line,meta.lineColumns(),display)).toList(),
            values(fields,meta.summaryFields(),display),template,layout);
    }

    @FunctionalInterface
    private interface Loader {
        DocumentPayload load(String billNo, DisplayMode mode, boolean printing);
    }

    private record Entry(String type, String label, String category, String permissionKey, Loader loader, boolean traceable) {
        Entry(String type,String label,String category,String key,Loader loader) {
            this(type,label,category,key,loader,false);
        }
    }

    private Entry trace(String type,String label,String key,String sql) {
        return new Entry(type,label,type.startsWith("outsourcing-") ? "委外" : "生产",key,
            (bill,mode,printing) -> tracePayload(type,bill,mode,sql),true);
    }

    private Entry trade(String type, String label, String category, String key) {
        // Only these internal constants can become SQL identifiers.
        return new Entry(type, label, category, key, (bill, mode, printing) -> tradePayload(type.replace('-', '_'), bill, mode, printing));
    }

    private final Entry retiredPlan = trade("purchase-plan", "采购计划单", "采购", "purchasePlan");
    private final List<Entry> entries = List.of(
        trade("sales-quote", "销售报价单", "销售", "salesQuote"),
        trade("sales-order", "销售订单", "销售", "salesOrder"),
        trade("delivery-notice", "发货通知单", "销售", "deliveryNotice"),
        trade("sales-out", "销售出库单", "销售", "salesOut"),
        trade("sales-return", "销售退货单", "销售", "salesReturn"),
        trade("purchase-requisition", "采购申请单", "采购", "purchaseRequisition"),
        trade("purchase-order", "采购订单", "采购", "purchaseOrder"),
        trade("purchase-in", "采购入库单", "采购", "purchaseIn"),
        trade("purchase-return", "采购退货单", "采购", "purchaseReturn"),
        new Entry("other-stock-in", "其他入库单", "库存", "otherStockIn",
            (billNo, mode, printing) -> inventoryBillPayload("other_stock_in", "other_stock_in_line", "其他入库单", billNo, printing)),
        new Entry("other-stock-out", "其他出库单", "库存", "otherStockOut",
            (billNo, mode, printing) -> inventoryBillPayload("other_stock_out", "other_stock_out_line", "其他出库单", billNo, printing)),
        new Entry("stock-transfer", "调拨单", "库存", "stockTransfer",
            (billNo, mode, printing) -> stockTransferPayload(billNo, printing)),
        new Entry("stock-count-loss", "盘亏单", "库存", "stockCountLoss",
            (billNo, mode, printing) -> stockCountLossPayload(billNo, printing)),
        new Entry("material-issue", "生产领料单", "生产", "materialIssue",
            (billNo, mode, printing) -> productionBillPayload("production_material_issue", "production_material_issue_line", "issue_id", "生产领料单", billNo)),
        new Entry("material-return", "生产退料单", "生产", "materialReturn",
            (billNo, mode, printing) -> materialReturnPayload(billNo)),
        new Entry("product-in", "产品入库单", "生产", "productIn",
            (billNo, mode, printing) -> productionBillPayload("production_completion", "production_completion_line", "completion_id", "产品入库单", billNo)),
        trace("production-plan", "生产计划单", "productionPlan", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, to_char(b.created_at,'YYYY-MM-DD') AS "billDate",
                   b.department_name_snapshot AS counterparty, b.plan_reason AS remark,
                   b.operator_name_snapshot AS "createdByName", b.auditor_name_snapshot AS "auditorName",
                   coalesce(l.line_no,1) AS "lineNo",
                   CASE WHEN l.id IS NULL THEN b.product_code_snapshot ELSE l.product_code_snapshot END AS "productCode",
                   CASE WHEN l.id IS NULL THEN b.product_name_snapshot ELSE l.product_name_snapshot END AS "productName",
                   CASE WHEN l.id IS NULL THEN b.product_spec_snapshot ELSE l.product_spec_snapshot END AS "spec",
                   CASE WHEN l.id IS NULL THEN b.product_unit_snapshot ELSE l.product_unit_snapshot END AS "unit",
                   CASE WHEN l.id IS NULL THEN b.bom_code_snapshot ELSE l.bom_code_snapshot END AS "bomCode",
                   CASE WHEN l.id IS NULL THEN b.warehouse_name_snapshot ELSE l.warehouse_name_snapshot END AS warehouse,
                   CASE WHEN l.id IS NULL THEN b.planned_qty ELSE l.planned_qty END AS qty,
                   l.line_remark AS "lineRemark", l.source_sales_order_no AS "sourceOrderNo"
            FROM production_plan b
            LEFT JOIN production_plan_line l ON l.plan_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """),
        trace("production-task", "生产任务单", "productionTask", """
            SELECT doc.id AS "documentId", doc.bill_no AS "billNo", b.status, to_char(b.created_at,'YYYY-MM-DD') AS "billDate",
                   b.workshop_name_snapshot AS counterparty, p.bill_no AS "sourceBillNo",
                   b.operator_name_snapshot AS "createdByName", b.auditor_name_snapshot AS "auditorName",
                   link.line_no AS "lineNo",
                   b.product_code_snapshot AS "productCode",
                   b.product_name_snapshot AS "productName",
                   b.product_spec_snapshot AS "spec",
                   b.product_unit_snapshot AS "unit",
                   b.bom_code_snapshot AS "bomCode",
                   b.warehouse_name_snapshot AS warehouse,
                   b.qty AS qty,
                   b.completed_qty AS "completedQty", b.product_line_remark_snapshot AS "lineRemark"
            FROM production_task doc JOIN production_task_parent_line link ON link.task_id=doc.id
            JOIN production_task b ON b.id=link.id LEFT JOIN production_plan p ON p.id=b.plan_id
            WHERE doc.bill_no=? ORDER BY "lineNo"
            """),
        trace("material-scrap", "材料报废单", "materialScrap", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, b.bill_date AS "billDate",
                   b.workshop_name_snapshot AS counterparty, i.bill_no AS "sourceBillNo", b.remark,
                   b.operator_name_snapshot AS "createdByName", b.auditor_name_snapshot AS "auditorName",
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS "spec",
                   l.product_unit_snapshot AS "unit",
                   l.source_warehouse_name_snapshot AS "sourceWarehouse", l.source_warehouse_code_snapshot AS "sourceWarehouseCode",
                   l.is_stock_in AS "stockIn", l.target_warehouse_name_snapshot AS "targetWarehouse", l.target_warehouse_code_snapshot AS "targetWarehouseCode",
                   l.issue_qty_snapshot AS "issueQty", l.available_scrap_qty_snapshot AS "availableQty",
                   l.scrap_qty AS qty, l.scrap_reason AS "lineRemark"
            FROM production_material_scrap b JOIN production_material_issue i ON i.id=b.source_issue_id
            LEFT JOIN production_material_scrap_line l ON l.scrap_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """),
        trace("outsourcing-work-order", "委外加工单", "outsourcing", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, b.bill_date AS "billDate",
                   b.supplier_name_snapshot AS counterparty, b.supplier_code_snapshot AS "supplierCode",
                   b.source_bill_no AS "sourceBillNo", b.remark,
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS "spec",
                   l.product_unit_snapshot AS "unit",
                   l.bom_code_snapshot AS "bomCode",
                   l.warehouse_code_snapshot AS warehouse,
                   l.qty AS qty
            FROM outsourcing_work_order b
            LEFT JOIN outsourcing_work_order_line l ON l.work_order_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """),
        trace("outsourcing-material-issue", "委外发料单", "outsourcing", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, b.bill_date AS "billDate",
                   b.supplier_name_snapshot AS counterparty, b.supplier_code_snapshot AS "supplierCode",
                   b.source_work_order_no AS "sourceBillNo", b.remark,
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS "spec",
                   l.product_unit_snapshot AS "unit",
                   l.warehouse_code_snapshot AS warehouse,
                   l.qty AS qty
            FROM outsourcing_material_issue b
            LEFT JOIN outsourcing_material_issue_line l ON l.issue_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """),
        trace("outsourcing-receipt", "委外入库单", "outsourcing", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, b.bill_date AS "billDate",
                   b.supplier_name_snapshot AS counterparty, b.supplier_code_snapshot AS "supplierCode",
                   b.source_work_order_no AS "sourceBillNo", b.remark,
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS "spec",
                   l.product_unit_snapshot AS "unit",
                   l.warehouse_code_snapshot AS warehouse,
                   l.qty AS qty
            FROM outsourcing_receipt b
            LEFT JOIN outsourcing_receipt_line l ON l.receipt_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """),
        trace("outsourcing-return", "委外退回单", "outsourcing", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, b.bill_date AS "billDate",
                   b.supplier_name_snapshot AS counterparty, b.supplier_code_snapshot AS "supplierCode",
                   b.source_receipt_no AS "sourceBillNo",
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS "spec",
                   l.product_unit_snapshot AS "unit",
                   l.warehouse_code_snapshot AS warehouse,
                   l.qty AS qty
            FROM outsourcing_return b
            LEFT JOIN outsourcing_return_line l ON l.return_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """),
        trace("outsourcing-scrap", "委外报废单", "outsourcing", """
            SELECT b.id AS "documentId", b.bill_no AS "billNo", b.status, b.bill_date AS "billDate",
                   b.supplier_name_snapshot AS counterparty, b.supplier_code_snapshot AS "supplierCode",
                   b.source_receipt_no AS "sourceBillNo",
                   l.line_no AS "lineNo",
                   l.product_code_snapshot AS "productCode",
                   l.product_name_snapshot AS "productName",
                   l.product_spec_snapshot AS "spec",
                   l.product_unit_snapshot AS "unit",
                   l.warehouse_code_snapshot AS warehouse,
                   l.qty AS qty
            FROM outsourcing_scrap b
            LEFT JOIN outsourcing_scrap_line l ON l.scrap_id=b.id
            WHERE b.bill_no=? ORDER BY "lineNo"
            """)
    );

    private Entry entry(String type) {
        if (retiredPlan.type().equals(type)) return retiredPlan;
        return entries.stream().filter(e -> e.type().equals(type)).findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "暂不支持该单据输出"));
    }

    private List<String> supportedDocumentTypes() {
        return entries.stream().map(Entry::type).toList();
    }

    private String title(String type) {
        return entry(type).label();
    }

    private String permissionDocumentType(String type) {
        return entry(type).permissionKey();
    }

    private DocumentPayload payload(String documentType, String billNo, DisplayMode mode) {
        var entry = entry(documentType);
        if (!canRead(documentType)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "当前角色无权读取此单据");
        TenantContext.requireTenant();
        return entry.loader().load(billNo, mode, false);
    }

    static String counterparty(DocumentPayload payload) {
        var current=payload.header().get("currentWorkshopName");
        return java.util.Objects.toString(payload.header().get("counterparty"),"")+
            (current==null ? "" : "（车间现名参考："+current+"）");
    }

    private DocumentPayload materialReturnPayload(String billNo) {
        var headers = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT r.id AS "documentId", r.bill_no AS "billNo", {display:r.auditor_name_snapshot} AS "auditorName", {display:r.operator_name_snapshot} AS "createdByName",to_char(r.bill_date,'YYYY-MM-DD') AS "billDate",r.status,
                {display:r.workshop_name_snapshot} || ' / ' || i.bill_no AS counterparty,
                (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentWorkshopName",
                COALESCE((SELECT SUM(amount) FROM production_material_return_line WHERE return_id=r.id),0) AS "totalAmount"
            FROM production_material_return r JOIN production_material_issue i ON i.id=r.source_issue_id JOIN production_task t ON t.id=i.task_id WHERE r.bill_no=?
            """),billNo);
        if(headers.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"生产退料单不存在");
        var lines=jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT l.line_no AS "lineNo",i.bill_no AS "sourceOrderNo",l.product_code_snapshot AS "productCode",
                {display:l.product_name_snapshot} AS "productName",{display:l.product_spec_snapshot} AS spec,
                {display:l.product_unit_snapshot} AS unit,{display:l.warehouse_name_snapshot} AS warehouse,
                   {current:p.name:currentProductName},{current:w.name:currentWarehouseName},
                '' AS "netWeight",'' AS "grossWeight",l.qty::text AS qty,l.unit_price::text AS "unitPrice",
                l.amount::text AS amount,COALESCE(l.line_remark,'') AS "lineRemark"
            FROM production_material_return_line l JOIN production_material_return r ON r.id=l.return_id
            JOIN md_product p ON p.id=l.product_id JOIN md_warehouse w ON w.id=l.warehouse_id
            JOIN production_material_issue i ON i.id=r.source_issue_id WHERE r.bill_no=? ORDER BY l.line_no
            """),billNo);
        return new DocumentPayload(headers.getFirst(),lines);
    }

    private DocumentPayload stockCountLossPayload(String billNo, boolean printing) {
        var payload = inventoryBillPayload("stock_count_loss", "stock_count_loss_line", "盘亏单", billNo, printing);
        var status = String.valueOf(payload.header().get("status"));
        if (!List.of("DRAFT","AUDITED","REVERSED").contains(status)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "当前盘亏单状态不允许输出");
        }
        return payload;
    }

    // Correlate the successful approval with this exact bill identity, never its current editor.
    private static String auditor(String table) {
        return """
            CASE WHEN b.status IN ('AUDITED','APPROVED','CLOSED') THEN
              coalesce(to_jsonb(b)->>'auditor_name_snapshot',
                (SELECT coalesce(log.actor_display_name,log.actor_username) FROM sys_operation_log log
                 WHERE log.target_type='%s' AND log.target_id=b.id AND log.success AND log.action_code='AUDIT'
                 ORDER BY log.operated_at DESC LIMIT 1),'历史未留存') END AS "auditorName",
            """.formatted(table) + com.bld.erp.shared.application.DocumentHeader.maker(table) + ",";
    }

    // A missing snapshot name must not become today's master name on a reprint.
    // Tables without a snapshot column (sales) retain their original FK lookup.
    private static String allowMasterLookup(String row, String field) {
        return """
            NOT jsonb_exists(to_jsonb(%1$s),'%2$s_name_snapshot')
            AND NOT jsonb_exists(to_jsonb(%1$s),'%2$s_snapshot_origin')
            """.formatted(row, field);
    }

    // Printing always requests frozen product data (including for drafts). Sales
    // stores customer and warehouse FKs only. Purchase may also have a frozen
    // identity, which takes precedence over any subsequent master-data rename.
    private DocumentPayload tradePayload(String table, String billNo, DisplayMode mode, boolean printing) {
        TenantContext.requireTenant();
        boolean purchase = table.startsWith("purchase_");
        String partner = purchase ? "supplier" : "customer";
        String fk = switch (table) {
            case "sales_quote" -> "quote_id";
            case "sales_order", "purchase_order" -> "order_id";
            case "purchase_requisition" -> "requisition_id";
            case "purchase_plan" -> "plan_id";
            default -> "bill_id";
        };
        var header = jdbcTemplate.queryForList("""
            SELECT %s b.id AS "documentId", b.bill_no AS "billNo",
                   coalesce(nullif(trim(to_jsonb(b)->>'supplier_name_snapshot'),''),
                            nullif(trim(to_jsonb(b)->>'customer_name_snapshot'),''),
                            nullif(trim(c.name),''),nullif(trim(to_jsonb(b)->>'supplier_code_snapshot'),''),
                            nullif(trim(to_jsonb(b)->>'customer_code_snapshot'),''),c.code,'历史未留存') AS counterparty,
                   b.bill_date AS "billDate", b.status, coalesce(b.total_amount::text,'') AS "totalAmount",
                   b.exchange_rate AS "exchangeRate", b.base_amount AS "baseAmount",
                   coalesce(to_jsonb(b)->>'currency_code',to_jsonb(b)->>'currency','历史未留存') AS currency
            FROM %s b LEFT JOIN md_%s c ON c.id=b.%s_id AND %s WHERE b.bill_no=?
            """.formatted(auditor(table), table, partner, partner, allowMasterLookup("b",partner)), billNo.trim());
        if (header.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "单据不存在");
        var tax = table.equals("purchase_plan") ? "tax_rate_snapshot" : "tax_rate";
        var price = table.equals("purchase_plan") ? "unit_price_snapshot" : "unit_price";
        var lines = jdbcTemplate.queryForList("""
            SELECT %5$s l.line_no AS "lineNo", coalesce(to_jsonb(l)->>'source_in_no',to_jsonb(l)->>'source_out_no',
                   to_jsonb(l)->>'source_delivery_notice_no',to_jsonb(l)->>'source_purchase_plan_no',
                   to_jsonb(l)->>'source_order_no',to_jsonb(l)->>'source_requisition_no',
                   nullif(btrim(to_jsonb(l)->>'source_plan_no'),''),'') AS "sourceOrderNo",
                   l.price_source AS "priceSource",
                   to_jsonb(l)->>'picking_qty' AS "pickingQty", to_jsonb(l)->>'packed_qty' AS "packedQty",
                   to_jsonb(l)->>'released_qty' AS "releasedQty", to_jsonb(l)->>'carton_count' AS "cartonCount",
                   to_jsonb(l)->>'shipping_mark' AS "shippingMark", to_jsonb(l)->>'closed_short_qty' AS "closedShortQty",
                   to_jsonb(l)->>'reship_qty' AS "reshipQty",
                   to_jsonb(l)->>'net_weight_snapshot' AS "netWeight", to_jsonb(l)->>'gross_weight_snapshot' AS "grossWeight",
                   coalesce(nullif(l.product_code_snapshot,''),p.code,'') AS "ownCode",
                   coalesce(nullif(l.product_name_snapshot,''),p.name,'') AS "ownName",
                   coalesce(nullif(trim(l.partner_material_code),''),'未维护') AS "partnerCode",
                   coalesce(nullif(trim(l.partner_material_name),''),'未维护') AS "partnerName",
                   coalesce(l.product_spec_snapshot,p.spec,'') AS spec, coalesce(l.product_unit_snapshot,p.unit,'') AS unit,
                   coalesce(nullif(trim(to_jsonb(l)->>'warehouse_name_snapshot'),''),nullif(trim(w.name),''),
                            nullif(trim(to_jsonb(l)->>'warehouse_code_snapshot'),''),w.code,'历史未留存') AS warehouse, coalesce(trim_scale(l.qty)::text,'') AS qty,
                   l.exchange_rate AS "exchangeRate", CASE WHEN l.tax_included THEN '是' WHEN NOT l.tax_included THEN '否' END AS "taxIncluded",
                   trim_scale(l.original_unit_price) AS "originalUnitPrice",
                   CASE WHEN l.price_source='UNPRICED' THEN NULL ELSE trim_scale(l.%1$s) END AS "unitPrice",
                   CASE WHEN l.price_source='UNPRICED' OR l.tax_included IS NULL THEN NULL WHEN l.tax_included THEN trim_scale(l.original_unit_price)
                        ELSE trim_scale(round(l.%1$s*(1+l.%2$s/100),6)) END AS "taxInclusiveUnitPrice",
                   trim_scale(l.%2$s) AS "taxRate", l.amount, l.tax_amount AS "taxAmount",
                   l.price_tax_total AS "priceTaxTotal", l.base_amount AS "baseAmount", to_jsonb(l)->>'line_remark' AS "lineRemark"
            FROM %3$s_line l JOIN %3$s b ON b.id=l.%4$s LEFT JOIN md_warehouse w ON w.id=l.warehouse_id AND %6$s
            LEFT JOIN md_product p ON NOT ? AND p.id=l.product_id
            WHERE b.bill_no=? ORDER BY l.line_no
            """.formatted(price, tax, table, fk, CustomerPo.projection(table), allowMasterLookup("l","warehouse")), printing, billNo.trim());
        var fields = new ArrayList<>(columns(false, mode, purchase ? "采购" : "销售"));
        if (CustomerPo.line(table) != null) {
            fields.add(1,new Column("customerPoNo","客户订单号"));
        }
        return new DocumentPayload(header.getFirst(), lines, mode, fields);
    }

    private DocumentPayload inventoryBillPayload(String table, String lineTable, String documentLabel, String billNo, boolean printing) {
        var header = jdbcTemplate.queryForList("""
            SELECT %s b.id AS "documentId", b.bill_no AS "billNo",
                   COALESCE(b.department, ?) AS counterparty,
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.status,
                   b.total_amount AS "totalAmount"
            FROM %s b
            WHERE b.bill_no = ?
            """.formatted(auditor(table), table), printing ? null : documentLabel, billNo);
        if (header.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, documentLabel + "不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   '' AS "sourceOrderNo",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   coalesce(nullif(trim(to_jsonb(l)->>'warehouse_name_snapshot'),''),nullif(trim(w.name),''),
                            to_jsonb(l)->>'warehouse_code_snapshot',w.code) AS warehouse,
                   l.qty::text AS qty,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text AS amount,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM %s l
            JOIN %s b ON b.id = l.bill_id
            LEFT JOIN md_product p ON NOT ? AND p.id = l.product_id
            LEFT JOIN md_warehouse w ON w.id = l.warehouse_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """.formatted(lineTable, table), printing, billNo);
        return new DocumentPayload(header.get(0), lines);
    }

    private DocumentPayload stockTransferPayload(String billNo, boolean printing) {
        var header = jdbcTemplate.queryForList("""
            SELECT %s b.id AS "documentId", b.bill_no AS "billNo",
                   COALESCE(b.department, ?) AS counterparty,
                   to_char(b.bill_date, 'YYYY-MM-DD') AS "billDate",
                   b.status,
                   (SELECT COALESCE(SUM(amount), 0) FROM stock_transfer_line WHERE bill_id=b.id) AS "totalAmount"
            FROM stock_transfer b
            WHERE b.bill_no = ?
            """.formatted(auditor("stock_transfer")), printing ? null : "仓储部", billNo);
        if (header.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "调拨单不存在");
        }
        var lines = jdbcTemplate.queryForList("""
            SELECT l.line_no AS "lineNo",
                   '' AS "sourceOrderNo",
                   COALESCE(l.product_code_snapshot, p.code) AS "productCode",
                   COALESCE(l.product_name_snapshot, p.name) AS "productName",
                   COALESCE(l.product_spec_snapshot, p.spec, '') AS spec,
                   COALESCE(l.product_unit_snapshot, p.unit, '') AS unit,
                   trim_scale(COALESCE(l.net_weight_snapshot, p.net_weight))::text AS "netWeight",
                   trim_scale(COALESCE(l.gross_weight_snapshot, p.gross_weight))::text AS "grossWeight",
                   coalesce(nullif(trim(to_jsonb(l)->>'source_warehouse_name_snapshot'),''),nullif(trim(sw.name),''),sw.code) AS "fromWarehouse",
                   coalesce(nullif(trim(to_jsonb(l)->>'target_warehouse_name_snapshot'),''),nullif(trim(tw.name),''),tw.code) AS "toWarehouse",
                   coalesce(nullif(trim(to_jsonb(l)->>'source_warehouse_name_snapshot'),''),nullif(trim(sw.name),''),sw.code) || ' -> ' ||
                   coalesce(nullif(trim(to_jsonb(l)->>'target_warehouse_name_snapshot'),''),nullif(trim(tw.name),''),tw.code) AS warehouse,
                   l.qty::text AS qty,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text AS amount,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM stock_transfer_line l
            JOIN stock_transfer b ON b.id = l.bill_id
            LEFT JOIN md_product p ON NOT ? AND p.id = l.product_id
            LEFT JOIN md_warehouse sw ON sw.id = l.source_warehouse_id
            LEFT JOIN md_warehouse tw ON tw.id = l.target_warehouse_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """, printing, billNo);
        return new DocumentPayload(header.get(0), lines);
    }

    private static ArrayList<Column> traceHeader(String type) {
        var fields = new ArrayList<>(List.of(new Column("billNo","单据编号"), new Column("billDate","业务日期"),
            new Column("status","状态")));
        boolean vendor = type.startsWith("outsourcing-");
        if (vendor) fields.add(new Column("supplierCode","供应商编码"));
        else fields.addAll(List.of(new Column("createdByName","制单"),new Column("auditorName","审核")));
        fields.add(new Column("counterparty",vendor ? "供应商" : type.equals("production-plan") ? "部门" : "生产车间"));
        if (!type.equals("production-plan")) fields.add(new Column("sourceBillNo","来源单号"));
        if (!List.of("production-task","outsourcing-return","outsourcing-scrap").contains(type))
            fields.add(new Column("remark","备注"));
        return fields;
    }

    private static ArrayList<Column> traceColumns(String type) {
        var fields = new ArrayList<>(List.of(new Column("lineNo","行号",true), new Column("productCode","物料编码"),
            new Column("productName","物料名称"),new Column("spec","规格型号"),new Column("unit","单位")));
        if (List.of("production-plan","production-task","outsourcing-work-order").contains(type))
            fields.add(new Column("bomCode","BOM 编码"));
        if (type.equals("material-scrap")) {
            fields.addAll(List.of(new Column("sourceWarehouseCode","来源仓编码"), new Column("sourceWarehouse","来源仓"),
                new Column("targetWarehouseCode","目标仓编码"), new Column("targetWarehouse","目标仓"),
                new Column("issueQty","领料量",true),new Column("availableQty","可报废量",true),
                new Column("qty","报废量",true), new Column("lineRemark","报废原因")));
        } else {
            fields.add(new Column("warehouse",type.startsWith("outsourcing-") ? "仓库编码" : "仓库"));
            fields.add(new Column("qty",type.startsWith("production-") ? "计划量" : "数量",true));
            if (type.equals("production-task")) fields.add(new Column("completedQty","完工量",true));
            if (type.equals("production-plan")) fields.add(new Column("sourceOrderNo","来源订单"));
            if (type.startsWith("production-")) fields.add(new Column("lineRemark","行备注"));
        }
        return fields;
    }

    private DocumentPayload tracePayload(String type,String bill,DisplayMode mode,String sql) {
        require(mode == null || mode == DisplayMode.OWN);
        var rows = jdbcTemplate.queryForList(sql,bill);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"单据不存在");
        var header = new LinkedHashMap<String,Object>();
        header.put("documentId",rows.getFirst().get("documentId"));
        for (var c : traceHeader(type)) header.put(c.key(),rows.get(0).get(c.key()));
        if (!List.of("DRAFT","AUDITED").contains(header.get("status")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"当前单据状态不允许打印");
        var fields = traceColumns(type);
        for (var c : traceHeader(type)) {
            if (java.util.Objects.toString(header.get(c.key()),"").isBlank())
                header.put(c.key(),switch (c.key()) {
                    case "createdByName" -> "历史未留存";
                    case "auditorName" -> "AUDITED".equals(header.get("status")) ? "历史未留存" : "";
                    case "sourceBillNo" -> type.startsWith("outsourcing-") && !type.equals("outsourcing-work-order")
                        ? "历史未留存" : "";
                    default -> field("header",c).missingPolicy();
                });
        }
        var lines = new ArrayList<Map<String,Object>>();
        BigDecimal total = BigDecimal.ZERO;
        for (var row : rows) {
            if (row.get("lineNo") == null) continue;
            var line = new LinkedHashMap<String,Object>();
            for (var c : fields) {
                line.put(c.key(),row.get(c.key()));
                if (java.util.Objects.toString(line.get(c.key()),"").isBlank())
                    line.put(c.key(),c.key().startsWith("targetWarehouse") && Boolean.TRUE.equals(row.get("stockIn"))
                        ? "历史未留存" : field("line",c).missingPolicy());
            }
            total = total.add((BigDecimal)row.get("qty"));
            lines.add(line);
        }
        header.put("totalQty",total);
        return new DocumentPayload(header,lines,null,fields);
    }

    private DocumentPayload productionBillPayload(String table, String lineTable, String billColumn, String documentLabel, String billNo) {
        var header = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT b.id AS "documentId", b.bill_no AS "billNo", {display:b.auditor_name_snapshot} AS "auditorName", {display:b.operator_name_snapshot} AS "createdByName",
                   (SELECT name FROM md_production_department WHERE code=t.department_code) AS "currentWorkshopName",
                   {display:b.workshop_name_snapshot} || ' / ' || (%s) AS counterparty,
                   to_char(b.created_at, 'YYYY-MM-DD') AS "billDate",
                   b.status,
                   COALESCE(SUM(l.amount), 0) AS "totalAmount",
                   original.bill_no AS "redSourceBillNo", to_jsonb(b)->>'mold_no' AS "moldNo"
            FROM %s b
            JOIN production_task t ON t.id = b.task_id
            LEFT JOIN %s original ON original.id = b.red_source_bill_id
            LEFT JOIN %s l ON l.%s = b.id
            WHERE b.bill_no = ?
            GROUP BY b.id, t.id, original.bill_no
            """).formatted(com.bld.erp.production.application.ProductionParents.PUBLIC_LINE,table, table, lineTable, billColumn), billNo);
        if (header.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, documentLabel + "不存在");
        }
        var lines = jdbcTemplate.queryForList(ProductionSnapshotSql.read("""
            SELECT l.line_no AS "lineNo", to_jsonb(l)->>'heat_lot_no' AS "heatLotNo",
                   '' AS "sourceOrderNo",
                   {display:l.product_code_snapshot} AS "productCode",
                   {display:l.product_name_snapshot} AS "productName",
                   {display:l.product_spec_snapshot} AS spec,
                   {display:l.product_unit_snapshot} AS unit,
                   trim_scale(l.net_weight_snapshot)::text AS "netWeight",
                   trim_scale(l.gross_weight_snapshot)::text AS "grossWeight",
                   {display:l.warehouse_name_snapshot} AS warehouse,
                   {current:p.name:currentProductName},{current:w.name:currentWarehouseName},
                   l.qty::text AS qty,
                   l.unit_price::text AS "unitPrice",
                   l.amount::text AS amount,
                   COALESCE(l.line_remark, '') AS "lineRemark"
            FROM %s l
            JOIN %s b ON b.id = l.%s
            JOIN md_product p ON p.id = l.product_id
            JOIN md_warehouse w ON w.id = l.warehouse_id
            WHERE b.bill_no = ?
            ORDER BY l.line_no
            """).formatted(lineTable, table, billColumn), billNo);
        if (table.equals("production_material_issue")) {
            var fields = new ArrayList<>(columns(true,null,"生产"));
            fields.add(new Column("heatLotNo","炉批号"));
            return new DocumentPayload(header.get(0),lines,null,fields);
        }
        return new DocumentPayload(header.get(0), lines);
    }

    static String publicBaseUrl(String configured) {
        if (configured==null || configured.length()>512
            || !configured.matches("(?i)https?://[a-z0-9.-]+(:[0-9]+)?(/[a-z0-9_-]+)*/?")) return "";
        try {
            var uri = java.net.URI.create(configured);
            String host = uri.getHost();
            if (host==null || host.length()>253 || uri.getPort()>65535 || uri.getPort()==0) return "";
            String[] labels = host.toLowerCase(java.util.Locale.ROOT).split("[.]",-1);
            if (labels.length<2 || labels[0].equals("0") || labels[0].equals("127")
                || labels[labels.length-1].equals("localhost")) return "";
            boolean numeric = labels[labels.length-1].matches("[0-9]+");
            if (numeric && labels.length!=4) return "";
            for (String label:labels) {
                if (!label.matches("[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?") || label.matches("0x[a-f0-9]+")) return "";
                if (numeric && (!label.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(label)>255)) return "";
            }
            return uri.toASCIIString();
        } catch (IllegalArgumentException invalid) { return ""; }
    }

    private Map<String, Object> templateResponse(String documentType, PrintTemplate template) {
        var response = new LinkedHashMap<String, Object>();
        response.put("documentType", documentType);
        response.put("publicBaseUrl",publicBaseUrl(System.getenv().getOrDefault("BLD_PUBLIC_BASE_URL", System.getenv("JDY_PUBLIC_BASE_URL"))));
        response.put("documentTitle", title(documentType));
        response.put("templateCode", template.templateCode());
        response.put("templateName", template.templateName());
        response.put("roleCode", template.roleCode() == null ? "" : template.roleCode());
        response.put("companyName", template.companyName());
        response.put("headerNote", template.headerNote());
        response.put("footerNote", template.footerNote());
        response.put("showSignature", template.showSignature());
        response.put("showSeal", template.showSeal());
        response.put("isDefault", template.isDefault());
        response.put("paperSize", template.paperSize());
        response.put("pageOrientation", template.pageOrientation());
        response.put("marginTopMm", template.marginTopMm());
        response.put("marginRightMm", template.marginRightMm());
        response.put("marginBottomMm", template.marginBottomMm());
        response.put("marginLeftMm", template.marginLeftMm());
        response.put("copyCount", template.copyCount());
        response.put("enabled", template.enabled());
        return response;
    }

    private static String escapeCsv(String value) {
        var safe = value == null ? "" : value;
        if (com.bld.erp.shared.application.CsvSafety.startsFormula(safe)) safe = "'" + safe;
        return "\"" + safe.replace("\"", "\"\"") + "\"";
    }

    static String escapeHtml(String value) {
        return (value == null ? "" : value)
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;");
    }

    private PrintTemplate effectiveTemplate(String type) {
        String role = session.currentRoleCode();
        var active = selected(rows(type,role,false),role);
        if (active != null && Integer.valueOf(2).equals(active.get("publishedSchema")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"新版模板请使用浏览器打印或另存为 PDF");
        return withCompany(standardPage(type,active == null ? builtin("STANDARD") : templateFromRow(active)));
    }

    private PrintTemplate standardPage(String type,PrintTemplate t) {
        if (!CommercialPrint.landscape(type) || !List.of("STANDARD",BUILTIN).contains(t.templateCode()) || !"A4".equals(t.paperSize())) return t;
        return new PrintTemplate(t.templateCode(),t.templateName(),t.roleCode(),t.companyName(),t.headerNote(),t.footerNote(),
            t.showSignature(),t.showSeal(),t.isDefault(),"A4","LANDSCAPE",t.marginTopMm(),t.marginRightMm(),t.marginBottomMm(),t.marginLeftMm(),t.copyCount(),t.enabled());
    }

    private PrintTemplate withCompany(PrintTemplate t) {
        if (!t.companyName().isBlank()) return t;
        var account = session.currentAccountSet();
        String name = account == null ? "" : java.util.Objects.toString(account.get("name"), "").trim();
        return new PrintTemplate(t.templateCode(), t.templateName(), t.roleCode(), name, t.headerNote(), t.footerNote(),
            t.showSignature(), t.showSeal(), t.isDefault(), t.paperSize(), t.pageOrientation(), t.marginTopMm(),
            t.marginRightMm(), t.marginBottomMm(), t.marginLeftMm(), t.copyCount(), t.enabled());
    }

    private static final String BUILTIN = "BUILTIN_STANDARD";

    // A tenant membership has a single role_id. Never use the platform administrator role.
    private String viewRole(String requested) {
        var actual = session.currentRoleCode();
        if (requested == null || requested.equals(actual)) return actual;
        manage();
        return role(requested);
    }

    private String role(String code) {
        if (code == null || code.isBlank()) return null;
        require(session.enabledRole(code.trim()));
        return code.trim();
    }

    private void manage() {
        if (!canManage()) throw new ResponseStatusException(HttpStatus.FORBIDDEN,"无权维护打印模板");
    }

    private void lock(String type) {
        manage();
        require(supportedDocumentTypes().contains(type));
        // Role changes may touch two scopes. Acquire one transaction lock before reading either.
        jdbcTemplate.queryForList("SELECT pg_advisory_xact_lock(9271,hashtext(?))",type);
    }

    private static void conflict(boolean ok) {
        if (!ok) throw new ResponseStatusException(HttpStatus.CONFLICT,"模板已变更或状态冲突，请刷新后重试");
    }

    private void audit(String action, String type, String code, String scope) {
        logs.logCurrent(OperationLogCommand.success("SYSTEM",action,"PRINT_TEMPLATE",null,type+"/"+code,Map.of(),
            OperationLogCommand.state(OperationLogCommand.StateField.ROLE_CODE,scope == null ? "*" : scope)));
    }

    private List<Map<String,Object>> rows(String type, String role, boolean all) {
        var result = jdbcTemplate.queryForList("""
            SELECT t.id, t.template_code AS "templateCode", t.template_name AS "templateName",
                   t.role_code AS "roleCode", company_name AS "companyName", header_note AS "headerNote",
                   footer_note AS "footerNote", show_signature AS "showSignature", show_seal AS "showSeal",
                   is_default AS "isDefault", paper_size AS "paperSize", page_orientation AS "pageOrientation",
                   margin_top_mm AS "marginTopMm", margin_right_mm AS "marginRightMm",
                   margin_bottom_mm AS "marginBottomMm", margin_left_mm AS "marginLeftMm",
                   copy_count AS "copyCount", enabled, builtin_pointer, version,
                   published_revision_no AS "publishedRevisionNo", draft_revision_no AS "draftRevisionNo",
                   p.schema_version AS "publishedSchema", d.schema_version AS "draftSchema",
                   p.layout_json::text AS published, d.layout_json::text AS draft
            FROM sys_print_template t
            LEFT JOIN sys_print_template_revision p ON p.template_id=t.id AND p.revision_no=t.published_revision_no AND p.status='PUBLISHED'
            LEFT JOIN sys_print_template_revision d ON ? AND d.template_id=t.id AND d.revision_no=t.draft_revision_no AND d.status='DRAFT'
            WHERE archived_at IS NULL AND document_type=? AND (? OR (enabled AND (role_code IS NULL OR role_code=?)))
            ORDER BY CASE WHEN role_code=? AND is_default THEN 0 WHEN role_code IS NULL AND is_default THEN 1
                          WHEN role_code=? THEN 2 ELSE 3 END, t.updated_at DESC,t.template_code
            """,all,type,all,role,role,role);
        for (var row:result) {
            boolean standard = seededTemplate(type,row.get("templateCode"));
            if (standard && ORIGINAL_FOOTER.equals(row.get("footerNote"))) row.put("footerNote",DEFAULT_FOOTER);
            for (var stage:List.of("published","draft")) {
                if (stage.equals("draft") && !all) continue;
                if (row.get(stage+"RevisionNo")!=null)
                    row.put(stage,checkedLayout(type,row.get(stage),row.get(stage+"Schema"),standard));
            }
        }
        return result;
    }

    private static final String ORIGINAL_FOOTER = "本单据由 JDY 推理补完 ERP 生成，请按公司制度完成签字、盖章与归档。";
    private static final String DEFAULT_FOOTER = "本单据由 BLD ERP 生成，请按公司制度完成签字、盖章与归档。";

    private static boolean seededTemplate(String type, Object code) {
        return "STANDARD".equals(code) && switch (type) {
            case "sales-order", "purchase-order", "sales-out", "purchase-in", "material-issue", "product-in" -> true;
            default -> false;
        };
    }

    private static String partnerPrefix(String category) {
        return switch (category) {
            case "销售" -> "客户";
            case "采购", "委外" -> "供应商";
            default -> "往来";
        };
    }

    private ObjectNode checkedLayout(String type, Object raw, Object version, boolean standard) {
        conflict(raw!=null && version!=null);
        var layout = stored(raw.toString());
        removeLegacyPo(type, layout);
        var schema = layout.path("schemaVersion");
        conflict(schema.isInt() && version.equals(schema.intValue()));
        // Only rewrite known defaults on a freshly parsed layout, never the stored revision.
        var prefix = partnerPrefix(entry(type).category());
        for (var node : layout.path("table").path("columns")) {
            if (!(node instanceof ObjectNode column)) continue;
            String label = column.path("label").asText();
            switch (column.path("key").asText()) {
                case "ownCode", "productCode" -> {
                    if (label.equals("我方编码") || label.equals("我方物料编码")) column.put("label","物料编码");
                }
                case "ownName", "productName" -> {
                    if (label.equals("我方名称") || label.equals("我方物料名称")) column.put("label","物料名称");
                }
                case "partnerCode" -> {
                    if (label.equals("对方编码") || label.equals("对方物料编码")) column.put("label",prefix+"料号");
                }
                case "partnerName" -> {
                    if (label.equals("对方名称") || label.equals("对方物料名称")) column.put("label",prefix+"品名");
                }
            }
        }
        if (standard && layout.get("footer") instanceof ObjectNode footer) {
            String field = schema.intValue() == 2 ? "leftText" : "footerNote";
            if (ORIGINAL_FOOTER.equals(footer.path(field).textValue())) footer.put(field,DEFAULT_FOOTER);
        }
        return layout;
    }

    private Map<String,Object> selected(List<Map<String,Object>> rows, String role) {
        for (var row : rows) {
            if (!Boolean.TRUE.equals(row.get("enabled"))) continue;
            if (row.get("roleCode") != null && !row.get("roleCode").equals(role)) continue;
            if (Boolean.TRUE.equals(row.get("builtin_pointer"))) {
                if (Boolean.TRUE.equals(row.get("isDefault"))) return null;
                continue;
            }
            // Enabled rows without an explicit default retain the old deterministic fallback.
            return row;
        }
        return null;
    }

    private Map<String,Object> find(String type, String code, boolean all) {
        return rows(type,session.currentRoleCode(),all).stream().filter(r -> code.equals(r.get("templateCode"))
            && !Boolean.TRUE.equals(r.get("builtin_pointer"))).findFirst()
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,"打印模板不存在"));
    }

    private PrintTemplate printTemplate(String type) {
        String role = session.currentRoleCode();
        var row = selected(rows(type,role,false),role);
        return row == null ? builtin("STANDARD") : templateFromRow(row);
    }

    private PrintTemplate builtin(String code) {
        return new PrintTemplate(code,"标准套打模板",null,"","",DEFAULT_FOOTER,
            true,true,true,"A4","PORTRAIT","12.00","12.00","12.00","12.00",1,true);
    }

    private Map<String,Object> describe(String type, Map<String,Object> row, boolean manager, boolean current) {
        var result = templateResponse(type,standardPage(type,row == null ? builtin(BUILTIN) : templateFromRow(row)));
        result.put("isBuiltin",row == null);
        if (row == null) result.put("isDefault",current);
        result.put("effective",current);
        if (row != null) {
            result.put("publishedRevisionNo",row.get("publishedRevisionNo"));
            if (manager) {
                result.put("version",row.get("version"));
                result.put("draftRevisionNo",row.get("draftRevisionNo"));
                result.put("hasDraft",row.get("draftRevisionNo") != null);
                var json = row.get("draft") != null ? row.get("draft") : row.get("published");
                result.put("editLayout",json == null ? merge(metadata(type,true,true),result,null) : (ObjectNode)json);
            }
        }
        return result;
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> templates(String type, String requestedRole) {
        if (type != null) require(supportedDocumentTypes().contains(type));
        var result = new ArrayList<Map<String,Object>>();
        boolean manager = canManage();
        var role = viewRole(requestedRole);
        for (var key : supportedDocumentTypes()) {
            if (type != null && !type.equals(key) || !manager && !canRead(key)) continue;
            var list = rows(key,role,manager);
            var active = selected(list,role);
            result.add(describe(key,null,manager,active == null));
            for (var row : list) {
                if (!Boolean.TRUE.equals(row.get("builtin_pointer"))) result.add(describe(key,row,manager,row == active));
            }
        }
        return result;
    }

    @TenantTransactional(readOnly=true)
    public Map<String,Object> config(String type, String requestedRole) {
        require(supportedDocumentTypes().contains(type));
        if (!canManage() && !canRead(type)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var role = viewRole(requestedRole);
        return describe(type,selected(rows(type,role,false),role),false,true);
    }

    private ObjectNode layout(String type, Map<String,Object> row, boolean draft) {
        if (draft) {
            manage();
            conflict(row != null && row.get("draft") != null);
            return (ObjectNode)row.get("draft");
        }
        if (row != null) {
            conflict(Boolean.TRUE.equals(row.get("enabled")));
            if (row.get("publishedRevisionNo") != null) {
                conflict(row.get("published") != null);
                return (ObjectNode)row.get("published");
            }
        }
        return merge(metadata(type,true,true),describe(type,row,false,false),null);
    }

    private void clearDefaults(String type, String role, String exceptCode) {
        jdbcTemplate.update("""
            UPDATE sys_print_template SET is_default=false,version=version+1,updated_by=?,updated_at=now()
            WHERE archived_at IS NULL AND document_type=? AND role_code IS NOT DISTINCT FROM ? AND is_default AND template_code<>?
            """,session.currentUsername(),type,role,exceptCode);
    }

    private int revision(Object id, ObjectNode layout, boolean published) {
        return jdbcTemplate.queryForObject("""
            INSERT INTO sys_print_template_revision(template_id,revision_no,schema_version,status,layout_json,
                created_by,published_by,published_at)
            SELECT ?,coalesce(max(revision_no),0)+1,?,?,?::jsonb,?,?,CASE WHEN ? THEN now() END
            FROM sys_print_template_revision WHERE template_id=? RETURNING revision_no
            """,Integer.class,id,layout.get("schemaVersion").intValue(),published ? "PUBLISHED" : "DRAFT",layout.toString(),session.currentUsername(),
            published ? session.currentUsername() : null,published,id);
    }

    private static void version(ObjectNode body, Map<String,Object> row) {
        conflict(body.path("expectedVersion").isInt());
        conflict(row.get("version").equals(body.get("expectedVersion").intValue()));
    }

    private static String singleLine(String name) {
        require(!name.contains("\n") && !name.contains("\r"));
        return name;
    }

    private static String optional(ObjectNode body, String key, String fallback, int max) {
        if (key.equals("roleCode") && body.path(key).isNull()) return null;
        return body.has(key) ? text(body,key,max) : fallback;
    }

    @TenantTransactional
    public Map<String,Object> cloneTemplate(String type, String raw) {
        lock(type);
        var body = parse(raw);
        keys(body,"templateCode","templateName","roleCode","sourceTemplateCode");
        var code = text(body,"templateCode",64);
        require(code.matches("[A-Za-z0-9_-]{2,64}") && !BUILTIN.equalsIgnoreCase(code));
        var source = optional(body,"sourceTemplateCode",BUILTIN,80);
        var row = BUILTIN.equalsIgnoreCase(source) ? null : find(type,source,true);
        var scope = role(optional(body,"roleCode",row == null ? null : (String)row.get("roleCode"),80));
        var name = optional(body,"templateName","标准模板副本",120);
        require(!singleLine(name).isBlank());
        var copy = validate(metadata(type,true,true),layout(type,row,row != null && row.get("draft") != null));
        int n = jdbcTemplate.update("""
            INSERT INTO sys_print_template(document_type,template_code,template_name,role_code,company_name,
                enabled,is_default,updated_by) VALUES (?,?,?,?,'',false,false,?)
            ON CONFLICT (document_type,template_code) DO NOTHING
            """,type,code,name,scope,session.currentUsername());
        conflict(n == 1);
        var created = find(type,code,true);
        int no = revision(created.get("id"),copy,false);
        jdbcTemplate.update("UPDATE sys_print_template SET draft_revision_no=? WHERE id=?",no,created.get("id"));
        created.put("draftRevisionNo",no);
        created.put("draft",copy);
        audit("PRINT_CLONE",type,code,scope);
        return describe(type,created,true,false);
    }

    @TenantTransactional
    public Map<String,Object> saveDraft(String type,String code,String raw) {
        lock(type);
        require(!BUILTIN.equalsIgnoreCase(code));
        var body = parse(raw);
        keys(body,"expectedVersion","layout","templateName","roleCode");
        var row = find(type,code,true);
        version(body,row);
        var next = validate(metadata(type,true,true),body.path("layout"));
        var name = optional(body,"templateName",(String)row.get("templateName"),120);
        var scope = role(optional(body,"roleCode",(String)row.get("roleCode"),80));
        require(!singleLine(name).isBlank());
        if (Boolean.TRUE.equals(row.get("enabled"))) {
            require(name.equals(row.get("templateName")) && java.util.Objects.equals(scope,row.get("roleCode")));
        }
        var id = row.get("id");
        var no = row.get("draftRevisionNo");
        if (no == null) no = revision(id,next,false);
        else conflict(jdbcTemplate.update("""
            UPDATE sys_print_template_revision SET schema_version=?,layout_json=?::jsonb
            WHERE template_id=? AND revision_no=? AND status='DRAFT'
            """,next.get("schemaVersion").intValue(),next.toString(),id,no) == 1);
        jdbcTemplate.update("""
            UPDATE sys_print_template SET version=version+1,draft_revision_no=?,updated_by=?,template_name=?,role_code=? WHERE id=?
            """,no,session.currentUsername(),name,scope,id);
        audit("PRINT_DRAFT",type,code,scope);
        var currentRole = session.currentRoleCode();
        var active = selected(rows(type,currentRole,false),currentRole);
        return describe(type,find(type,code,true),true,active != null && id.equals(active.get("id")));
    }

    @TenantTransactional
    public Map<String,Object> publish(String type,String code,String raw) {
        lock(type);
        require(!BUILTIN.equalsIgnoreCase(code));
        var body = parse(raw);
        keys(body,"expectedVersion","changeSummary","setAsDefault");
        var row = find(type,code,true);
        version(body,row);
        require(!body.has("setAsDefault") || body.get("setAsDefault").isBoolean());
        var summary = optional(body,"changeSummary","",240).replace("\n"," ").strip();
        var next = validate(metadata(type,true,true),layout(type,row,true));
        var page = next.get("page");
        var margins = page.get("marginMm");
        var header = next.get("header");
        boolean v2 = next.get("schemaVersion").asInt()==2;
        var signatures = next.get(v2 ? "signature" : "signatures");
        if (v2) {
            var values = next.arrayNode();
            for (var side:List.of("topMm","rightMm","bottomMm","leftMm")) values.add(page.path("margins").get(side));
            margins = values;
        }
        var role = role((String)row.get("roleCode"));
        var user = session.currentUsername();
        boolean makeDefault = body.path("setAsDefault").asBoolean() || Boolean.TRUE.equals(row.get("isDefault"));
        if (makeDefault && !Boolean.TRUE.equals(row.get("isDefault"))) clearDefaults(type,role,code);
        conflict(jdbcTemplate.update("""
            UPDATE sys_print_template_revision SET status='PUBLISHED',published_at=now(),published_by=?,change_summary=?
            WHERE template_id=? AND revision_no=? AND status='DRAFT'
            """,user,summary,row.get("id"),row.get("draftRevisionNo")) == 1);
        jdbcTemplate.update("""
            UPDATE sys_print_template SET enabled=true,is_default=?,published_revision_no=draft_revision_no,
                draft_revision_no=null,version=version+1,updated_by=?,updated_at=now(),company_name=?,header_note=?,
                footer_note=?,show_signature=?,show_seal=?,paper_size=?,page_orientation=?,copy_count=?,
                margin_top_mm=?,margin_right_mm=?,margin_bottom_mm=?,margin_left_mm=? WHERE id=?
            """,makeDefault,user,header.get("companyName").asText(),header.get("headerNote").asText(),
            next.at(v2 ? "/footer/leftText" : "/footer/footerNote").asText(),signatures.get("visible").asBoolean(),signatures.get("showSeal").asBoolean(),
            page.get("size").asText(),page.get("orientation").asText(),page.get("copies").asInt(),
            margins.get(0).decimalValue(),margins.get(1).decimalValue(),margins.get(2).decimalValue(),
            margins.get(3).decimalValue(),row.get("id"));
        audit("PRINT_PUBLISH",type,code,role);
        return describe(type,find(type,code,true),true,makeDefault);
    }

    @TenantTransactional
    public Map<String,Object> setDefault(String type,String raw) {
        lock(type);
        var body = parse(raw);
        keys(body,"templateCode","roleCode","expectedVersion");
        var role = role(optional(body,"roleCode",null,80));
        var code = text(body,"templateCode",80);
        var row = BUILTIN.equalsIgnoreCase(code) ? null : find(type,code,true);
        if (row != null) {
            version(body,row);
            require(java.util.Objects.equals(role,row.get("roleCode")));
            conflict(Boolean.TRUE.equals(row.get("enabled")));
        } else {
            var current = jdbcTemplate.queryForList("""
                SELECT id,version FROM sys_print_template WHERE archived_at IS NULL AND document_type=? AND role_code IS NOT DISTINCT FROM ?
                AND enabled AND is_default AND NOT builtin_pointer FOR UPDATE
                """,type,role);
            if (current.isEmpty()) conflict(!body.has("expectedVersion"));
            else {
                var target = current.get(0);
                version(body,target);
                conflict(jdbcTemplate.update("""
                    UPDATE sys_print_template SET is_default=false,version=version+1,updated_by=?,updated_at=now()
                    WHERE id=? AND version=? AND is_default
                    """,session.currentUsername(),target.get("id"),target.get("version")) == 1);
            }
        }
        if (row != null) clearDefaults(type,role,code);
        if (row == null) {
            // A marker distinguishes explicit restore from a legacy scope with no default.
            int n = jdbcTemplate.update("""
                UPDATE sys_print_template SET is_default=true,updated_by=?,updated_at=now()
                WHERE archived_at IS NULL AND builtin_pointer AND document_type=? AND role_code IS NOT DISTINCT FROM ?
                """,session.currentUsername(),type,role);
            if (n == 0) jdbcTemplate.update("""
                INSERT INTO sys_print_template(document_type,template_code,template_name,role_code,company_name,builtin_pointer,updated_by)
                VALUES (?,'@'||gen_random_uuid(),'系统内置',?,'',true,?)
                """,type,role,session.currentUsername());
        } else {
            conflict(jdbcTemplate.update("""
                UPDATE sys_print_template SET is_default=true,version=version+1,updated_at=now(),updated_by=? WHERE id=? AND version=?
                """,session.currentUsername(),row.get("id"),row.get("version")) == 1);
        }
        audit("PRINT_DEFAULT",type,code,role);
        return describe(type,row == null ? null : find(type,code,true),true,true);
    }

    @TenantTransactional
    public Map<String,Object> rename(String type,String code,String raw) {
        lock(type);
        require(!BUILTIN.equalsIgnoreCase(code));
        var body = parse(raw);
        keys(body,"expectedVersion","templateName");
        var row = find(type,code,true);
        version(body,row);
        var name = singleLine(text(body,"templateName",120)).strip();
        require(!singleLine(name).isBlank());
        conflict(jdbcTemplate.update("""
            UPDATE sys_print_template SET template_name=?, version=version+1, updated_by=?, updated_at=now()
            WHERE id=? AND version=? AND archived_at IS NULL AND NOT builtin_pointer
            """,name,session.currentUsername(),row.get("id"),row.get("version"))==1);
        audit("PRINT_RENAME",type,code,(String)row.get("roleCode"));
        var active = selected(rows(type,session.currentRoleCode(),false),session.currentRoleCode());
        return describe(type,find(type,code,true),true,active!=null && active.get("id").equals(row.get("id")));
    }

    @TenantTransactional
    public Map<String,Object> archive(String type,String code,String raw) {
        lock(type);
        require(!BUILTIN.equalsIgnoreCase(code));
        var body = parse(raw);
        keys(body,"expectedVersion");
        var row = find(type,code,true);
        version(body,row);
        if (Boolean.TRUE.equals(row.get("isDefault")))
            throw new ResponseStatusException(HttpStatus.CONFLICT,"请先切换默认模板后再删除");
        conflict(jdbcTemplate.update("""
            UPDATE sys_print_template SET archived_at=now(),enabled=false,is_default=false,
                version=version+1,updated_by=?,updated_at=now()
            WHERE id=? AND version=? AND archived_at IS NULL AND NOT is_default AND NOT builtin_pointer
            """,session.currentUsername(),row.get("id"),row.get("version"))==1);
        audit("PRINT_ARCHIVE",type,code,(String)row.get("roleCode"));
        return Map.of("documentType",type,"templateCode",code,"archived",true);
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> revisions(String type,String code,Integer no) {
        manage();
        require(supportedDocumentTypes().contains(type) && !BUILTIN.equalsIgnoreCase(code));
        var templates = jdbcTemplate.queryForList("""
            SELECT id FROM sys_print_template WHERE document_type=? AND template_code=? AND NOT builtin_pointer
            """,type,code);
        if (templates.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"模板不存在");
        var row = templates.get(0);
        var history = jdbcTemplate.queryForList("""
            SELECT revision_no AS "revisionNo",schema_version AS "schemaVersion",status,change_summary AS "changeSummary",
                   created_by AS "createdBy",published_by AS "publishedBy",created_at AS "createdAt",published_at AS "publishedAt",
                   layout_json->>'schemaVersion' AS "jsonVersion",
                   CASE WHEN revision_no=? THEN layout_json::text END AS layout
            FROM sys_print_template_revision WHERE template_id=? AND (?::integer IS NULL OR revision_no=?)
            ORDER BY revision_no DESC
            """,no,row.get("id"),no,no);
        if (no != null) {
            if (history.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"修订不存在");
        }
        for (var item:history) {
            conflict(item.get("schemaVersion").toString().equals(item.remove("jsonVersion")));
            if (no!=null) item.put("layout",checkedLayout(type,item.get("layout"),item.get("schemaVersion"),seededTemplate(type,code)));
        }
        return history;
    }

    private PrintTemplate templateFromRow(Map<String, Object> row) {
        // Older standard templates carry a fixed period banner seeded by V12.
        var header = String.valueOf(row.get("headerNote"));
        if ("STANDARD".equals(row.get("templateCode")) && header.equals("会计期间 2026-06 / 业务期间 2026-06")) {
            header = "";
        }
        return new PrintTemplate(
            String.valueOf(row.get("templateCode")),
            String.valueOf(row.get("templateName")),
            row.get("roleCode") == null ? null : String.valueOf(row.get("roleCode")),
            String.valueOf(row.get("companyName")),
            header,
            String.valueOf(row.get("footerNote")),
            Boolean.TRUE.equals(row.get("showSignature")),
            Boolean.TRUE.equals(row.get("showSeal")),
            Boolean.TRUE.equals(row.get("isDefault")),
            row.get("paperSize") == null ? "A4" : String.valueOf(row.get("paperSize")),
            row.get("pageOrientation") == null ? "PORTRAIT" : String.valueOf(row.get("pageOrientation")),
            decimalString(row.get("marginTopMm"), "12.00"),
            decimalString(row.get("marginRightMm"), "12.00"),
            decimalString(row.get("marginBottomMm"), "12.00"),
            decimalString(row.get("marginLeftMm"), "12.00"),
            row.get("copyCount") instanceof Number number ? Math.max(1, number.intValue()) : 1,
            Boolean.TRUE.equals(row.get("enabled"))
        );
    }

    private byte[] renderPdf(String type, DocumentPayload payload, PrintTemplate template) {
        var title=title(type);
        boolean task=type.equals("production-task"), transfer=type.equals("stock-transfer");
        boolean priced=CommercialPrint.priced(payload);
        var fields=CommercialPrint.previewFields(type,payload);
        var page = pageSpec(template);
        var baseLines = new ArrayList<String>();
        baseLines.add(template.companyName());
        baseLines.add(template.headerNote());
        baseLines.add("打印时间：" + AccountTimeZone.formatDateTime(java.time.Instant.now()));
        baseLines.add(title);
        baseLines.add("单据编号：" + payload.header().get("billNo"));
        if (transfer) {
            if (CommercialPrint.sameWarehouse(payload))
                baseLines.add("调出仓："+fields.get("fromWarehouse")+"    调入仓："+fields.get("toWarehouse"));
            baseLines.add("承运车辆："+fields.get("vehicle"));
        } else {
            String label=task?"生产车间":type.startsWith("purchase-")?"供应商":type.startsWith("sales-")?"客户":"往来单位";
            baseLines.add(label+"："+counterparty(payload));
        }
        var redSourceBillNo = String.valueOf(payload.header().getOrDefault("redSourceBillNo", ""));
        if (!redSourceBillNo.isBlank() && !"null".equals(redSourceBillNo)) {
            baseLines.add("来源原单：" + redSourceBillNo);
        }
        if (CommercialPrint.landscape(type)) {
            if (priced) baseLines.add("币种："+fields.get("currency")+"    汇率："+payload.summary("exchangeRate")
                +"    含税录入："+fields.get("taxBasis")+"    税率："+fields.get("taxRates"));
            baseLines.add("仓库："+fields.get("warehouse"));
        } else if (payload.mode()!=null) {
            baseLines.add("币种："+fields.get("currency")+"    汇率："+payload.summary("exchangeRate")
                +"    本位币含税合计："+payload.summary("baseAmount"));
        }
        for (var c : payload.extras()) baseLines.add(c.title()+"："+c.value(fields));
        baseLines.add("业务日期："+fields.get("billDate")+"    状态："+CommercialPrint.status(fields.get("status")));
        var columns=CommercialPrint.paperColumns(type,payload);
        for (var line : payload.lines()) {
            for (int i=0; i<columns.size(); i+=3) {
                var group = columns.subList(i, Math.min(i+3,columns.size()));
                baseLines.add(String.join("    ", group.stream().map(c -> c.title()+"："+CommercialPrint.value(c,line)).toList()));
            }
        }
        baseLines.add(CommercialPrint.totals(type,payload));
        if (template.showSignature()) {
            baseLines.add((task?"生管制单：":"制单：")+java.util.Objects.toString(fields.get("createdByName"),"________")
                +"    审核："+java.util.Objects.toString(fields.get("auditorName"),"________"));
            baseLines.add(task?"车间领班：________    质检：________":transfer?
                "发货仓管：______    承运司机：______    收货签收：______":"财务：________    仓管：________");
        }
        if (template.showSeal() && !task && !transfer) baseLines.add("公司章：________________");
        baseLines.add(template.footerNote());

        var objects = new ArrayList<String>();
        objects.add("<< /Type /Catalog /Pages 2 0 R >>");
        objects.add("PAGES_PLACEHOLDER");
        var printable = baseLines.stream()
            .flatMap(line -> java.util.Arrays.stream(java.util.Objects.toString(line, "").split("\\r?\\n", -1)))
            .map(PdfFont::clean).toList();
        var labels = new ArrayList<>(printable);
        labels.add("第0123456789联 / 共");
        objects.addAll(PdfFont.objects(labels));

        var wrapped = new ArrayList<String>();
        int width = Math.max(1, (page.widthPt()-page.marginLeftPt()-page.marginRightPt())/12);
        for (var text : printable) {
            int offset = 0;
            while (text.length() - offset > width) {
                wrapped.add(text.substring(offset, offset + width));
                offset += width;
            }
            wrapped.add(text.substring(offset));
        }
        int capacity = Math.max(1,(page.heightPt()-page.marginTopPt()-page.marginBottomPt()-30)/20);
        var pageObjectNumbers = new ArrayList<Integer>();
        for (var copy = 1; copy <= template.copyCount(); copy += 1) {
            for (int start=0; start<wrapped.size(); start+=capacity) {
                var slice = wrapped.subList(start,Math.min(start+capacity,wrapped.size()));
                var content = renderPdfPageContent(title, page, slice, copy, template.copyCount());
                var contentBytes = content.getBytes(StandardCharsets.US_ASCII);
                var pageObjectNumber = objects.size() + 1;
                var contentObjectNumber = pageObjectNumber + 1;
                pageObjectNumbers.add(pageObjectNumber);
                objects.add("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + page.widthPt() + " " + page.heightPt() + "] /Resources << /Font << /F1 3 0 R >> >> /Contents " + contentObjectNumber + " 0 R >>");
                objects.add("<< /Length " + contentBytes.length + " >>\nstream\n" + content + "endstream");
            }
        }

        var kids = new StringBuilder("[");
        for (var pageObjectNumber : pageObjectNumbers) {
            kids.append(pageObjectNumber).append(" 0 R ");
        }
        kids.append("]");
        objects.set(1, "<< /Type /Pages /Kids " + kids + " /Count " + pageObjectNumbers.size() + " >>");

        var output = new ByteArrayOutputStream();
        writeLatin1(output, "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
        var offsets = new ArrayList<Integer>();
        for (var index = 0; index < objects.size(); index += 1) {
            offsets.add(output.size());
            writeLatin1(output, (index + 1) + " 0 obj\n" + objects.get(index) + "\nendobj\n");
        }
        var xrefOffset = output.size();
        writeAscii(output, "xref\n0 " + (objects.size() + 1) + "\n");
        writeAscii(output, "0000000000 65535 f \n");
        for (var offset : offsets) {
            writeAscii(output, String.format("%010d 00000 n \n", offset));
        }
        writeAscii(output, "trailer\n<< /Size " + (objects.size() + 1) + " /Root 1 0 R >>\nstartxref\n" + xrefOffset + "\n%%EOF\n");
        return output.toByteArray();
    }

    private String renderPdfPageContent(String title, PageSpec page, List<String> baseLines, int copyIndex, int copyCount) {
        var lines = new ArrayList<String>();
        lines.add("第" + copyIndex + "联 / 共" + copyCount + "联");
        lines.addAll(baseLines);
        var content = new StringBuilder();
        var y = page.heightPt() - page.marginTopPt();
        for (var index = 0; index < lines.size(); index += 1) {
            if (y < page.marginBottomPt() + 20) {
                break;
            }
            var isTitle = title.equals(lines.get(index));
            var fontSize = isTitle ? 16 : index <= 2 ? 12 : 10;
            var x = isTitle ? Math.max(page.marginLeftPt(), (page.widthPt() / 2) - 40) : page.marginLeftPt();
            content.append("BT /F1 ").append(fontSize).append(" Tf 1 0 0 1 ").append(x).append(' ').append(y).append(" Tm <")
                .append(utf16Hex(lines.get(index)))
                .append("> Tj ET\n");
            y -= isTitle ? 30 : 20;
        }
        return content.toString();
    }

    private PageSpec pageSpec(PrintTemplate template) {
        var baseWidth = "A5".equalsIgnoreCase(template.paperSize()) ? 420 : 595;
        var baseHeight = "A5".equalsIgnoreCase(template.paperSize()) ? 595 : 842;
        var landscape = "LANDSCAPE".equalsIgnoreCase(template.pageOrientation());
        var width = landscape ? baseHeight : baseWidth;
        var height = landscape ? baseWidth : baseHeight;
        return new PageSpec(
            width,
            height,
            mmToPt(template.marginTopMm()),
            mmToPt(template.marginRightMm()),
            mmToPt(template.marginBottomMm()),
            mmToPt(template.marginLeftMm()),
            template.paperSize() + (landscape ? " landscape" : ""),
            template.marginTopMm() + "mm " + template.marginRightMm() + "mm " + template.marginBottomMm() + "mm " + template.marginLeftMm() + "mm"
        );
    }

    private int mmToPt(String value) {
        return new BigDecimal(value).multiply(BigDecimal.valueOf(72)).divide(new BigDecimal("25.4"), 0, java.math.RoundingMode.HALF_UP).intValue();
    }

    private String normalizePaperSize(String value) {
        if ("A5".equalsIgnoreCase(value)) {
            return "A5";
        }
        return "A4";
    }

    private String normalizeOrientation(String value) {
        if ("LANDSCAPE".equalsIgnoreCase(value)) {
            return "LANDSCAPE";
        }
        return "PORTRAIT";
    }

    private String orientationLabel(String value) {
        return "LANDSCAPE".equalsIgnoreCase(value) ? "横向" : "纵向";
    }

    private BigDecimal clampDecimal(BigDecimal value, int min, int max, BigDecimal fallback) {
        var actual = value == null ? fallback : value;
        if (actual.compareTo(BigDecimal.valueOf(min)) < 0) {
            return BigDecimal.valueOf(min);
        }
        if (actual.compareTo(BigDecimal.valueOf(max)) > 0) {
            return BigDecimal.valueOf(max);
        }
        return actual;
    }

    private int clampInt(Integer value, int min, int max, int fallback) {
        var actual = value == null ? fallback : value;
        return Math.max(min, Math.min(max, actual));
    }

    private String decimalString(Object value, String fallback) {
        if (value instanceof BigDecimal decimal) {
            return decimal.stripTrailingZeros().toPlainString();
        }
        if (value instanceof Number number) {
            return BigDecimal.valueOf(number.doubleValue()).stripTrailingZeros().toPlainString();
        }
        return fallback;
    }

    private String utf16Hex(String value) {
        var bytes = (value == null ? "" : value).getBytes(StandardCharsets.UTF_16BE);
        var hex = new StringBuilder(bytes.length * 2);
        for (var b : bytes) {
            hex.append(String.format("%02X", b & 0xff));
        }
        return hex.toString();
    }

    private void writeAscii(ByteArrayOutputStream output, String value) {
        output.writeBytes(value.getBytes(StandardCharsets.US_ASCII));
    }

    private void writeLatin1(ByteArrayOutputStream output, String value) {
        output.writeBytes(value.getBytes(StandardCharsets.ISO_8859_1));
    }

    private static boolean unpriced(Map<String,Object> row,String key) {
        return "UNPRICED".equals(row.get("priceSource")) && switch (key) {
                case "originalUnitPrice", "unitPrice", "taxInclusiveUnitPrice", "amount", "taxAmount",
                     "priceTaxTotal", "baseAmount", "taxIncluded", "taxRate" -> true;
                default -> false;
            };
    }

    record Column(String key, String title, boolean numeric) {
        Column(String key, String title) { this(key,title,false); }

        String value(Map<String,Object> line) {
            if (unpriced(line,key)) return "";
            var value = line.get(key);
            if (value == null && numeric) return "历史未留存";
            return value instanceof BigDecimal number ? number.toPlainString() : java.util.Objects.toString(value,"");
        }

        String csv(Map<String,Object> line) {
            var text = value(line);
            return numeric && com.bld.erp.shared.application.CsvSafety.isDecimal(text) ? text : escapeCsv(text);
        }
    }

    private static boolean internalNumber(String key) {
        return java.util.Set.of("sourceOrderNo","redSourceBillNo","sourceBillNo").contains(key);
    }

    record DocumentPayload(Map<String,Object> header, List<Map<String,Object>> lines, DisplayMode mode, List<Column> custom) {
        DocumentPayload {
            if (mode == DisplayMode.PARTNER) {
                header = externalFields(header);
                lines = lines.stream().map(DocumentPayload::externalFields).toList();
            }
        }

        private static Map<String,Object> externalFields(Map<String,Object> row) {
            var copy = new LinkedHashMap<>(row);
            copy.keySet().removeIf(PrintRegistry::internalNumber);
            copy.keySet().removeAll(List.of("ownCode", "ownName", "productCode", "productName"));
            return copy;
        }

        DocumentPayload(Map<String,Object> header,List<Map<String,Object>> lines,DisplayMode mode) { this(header,lines,mode,null); }

        List<Column> extras() {
            return List.of(new Column("moldNo","模具号"),new Column("supplierCode","供应商编码"),
                new Column("sourceBillNo","来源单号"),new Column("remark","备注")).stream()
                .filter(c -> header.get(c.key()) != null).toList();
        }

        DocumentPayload(Map<String,Object> header,List<Map<String,Object>> lines) { this(header,lines,null); }

        String summary(String key) {
            return header.get(key) instanceof BigDecimal value ? value.toPlainString() : "历史未留存";
        }

        List<Column> columns() {
            if (custom != null) return custom;
            return PrintRegistry.columns(header.containsKey("currentWorkshopName"), mode, "");
        }
    }

    private static List<Column> columns(boolean production, DisplayMode mode, String category) {
        var result = new ArrayList<>(List.of(new Column("lineNo","行号",true)));
        if (mode != DisplayMode.PARTNER) result.add(new Column("sourceOrderNo","源单号"));
        if (mode == null) result.addAll(List.of(new Column("productCode","物料编码"),new Column("productName","物料名称")));
        else {
            if (mode != DisplayMode.PARTNER)
                result.addAll(List.of(new Column("ownCode","物料编码"),new Column("ownName","物料名称")));
            if (mode != DisplayMode.OWN)
                result.addAll(List.of(new Column("partnerCode",partnerPrefix(category)+"料号"),
                    new Column("partnerName",partnerPrefix(category)+"品名")));
        }
        result.addAll(List.of(new Column("spec","规格型号"),new Column("warehouse","仓库")));
        if (production) result.addAll(List.of(
            new Column("currentProductName","物料现名参考"),new Column("currentWarehouseName","仓库现名参考")));
        if (mode != null) result.addAll(List.of(new Column("unit","单位"),new Column("exchangeRate","汇率",true),
            new Column("taxIncluded","含税录入"),new Column("originalUnitPrice","原始单价",true)));
        result.addAll(List.of(new Column("qty","数量",true),new Column("unitPrice","单价",true),new Column("amount","金额",true)));
        if (mode != null) result.addAll(List.of(new Column("taxInclusiveUnitPrice","含税单价",true),
            new Column("taxRate","税率",true),new Column("taxAmount","税额",true),
            new Column("priceTaxTotal","含税金额",true),new Column("baseAmount","本位币含税金额",true)));
        result.add(new Column("lineRemark","行备注"));
        return List.copyOf(result);
    }

    record PrintTemplate(
        String templateCode,
        String templateName,
        String roleCode,
        String companyName,
        String headerNote,
        String footerNote,
        boolean showSignature,
        boolean showSeal,
        boolean isDefault,
        String paperSize,
        String pageOrientation,
        String marginTopMm,
        String marginRightMm,
        String marginBottomMm,
        String marginLeftMm,
        int copyCount,
        boolean enabled
    ) {
    }

    record PageSpec(
        int widthPt,
        int heightPt,
        int marginTopPt,
        int marginRightPt,
        int marginBottomPt,
        int marginLeftPt,
        String cssSize,
        String cssMargin
    ) {
    }

    public record PrintTemplateRequest(
        String templateCode,
        String templateName,
        String roleCode,
        String companyName,
        String headerNote,
        String footerNote,
        Boolean showSignature,
        Boolean showSeal,
        Boolean isDefault,
        String paperSize,
        String pageOrientation,
        BigDecimal marginTopMm,
        BigDecimal marginRightMm,
        BigDecimal marginBottomMm,
        BigDecimal marginLeftMm,
        Integer copyCount
    ) {
    }
}
