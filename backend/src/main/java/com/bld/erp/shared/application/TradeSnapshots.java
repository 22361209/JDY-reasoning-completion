package com.bld.erp.shared.application;

import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.shared.application.DocumentFxCalculator.Amount;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** The line snapshot is part of the bill transaction. No price lookup occurs on reads. */
@Service
public class TradeSnapshots {
    public enum Kind {
        SALES_QUOTE("quote_id"), SALES_ORDER("order_id"), DELIVERY_NOTICE("bill_id"),
        SALES_OUT("bill_id"), SALES_RETURN("bill_id"), PURCHASE_REQUISITION("requisition_id"),
        PURCHASE_PLAN("plan_id"), PURCHASE_ORDER("order_id"), PURCHASE_IN("bill_id"), PURCHASE_RETURN("bill_id");

        final String table;
        final String fk;
        Kind(String fk) {
            this.fk = fk;
            table = name().toLowerCase(Locale.ROOT);
        }
        String currency() {
            return switch (this) {
                case SALES_QUOTE, PURCHASE_REQUISITION, PURCHASE_PLAN, PURCHASE_RETURN -> "currency_code";
                default -> "currency";
            };
        }
        boolean purchase() { return table.startsWith("purchase"); }
        String owner() { return purchase() ? "supplier_id" : "customer_id"; }
        String price() { return this == PURCHASE_PLAN ? "unit_price_snapshot" : "unit_price"; }
        String tax() { return this == PURCHASE_PLAN ? "tax_rate_snapshot" : "tax_rate"; }
        String code() {
            return switch (this) {
                case SALES_QUOTE, SALES_ORDER, DELIVERY_NOTICE, SALES_OUT -> "customer_material_code";
                case PURCHASE_ORDER, PURCHASE_REQUISITION -> "supplier_material_code";
                default -> null;
            };
        }
        boolean returns() { return this == SALES_RETURN || this == PURCHASE_RETURN; }
    }

    // Jackson normally maps both an omitted property and explicit JSON null to null.
    private static final UUID DETACH = new UUID(0, 0);
    public static final class MappingId extends com.fasterxml.jackson.databind.JsonDeserializer<UUID> {
        @Override public UUID getAbsentValue(com.fasterxml.jackson.databind.DeserializationContext context) { return null; }
        @Override public UUID getNullValue(com.fasterxml.jackson.databind.DeserializationContext context) { return DETACH; }
        @Override public UUID deserialize(com.fasterxml.jackson.core.JsonParser parser,
                com.fasterxml.jackson.databind.DeserializationContext context) throws java.io.IOException {
            UUID id = context.readValue(parser, UUID.class);
            if (id == null || DETACH.equals(id)) return context.reportInputMismatch(UUID.class, "对照编号无效");
            return id;
        }
    }

    public interface Line {
        default UUID supplierId() { return null; }
        default String supplierCode() { return null; }
        default String warehouseCode() { return null; }
        default String productId() { return null; }
        default String productCode() { return null; }
        default String sourceOrderNo() { return null; }
        default String sourceDeliveryNoticeNo() { return null; }
        default String sourceOutNo() { return null; }
        default String sourcePurchasePlanNo() { return null; }
        default Integer sourcePurchasePlanLineNo() { return null; }
        default Integer sourceLineNo() { return null; }
        default String id() { return null; }
        String currencyCode();
        BigDecimal exchangeRate();
        String fxStatus();
        default BigDecimal enteredPrice() { return originalUnitPrice()==null ? unitPrice() : originalUnitPrice(); }
        BigDecimal unitPrice();
        BigDecimal taxRate();
        Boolean taxIncluded();
        BigDecimal originalUnitPrice();
        UUID partnerMappingId();
        Long mappingVersion();
        Long priceVersion();
        String priceSource();
        String partnerMaterialCode();
        String partnerMaterialName();
    }

    public interface Draft {
        default String supplierCode() { return null; }
        default String customerCode() { return null; }
        default String sourceOrderNo() { return null; }
        String billNo();
        String currency();
        BigDecimal exchangeRate();
        String fxStatus();
        List<? extends Line> lines();
    }

    private final TenantJdbc db;
    private final TaxAmountCalculator tax;
    private final CurrentPermissionService permissions;

    public TradeSnapshots(TenantJdbc db, TaxAmountCalculator tax, CurrentPermissionService permissions) {
        this.db = db;
        this.tax = tax;
        this.permissions = permissions;
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }

    public void lock() { PurchaseWriteCoordinator.enter(db); }

    public void known(Kind kind, String billNo) {
        billNo = billNo.trim();
        lock();
        var sources=new TreeMap<Kind,Set<String>>();
        // Read references under the advisory lock, then acquire source locks before the target.
        for (var line:db.queryForList("SELECT l.* FROM "+kind.table+"_line l JOIN "+kind.table+
                " b ON b.id=l."+kind.fk+" WHERE b.bill_no=?",billNo)) {
            var ref=reference(kind,line);
            if (ref!=null) sources.computeIfAbsent(ref.kind,k -> new TreeSet<>()).add(ref.no);
        }
        if (kind==Kind.PURCHASE_IN || kind==Kind.SALES_OUT) {
            var originals=db.queryForList("SELECT s.bill_no FROM "+kind.table+" r JOIN "+kind.table+
                " s ON s.id=r.red_source_bill_id WHERE r.bill_no=?",String.class,billNo);
            if (!originals.isEmpty()) sources.computeIfAbsent(kind,k -> new TreeSet<>()).addAll(originals);
        }
        lockSources(sources);
        lockKnown(kind,billNo);
    }

    private void lockKnown(Kind kind, String billNo) {
        billNo = billNo.trim();
        var rows = db.queryForList("SELECT fx_status FROM " + kind.table + " WHERE bill_no=?" + (PurchaseAudit.graphLocked() ? "" : " FOR UPDATE"),
            String.class, billNo);
        if (rows.contains("LEGACY_UNKNOWN")) throw conflict("请先补齐单据币种和汇率");
        for (var line:rows(kind,billNo)) {
            if (!"KNOWN".equals(line.get("fx_status"))
                    || !Objects.equals(line.get("currency_code"),line.get("header_currency"))
                    || !equal(decimal(line,"exchange_rate"),decimal(line,"header_rate")))
                throw conflict("单据明细币种或汇率缺失或不一致");
        }
    }

    public void checkRed(Kind kind, String no, Object sourceId) {
        var invalid = db.queryForList("""
            SELECT 1 FROM %1$s r JOIN %1$s b ON b.id=?::uuid
            JOIN %1$s_line l ON l.bill_id=r.id
            LEFT JOIN %1$s_line s ON s.bill_id=b.id AND s.line_no=l.line_no
            WHERE r.bill_no=? AND (s.id IS NULL OR b.base_amount IS NULL OR b.base_net_amount IS NULL
                OR b.base_tax_amount IS NULL OR s.base_amount IS NULL OR s.base_net_amount IS NULL OR s.base_tax_amount IS NULL OR
                (r.currency,r.exchange_rate,r.base_amount,r.base_net_amount,r.base_tax_amount,
                 l.currency_code,l.exchange_rate,l.base_amount,l.base_net_amount,l.base_tax_amount)
                IS DISTINCT FROM
                (b.currency,b.exchange_rate,-b.base_amount,-b.base_net_amount,-b.base_tax_amount,
                 s.currency_code,s.exchange_rate,-s.base_amount,-s.base_net_amount,-s.base_tax_amount))
            """.formatted(kind.table),sourceId,no);
        if (!invalid.isEmpty()) throw conflict("红字单币种、汇率或本位金额与原单不符");
    }

    public void checkRefund(Kind kind, String no) {
        for (var row:rows(kind,no)) {
            var ref=reference(kind,row);
            if (ref==null) throw conflict("退货来源缺失");
            var source=rows(ref.kind,ref.no).stream().filter(s -> Objects.equals(s.get("line_no"),ref.line))
                .findFirst().orElseThrow(() -> conflict("退货来源行不存在"));
            if (!"KNOWN".equals(source.get("header_status")) || !"KNOWN".equals(source.get("fx_status"))
                    || !equal(decimal(source,"exchange_rate"),decimal(row,"exchange_rate"))
                    || !Objects.equals(source.get("currency_code"),row.get("currency_code")))
                throw conflict("退货来源汇率缺失或已变化");
            var expected=refund(kind,row,source,ref,frozen(source,true));
            if (!equal(expected.money.net(),decimal(row,"amount")) || !equal(expected.money.tax(),decimal(row,"tax_amount"))
                    || !equal(expected.money.gross(),decimal(row,"price_tax_total"))
                    || !equal(expected.base.net(),decimal(row,"base_net_amount"))
                    || !equal(expected.base.tax(),decimal(row,"base_tax_amount"))
                    || !equal(expected.base.gross(),decimal(row,"base_amount")))
                throw conflict("累计退货已变化，请重新保存草稿后审核");
        }
    }

    public List<Map<String,Object>> before(Kind kind, Draft draft) {
        lock();
        if (draft == null) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少单据");
        if (draft.fxStatus() != null && !"KNOWN".equals(draft.fxStatus()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不能指定历史汇率状态");
        if (draft.currency() != null) DocumentFxCalculator.currency(draft.currency());
        if (draft.lines()==null || draft.lines().isEmpty() || draft.lines().stream().anyMatch(Objects::isNull))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少明细");
        lockInputs(kind,draft);
        if (draft.billNo() == null || draft.billNo().isBlank()) return List.of();
        var previous = rows(kind, draft.billNo().trim());
        if (!previous.isEmpty() && !"DRAFT".equals(previous.getFirst().get("bill_status")))
            throw conflict("只有草稿可以覆盖保存");
        if (!previous.isEmpty() && !"KNOWN".equals(previous.getFirst().get("fx_status")) && draft.currency() == null)
            throw conflict("历史草稿请先补齐币种和汇率");
        return previous;
    }

    private void requirePriceAccess(Kind kind) {
        String prefix=kind.purchase() ? "master.supplierMaterialPrice." : "master.customerMaterialPrice.";
        if (!permissions.hasPermission(prefix+"read")) permissions.requirePermission(prefix+"manage");
    }

    private void lockInputs(Kind kind,Draft draft) {
        var warehouses=new TreeSet<String>();
        var owners=new TreeSet<String>();
        var products=new TreeSet<String>();
        var ids=new TreeSet<String>();
        var candidates=new LinkedHashMap<Integer,Line>();
        int position=0;
        var sources=new TreeMap<Kind,Set<String>>();
        add(owners,kind.purchase()?draft.supplierCode():draft.customerCode());
        for (var line:draft.lines()) {
            if (line.fxStatus()!=null && !"KNOWN".equals(line.fxStatus()))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"不能指定历史汇率状态");
            if (line.priceSource()!=null && !Set.of("MANUAL","MAPPING","HISTORY","SOURCE","UNPRICED").contains(line.priceSource()))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"价格来源无效");
            add(owners,line.supplierCode());
            if (line.supplierId()!=null)
                owners.addAll(db.queryForList("SELECT code FROM md_supplier WHERE id=?",String.class,line.supplierId()));
            if (kind.purchase()) add(warehouses,line.warehouseCode());
            add(products,line.productCode());
            add(ids,line.productId());
            if (line.id()!=null && kind==Kind.PURCHASE_REQUISITION)
                ids.addAll(db.queryForList("SELECT product_id::text FROM purchase_requisition_line WHERE id::text=?",
                    String.class,line.id().trim()));

            String no=line.sourceOrderNo();
            if (no==null || no.isBlank()) no=draft.sourceOrderNo();
            Kind from=switch (kind) {
                case SALES_ORDER -> Kind.SALES_QUOTE;
                case DELIVERY_NOTICE -> Kind.SALES_ORDER;
                case SALES_OUT -> Kind.DELIVERY_NOTICE;
                case SALES_RETURN -> Kind.SALES_OUT;
                case PURCHASE_ORDER -> Kind.PURCHASE_REQUISITION;
                case PURCHASE_IN -> Kind.PURCHASE_ORDER;
                case PURCHASE_RETURN -> Kind.PURCHASE_IN;
                default -> null;
            };
            if (kind==Kind.SALES_RETURN) no=line.sourceOutNo();
            if (kind==Kind.SALES_OUT && line.sourceDeliveryNoticeNo()!=null && !line.sourceDeliveryNoticeNo().isBlank())
                no=line.sourceDeliveryNoticeNo();
            if (from!=null && no!=null && !no.isBlank())
                sources.computeIfAbsent(from,k -> new TreeSet<>()).add(no.trim());
            position++;
            if (line.partnerMappingId()==null || DETACH.equals(line.partnerMappingId())) continue;
            if (from!=null && no!=null && !no.isBlank()) {
                // Only an unpriced purchase source can be priced by its destination.
                if (kind!=Kind.PURCHASE_ORDER) continue;
                var sourceLine=line.sourceLineNo();
                if (db.queryForList("SELECT 1 FROM "+from.table+"_line l JOIN "+from.table+
                        " b ON b.id=l."+from.fk+" WHERE b.bill_no=? AND l.line_no=? AND coalesce(l.price_source='UNPRICED',l.unit_price IS NULL)",
                        no.trim(),sourceLine).isEmpty()) continue;
            }
            candidates.put(position,line);
        }
        String master=kind.purchase()?"md_supplier":"md_customer";
        if (!PurchaseAudit.graphLocked()) {
            for (var owner:owners) db.queryForList("SELECT id FROM "+master+" WHERE code=? FOR SHARE",owner);
            for (var id:ids) db.queryForList("SELECT id FROM md_product WHERE id::text=? FOR SHARE",id);
            for (var code:products) db.queryForList("SELECT id FROM md_product WHERE code=? FOR SHARE",code);
            for (var code:warehouses) db.queryForList("SELECT id FROM md_warehouse WHERE code=? FOR SHARE",code);
        }
        if (!candidates.isEmpty()) {
            String target = draft.currency();
            if (target == null && !sources.isEmpty()) {
                var first = sources.firstEntry();
                var source = first.getKey();
                target = db.queryForList("SELECT "+source.currency()+" FROM "+source.table+" WHERE bill_no=?",
                    String.class, first.getValue().iterator().next()).stream().filter(Objects::nonNull).findFirst().orElse(null);
            }
            var currency = DocumentFxCalculator.currency(target).name();
            // Frozen lines need no current price access. A changed currency or version must be checked anew.
            if (draft.billNo()!=null && !draft.billNo().isBlank()) {
                var owner = kind==Kind.PURCHASE_REQUISITION ? "l.supplier_id" : "b."+kind.owner();
                var frozen = db.queryForList("""
                    SELECT l.line_no,l.id,l.partner_mapping_id,l.price_version,l.price_source,
                        l.product_id,p.code AS product_code,a.id AS owner_id,a.code AS owner_code
                    FROM %s_line l JOIN %s b ON l.%s=b.id JOIN md_product p ON p.id=l.product_id
                    JOIN %s a ON a.id=%s
                    WHERE b.bill_no=? AND l.currency_code=? AND l.partner_mapping_id IS NOT NULL
                    """.formatted(kind.table,kind.table,kind.fk,master,owner),draft.billNo().trim(),currency);
                for (var row:frozen) {
                    Integer number = ((Number)row.get("line_no")).intValue();
                    if (kind==Kind.PURCHASE_REQUISITION) number = candidates.entrySet().stream()
                        .filter(e -> row.get("id").toString().equals(Objects.toString(e.getValue().id(),"").trim()))
                        .map(Map.Entry::getKey).findFirst().orElse(null);
                    var input = candidates.get(number);
                    if (input==null || !input.partnerMappingId().equals(row.get("partner_mapping_id")) || refresh(input,row))
                        continue;
                    if (kind==Kind.PURCHASE_REQUISITION) {
                        if (input.supplierId()!=null ? input.supplierId().equals(row.get("owner_id"))
                                : Objects.equals(input.supplierCode(),row.get("owner_code"))) candidates.remove(number);
                    } else if (Objects.equals(kind.purchase()?draft.supplierCode():draft.customerCode(),row.get("owner_code"))
                            && (input.productId()==null || input.productId().isBlank() || row.get("product_id").toString().equals(input.productId()))
                            && (input.productCode()==null || input.productCode().isBlank() || row.get("product_code").equals(input.productCode())))
                        candidates.remove(number);
                }
            }
            var mappings = new TreeSet<UUID>();
            for (var line:candidates.values()) mappings.add(line.partnerMappingId());
            if (!mappings.isEmpty()) requirePriceAccess(kind);
            if (!PurchaseAudit.graphLocked()) {
                for (var id:mappings) db.queryForList("SELECT id FROM md_product_partner_code WHERE id=? FOR UPDATE",id);
                for (var id:mappings) db.queryForList("""
                    SELECT id FROM md_product_partner_price WHERE mapping_id=? AND currency_code=? FOR UPDATE
                    """,id,currency);
            }
        }
        lockSources(sources);
    }

    private void lockSources(Map<Kind,Set<String>> sources) {
        for (var entry:sources.entrySet()) {
            for (var no:entry.getValue()) lockKnown(entry.getKey(),no);
        }
    }

    private static void add(Set<String> values,String value) {
        if (value!=null && !value.isBlank()) values.add(value.trim());
    }

    private List<Map<String,Object>> rows(Kind kind, String no) {
        return db.queryForList("""
            SELECT l.*, %s AS owner, l.%s AS price, l.%s AS rate,
                   %s AS old_code, b.fx_status AS header_status, b.%s AS header_currency,
                   b.exchange_rate AS header_rate, b.status AS bill_status
            FROM %s b JOIN %s_line l ON l.%s=b.id WHERE b.bill_no=? ORDER BY l.line_no
            %s
            """.formatted(kind == Kind.PURCHASE_REQUISITION ? "l.supplier_id" : "b."+kind.owner(),
                kind.price(),kind.tax(),kind.code()==null ? "NULL" : "l."+kind.code(),kind.currency(),
                kind.table,kind.table,kind.fk,PurchaseAudit.graphLocked() ? "" : "FOR UPDATE OF b,l"),no);
    }

    private record Reference(Kind kind, String no, Number line) {}

    private Reference reference(Kind kind, Map<String,Object> row) {
        var source = switch (kind) {
            case SALES_ORDER -> Kind.SALES_QUOTE;
            case DELIVERY_NOTICE -> Kind.SALES_ORDER;
            case SALES_OUT -> row.get("source_delivery_notice_no")==null ? Kind.SALES_ORDER : Kind.DELIVERY_NOTICE;
            case SALES_RETURN -> Kind.SALES_OUT;
            case PURCHASE_PLAN -> Kind.PURCHASE_REQUISITION;
            case PURCHASE_ORDER -> row.get("source_purchase_plan_no") != null ? Kind.PURCHASE_PLAN : Kind.PURCHASE_REQUISITION;
            case PURCHASE_IN -> Kind.PURCHASE_ORDER;
            case PURCHASE_RETURN -> Kind.PURCHASE_IN;
            default -> null;
        };
        if (source == null) return null;
        String prefix = switch (source) {
            case PURCHASE_PLAN -> "purchase_plan";
            case PURCHASE_REQUISITION -> "requisition";
            case DELIVERY_NOTICE -> "delivery_notice";
            case PURCHASE_IN -> "in";
            case SALES_OUT -> "out";
            default -> "order";
        };
        String no = (String)row.get("source_"+prefix+"_no");
        if (no == null || no.isBlank()) return null;
        String line = switch (prefix) {
            case "purchase_plan", "requisition" -> prefix+"_line_no";
            case "delivery_notice" -> "delivery_line_no";
            default -> "line_no";
        };
        return new Reference(source,no,(Number)row.get("source_"+line));
    }

    private static BigDecimal decimal(Map<String,Object> row, String key) {
        return (BigDecimal)row.get(key);
    }

    private static boolean equal(BigDecimal a, BigDecimal b) {
        return a == null ? b == null : b != null && a.compareTo(b) == 0;
    }

    private record Price(UUID mapping, String code, String name, BigDecimal entered,
                         BigDecimal rate, Boolean included, String source, Long version) {}

    private Price frozen(Map<String,Object> row, boolean source) {
        var price = decimal(row,"original_unit_price");
        if (price == null && !"UNPRICED".equals(row.get("price_source"))) price = decimal(row,"price");
        return new Price((UUID)row.get("partner_mapping_id"),
            (String)(row.get("partner_material_code") == null ? row.get("old_code") : row.get("partner_material_code")),
            (String)row.get("partner_material_name"),price,decimal(row,"rate"),Boolean.TRUE.equals(row.get("tax_included")),
            source ? "SOURCE" : Objects.toString(row.get("price_source"),"MANUAL"),(Long)row.get("price_version"));
    }

    private static boolean refresh(Line input, Map<String,Object> old) {
        return "MAPPING".equals(input.priceSource()) && (!"MAPPING".equals(old.get("price_source"))
            || !Objects.equals(input.priceVersion(),old.get("price_version")));
    }

    private Price resolve(Kind kind, Map<String,Object> row, Line input, Map<String,Object> old, String currency) {
        if (input == null) return new Price(null,null,null,null,null,false,"UNPRICED",null);
        var entered = input.enteredPrice();
        boolean included = Boolean.TRUE.equals(input.taxIncluded());
        if (kind==Kind.PURCHASE_REQUISITION && entered==null && "UNPRICED".equals(input.priceSource())
                && old!=null && (input.partnerMappingId()==null || DETACH.equals(input.partnerMappingId())
                    || input.partnerMappingId().equals(old.get("partner_mapping_id")))) {
            boolean keep=!DETACH.equals(input.partnerMappingId()) && currency.equals(old.get("currency_code"));
            return new Price(keep?(UUID)old.get("partner_mapping_id"):null,
                keep?(String)old.get("partner_material_code"):null,keep?(String)old.get("partner_material_name"):null,
                null,null,included,"UNPRICED",null);
        }
        if (DETACH.equals(input.partnerMappingId()) && old!=null && old.get("partner_mapping_id")!=null) {
            var prior = frozen(old,false);
            if (input.taxIncluded()==null) included=prior.included;
            if (equal(input.originalUnitPrice(),prior.entered) && input.unitPrice()!=null
                    && !equal(input.unitPrice(),decimal(old,"price"))) entered=input.unitPrice();
            return new Price(null,null,null,entered,input.taxRate()==null ? prior.rate : input.taxRate(),included,"MANUAL",null);
        }
        if (old != null && !refresh(input,old) && Objects.equals(old.get("currency_code"),currency)
                && (input.partnerMappingId()==null || Objects.equals(input.partnerMappingId(),old.get("partner_mapping_id")))) {
            var prior = frozen(old,false);
            if (input.taxIncluded()==null) included=prior.included;
            if ((input.unitPrice()==null || equal(input.unitPrice(),decimal(old,"price")) || equal(input.unitPrice(),prior.entered))
                    && (input.originalUnitPrice()==null || equal(input.originalUnitPrice(),prior.entered))
                    && (input.taxRate()==null || equal(input.taxRate(),prior.rate))
                    && (input.taxIncluded()==null || included==prior.included)
                    && (input.partnerMaterialCode()==null || Objects.equals(input.partnerMaterialCode(),prior.code))
                    && (input.partnerMaterialName()==null || Objects.equals(input.partnerMaterialName(),prior.name))
                    && (row.get("old_code")==null || row.get("old_code").toString().isBlank()
                        || Objects.equals(row.get("old_code"),prior.code))) return prior;
            if (equal(input.originalUnitPrice(),prior.entered) && input.unitPrice()!=null) entered=input.unitPrice();
            var rate=input.taxRate()==null ? prior.rate : input.taxRate();
            if (prior.mapping==null && (input.partnerMaterialCode()!=null && !input.partnerMaterialCode().equals(prior.code)
                    || input.partnerMaterialName()!=null && !input.partnerMaterialName().equals(prior.name)))
                return new Price(null,input.partnerMaterialCode()==null?prior.code:input.partnerMaterialCode(),
                    input.partnerMaterialName(),entered,rate,included,"MANUAL",null);
            return new Price(prior.mapping,prior.code,prior.name,entered,rate,included,"MANUAL",null);
        }
        String code = input.partnerMaterialCode()==null ? (String)row.get("old_code") : input.partnerMaterialCode();
        String name = input.partnerMaterialName();
        if (input.partnerMappingId()!=null && !DETACH.equals(input.partnerMappingId())) {
            requirePriceAccess(kind);
            var mappings = db.queryForList("""
                SELECT partner_product_code,partner_product_name FROM md_product_partner_code
                WHERE id=? AND partner_type=? AND partner_id=? AND product_id=? AND version=? AND enabled
                """ + (PurchaseAudit.graphLocked() ? "" : " FOR UPDATE"),input.partnerMappingId(),kind.purchase()?"SUPPLIER":"CUSTOMER",row.get("owner"),
                row.get("product_id"),input.mappingVersion());
            if (mappings.isEmpty()) throw conflict("对照无效或版本已变化");
            code=(String)mappings.getFirst().get("partner_product_code");
            name=(String)mappings.getFirst().get("partner_product_name");
            if (input.priceVersion()!=null || "MAPPING".equals(input.priceSource())) {
                var prices=db.queryForList("""
                    SELECT unit_price,tax_rate,tax_included FROM md_product_partner_price
                    WHERE mapping_id=? AND currency_code=? AND version=?
                    """ + (PurchaseAudit.graphLocked() ? "" : " FOR UPDATE"),input.partnerMappingId(),currency,input.priceVersion());
                if (prices.isEmpty()) throw conflict("价格无效或版本已变化");
                var p=prices.getFirst();

                if (equal(entered,decimal(p,"unit_price")) && (input.taxRate()==null || equal(input.taxRate(),decimal(p,"tax_rate")))
                        && (input.taxIncluded()==null || included==Boolean.TRUE.equals(p.get("tax_included"))))
                    return new Price(input.partnerMappingId(),code,name,entered,decimal(p,"tax_rate"),
                        Boolean.TRUE.equals(p.get("tax_included")),"MAPPING",input.priceVersion());
                if ("MAPPING".equals(input.priceSource())) throw conflict("对照单价或税率与价格版本不一致");
            }
        } else if ("MAPPING".equals(input.priceSource()) || input.priceVersion()!=null) throw conflict("缺少价格对照");
        return new Price(DETACH.equals(input.partnerMappingId()) ? null : input.partnerMappingId(),code,name,entered,input.taxRate(),included,
            entered==null?"UNPRICED":"HISTORY".equals(input.priceSource())?"HISTORY":"MANUAL",null);
    }

    private static final Amount ZERO = new Amount(BigDecimal.ZERO,BigDecimal.ZERO);
    private record Pending(Map<String,Object> row, Map<String,Object> facts, Price price,
                           BigDecimal netPrice, BigDecimal rate, Amount money, Amount base) {}

    private Pending refund(Kind kind, Map<String,Object> row, Map<String,Object> source, Reference ref, Price price) {
        String key = kind==Kind.SALES_RETURN ? "source_out_no" : "source_in_no";
        var prior=db.queryForMap("""
            SELECT coalesce(sum(l.qty),0) qty,coalesce(sum(l.amount),0) net,coalesce(sum(l.price_tax_total),0) gross,
                   coalesce(sum(l.base_net_amount),0) base_net,coalesce(sum(l.base_amount),0) base_gross,
                   count(*) FILTER (WHERE l.fx_status <> 'KNOWN') missing
              FROM %s_line l JOIN %s b ON b.id=l.bill_id
             WHERE l.%s=? AND l.source_line_no=? AND l.bill_id<>? AND b.status='AUDITED'
            """.formatted(kind.table,kind.table,key),ref.no,ref.line,row.get("bill_id"));
        if (((Number)prior.get("missing")).intValue()>0) throw conflict("已退明细缺少历史汇率");
        var qty=decimal(row,"qty");
        var full=decimal(source,"qty");
        var returned=decimal(prior,"qty");
        var money=new Amount(decimal(source,"amount"),decimal(source,"price_tax_total"))
            .refund(full,returned,qty,new Amount(decimal(prior,"net"),decimal(prior,"gross")));
        var base=new Amount(decimal(source,"base_net_amount"),decimal(source,"base_amount"))
            .refund(full,returned,qty,new Amount(decimal(prior,"base_net"),decimal(prior,"base_gross")));
        return new Pending(row,source,price,decimal(source,"price"),price.rate,money,base);
    }

    public Map<String,Object> save(Kind kind, String no, Draft draft, List<Map<String,Object>> previous,
                                   Map<String,Object> response) {
        if (kind == Kind.PURCHASE_PLAN) throw conflict("采购计划已退役");
        var lines=rows(kind,no);
        var code=draft==null || draft.currency()==null ? null : draft.currency().trim();
        var fx=draft==null ? null : draft.exchangeRate();
        var refs=new HashMap<Reference,Map<String,Object>>();
        var sources=new HashMap<String,List<Map<String,Object>>>();
        for (var row:lines) {
            var ref=reference(kind,row);
            if (ref==null) continue;
            var source=sources.computeIfAbsent(ref.kind.table+":"+ref.no, key -> rows(ref.kind,ref.no)).stream()
                .filter(s -> Objects.equals(s.get("line_no"),ref.line)).findFirst()
                .orElseThrow(() -> conflict("来源分录不存在"));
            if (!"AUDITED".equals(source.get("bill_status")) || !"KNOWN".equals(source.get("header_status"))
                    || !"KNOWN".equals(source.get("fx_status")) || !Objects.equals(source.get("owner"),row.get("owner"))
                    || !Objects.equals(source.get("product_id"),row.get("product_id"))
                    || !Objects.equals(source.get("currency_code"),source.get("header_currency"))
                    || !equal(decimal(source,"exchange_rate"),decimal(source,"header_rate")))
                throw conflict("来源状态、汇率、往来方或物料不匹配");
            if (code==null) code=(String)source.get("currency_code");
            if (fx==null) fx=decimal(source,"exchange_rate");
            if (!code.equals(source.get("currency_code")) || !equal(fx,decimal(source,"exchange_rate")))
                throw conflict("不能合并不同币种或汇率的来源");
            if (refs.put(ref,source)!=null && kind.returns()) throw conflict("退货来源行重复");
        }
        var currency=DocumentFxCalculator.currency(code);
        fx=DocumentFxCalculator.rate(currency,fx);
        var pending=new ArrayList<Pending>();
        for (var row:lines) {
            var ref=reference(kind,row);
            var source=refs.get(ref);
            var old=previous.stream().filter(s -> Objects.equals(s.get("line_no"),row.get("line_no"))
                && Objects.equals(s.get("owner"),row.get("owner")) && Objects.equals(s.get("product_id"),row.get("product_id")))
                .findFirst().orElse(null);
            Line input=draft==null ? null : kind==Kind.PURCHASE_REQUISITION
                ? draft.lines().stream().filter(l -> row.get("id").toString().equals(Objects.toString(l.id(),"").trim())).findFirst().orElseThrow()
                : draft.lines().get(pending.size());
            if (input!=null && ((input.currencyCode()!=null && !currency.name().equals(input.currencyCode().trim()))
                    || (input.exchangeRate()!=null && !equal(input.exchangeRate(),fx))))
                throw conflict("明细币种和汇率必须与单头一致");
            var price=source==null ? resolve(kind,row,input,old,currency.name()) : frozen(source,true);
            // V5 requisitions may have neither a unit price nor a price source.
            boolean priceOnOrder=kind==Kind.PURCHASE_ORDER && source!=null
                && ("UNPRICED".equals(source.get("price_source"))
                    || source.get("price_source")==null && source.get("unit_price")==null);
            if (source!=null && input!=null && input.partnerMappingId()!=null && !priceOnOrder
                    && !DETACH.equals(input.partnerMappingId()) && !input.partnerMappingId().equals(source.get("partner_mapping_id")))
                throw conflict("对照必须继承来源行");
            var facts=source!=null ? source : old!=null ? old : row;
            if (priceOnOrder) {
                if (input.enteredPrice()==null || input.enteredPrice().signum()<0)
                    throw conflict("请先补齐采购单价");
                price=resolve(kind,row,input,null,currency.name());
            }
            if (kind.returns()) {
                if (source==null) throw conflict("退货必须指定来源");
                pending.add(refund(kind,row,source,ref,price));
            } else if (price.entered==null || source!=null && "UNPRICED".equals(source.get("price_source"))
                       && kind==Kind.PURCHASE_PLAN) {
                if (kind!=Kind.PURCHASE_REQUISITION && kind!=Kind.PURCHASE_PLAN)
                    throw conflict("请补齐来源价格");
                pending.add(new Pending(row,facts,price,null,null,ZERO,null));
            } else {
                var amounts=tax.calculate(decimal(row,"qty"),price.entered,price.rate,price.included);
                pending.add(new Pending(row,facts,price,amounts.unitPrice(),amounts.taxRate(),
                    new Amount(amounts.amount(),amounts.priceTaxTotal()),null));
            }
        }
        var allocation=kind.returns()?null:DocumentFxCalculator.allocate(pending.stream().map(Pending::money).toList(),fx);
        var total=ZERO;
        var baseTotal=ZERO;
        for (int i=0;i<pending.size();i++) {
            var item=pending.get(i);
            var base=kind.returns()?item.base:allocation.lines().get(i);
            write(kind,item,currency.name(),fx,base);
            total=total.add(item.money);
            baseTotal=baseTotal.add(base);
        }
        db.update("UPDATE "+kind.table+" SET "+kind.currency()+"=?,exchange_rate=?,fx_status='KNOWN',"+
            "total_amount=?,base_amount=?,base_net_amount=?,base_tax_amount=? WHERE bill_no=?",
            currency.name(),fx,total.gross(),baseTotal.gross(),baseTotal.net(),baseTotal.tax(),no);
        if (kind.purchase()) capturePurchase(kind, no, lines, refs);
        return header(kind,no,response);
    }

    private void write(Kind kind, Pending item, String currency, BigDecimal fx, Amount base) {
        var p=item.price;
        var f=item.facts;
        boolean empty=item.netPrice==null;
        var sql="""
            UPDATE %s_line SET currency_code=?, exchange_rate=?,fx_status='KNOWN',partner_mapping_id=?,
              partner_material_code=?, partner_material_name=?,tax_included=?,original_unit_price=?,
              price_source=?, price_version=?,%s=?,%s=?,amount=?,tax_amount=?,price_tax_total=?,
              base_amount=?,base_net_amount=?,base_tax_amount=?,product_code_snapshot=?,product_name_snapshot=?,
              product_spec_snapshot=?,product_unit_snapshot=?,net_weight_snapshot=?,gross_weight_snapshot=?
            """.formatted(kind.table,kind.price(),kind.tax());
        var args=new ArrayList<Object>(Arrays.asList(currency,fx,p.mapping,p.code,p.name,p.included,p.entered,
            empty?"UNPRICED":p.source,p.version,empty && kind==Kind.PURCHASE_PLAN?BigDecimal.ZERO:item.netPrice,
            empty && kind==Kind.PURCHASE_PLAN?BigDecimal.valueOf(13):item.rate,empty?null:item.money.net(),
            empty?null:item.money.tax(),empty?null:item.money.gross(),empty?null:base.gross(),empty?null:base.net(),
            empty?null:base.tax(),f.get("product_code_snapshot"),f.get("product_name_snapshot"),f.get("product_spec_snapshot"),
            f.get("product_unit_snapshot"),f.get("net_weight_snapshot"),f.get("gross_weight_snapshot")));
        if (kind.code()!=null) {
            sql+=", "+kind.code()+"=?";
            args.add(kind==Kind.PURCHASE_ORDER ? Objects.toString(p.code,"") : p.code);
        }
        args.add(item.row.get("id"));
        db.update(sql+" WHERE id=?",args.toArray());
    }

    private void capturePurchase(Kind kind, String no, List<Map<String,Object>> lines,
                                 Map<Reference,Map<String,Object>> sources) {
        if (kind == Kind.PURCHASE_REQUISITION) {
            for (String table : List.of("purchase_requisition", "purchase_requisition_line")) {
                String condition = table.equals(kind.table) ? "bill_no=?" :
                    "requisition_id=(SELECT id FROM purchase_requisition WHERE bill_no=?)";
                db.update("UPDATE "+table+" SET supplier_snapshot_origin=CASE WHEN supplier_id IS NULL "+
                    "THEN 'NOT_APPLICABLE' WHEN supplier_code_snapshot IS NULL OR supplier_name_snapshot IS NULL "+
                    "THEN 'LEGACY_UNKNOWN' ELSE 'CAPTURED' END WHERE "+condition,no);
            }
        } else if (sources.isEmpty()) {
            db.update("UPDATE "+kind.table+" b SET supplier_code_snapshot=s.code,supplier_name_snapshot=s.name,"+
                "supplier_snapshot_origin='CAPTURED' FROM md_supplier s WHERE b.supplier_id=s.id AND b.bill_no=?",no);
        } else {
            var inherited = new HashSet<List<String>>();
            for (var entry : sources.entrySet()) {
                var ref = entry.getKey();
                var src = ref.kind == Kind.PURCHASE_REQUISITION ? entry.getValue() :
                    db.queryForMap("SELECT supplier_code_snapshot,supplier_name_snapshot FROM "+ref.kind.table+
                        " WHERE bill_no=?",ref.no);
                inherited.add(Arrays.asList((String)src.get("supplier_code_snapshot"),(String)src.get("supplier_name_snapshot")));
            }
            var pair = inherited.size()==1 ? inherited.iterator().next() : Arrays.<String>asList(null,null);
            db.update("UPDATE "+kind.table+" SET supplier_code_snapshot=?,supplier_name_snapshot=?,"+
                "supplier_snapshot_origin=? WHERE bill_no=?",pair.get(0),pair.get(1),
                pair.contains(null) ? "LEGACY_UNKNOWN" : "INHERITED",no);
        }
        for (var line : lines) {
            var src = sources.get(reference(kind,line));
            Object warehouse = line.get("warehouse_id");
            if (warehouse == null) {
                db.update("UPDATE "+kind.table+"_line SET warehouse_snapshot_origin='NOT_APPLICABLE',"+
                    "warehouse_code_snapshot=NULL,warehouse_name_snapshot=NULL WHERE id=?",line.get("id"));
            } else if (src != null && warehouse.equals(src.get("warehouse_id"))) {
                var code = src.get("warehouse_code_snapshot");
                var name = src.get("warehouse_name_snapshot");
                db.update("UPDATE "+kind.table+"_line SET warehouse_code_snapshot=?,warehouse_name_snapshot=?,"+
                    "warehouse_snapshot_origin=? WHERE id=?",code,name,
                    code==null || name==null ? "LEGACY_UNKNOWN":"INHERITED",line.get("id"));
            } else {
                db.update("UPDATE "+kind.table+"_line l SET warehouse_code_snapshot=w.code,warehouse_name_snapshot=w.name,"+
                    "warehouse_snapshot_origin='CAPTURED' FROM md_warehouse w WHERE l.warehouse_id=w.id AND l.id=?",line.get("id"));
            }
        }
    }

    public Map<String,Object> red(Kind kind,String sourceNo,String no,Map<String,Object> response) {
        var source=rows(kind,sourceNo.trim());
        var target=rows(kind,no);
        if (target.size()!=source.size()) throw conflict("红冲行不一致");
        for (int i=0;i<target.size();i++) {
            var row=source.get(i);
            var money=new Amount(decimal(row,"amount"),decimal(row,"price_tax_total")).negate();
            var base=new Amount(decimal(row,"base_net_amount"),decimal(row,"base_amount")).negate();
            // A legacy receipt can have unknown tax mode and original price. Never infer them on reversal.
            var mirror = kind == Kind.PURCHASE_IN ? new Price((UUID)row.get("partner_mapping_id"),
                (String)row.get("partner_material_code"), (String)row.get("partner_material_name"),
                decimal(row,"original_unit_price"), decimal(row,"rate"), (Boolean)row.get("tax_included"),
                "SOURCE", (Long)row.get("price_version")) : frozen(row,true);
            write(kind,new Pending(target.get(i),row,mirror,decimal(row,"price"),decimal(row,"rate"),money,base),
                (String)row.get("currency_code"),decimal(row,"exchange_rate"),base);
        }
        db.update("""
            UPDATE %s r SET exchange_rate=s.exchange_rate,fx_status='KNOWN',base_amount=-s.base_amount,
                base_net_amount=-s.base_net_amount,base_tax_amount=-s.base_tax_amount
            FROM %s s WHERE r.bill_no=? AND s.id=r.red_source_bill_id
            """.formatted(kind.table,kind.table),no);
        if (kind == Kind.PURCHASE_IN) {
            db.update("""
                UPDATE purchase_in r SET supplier_code_snapshot=s.supplier_code_snapshot,
                    supplier_name_snapshot=s.supplier_name_snapshot,supplier_snapshot_origin=CASE
                    WHEN s.supplier_code_snapshot IS NULL OR s.supplier_name_snapshot IS NULL THEN 'LEGACY_UNKNOWN'
                    ELSE 'INHERITED' END FROM purchase_in s WHERE r.red_source_bill_id=s.id AND r.bill_no=?
                """,no);
            db.update("""
                UPDATE purchase_in_line l SET warehouse_code_snapshot=s.warehouse_code_snapshot,
                    warehouse_name_snapshot=s.warehouse_name_snapshot,warehouse_snapshot_origin=CASE
                    WHEN s.warehouse_code_snapshot IS NULL OR s.warehouse_name_snapshot IS NULL THEN 'LEGACY_UNKNOWN'
                    ELSE 'INHERITED' END FROM purchase_in r JOIN purchase_in_line s ON s.bill_id=r.red_source_bill_id
                    WHERE l.bill_id=r.id AND l.line_no=s.line_no AND r.bill_no=?
                """,no);
        }
        return header(kind,no,response);
    }

    private Map<String,Object> header(Kind kind,String no,Map<String,Object> original) {
        var result=new LinkedHashMap<>(original);
        if (kind.purchase()) result.putAll(db.queryForMap(
            "SELECT id::text AS id,version FROM "+kind.table+" WHERE bill_no=?",no));
        result.putAll(db.queryForMap("""
            SELECT %s AS currency,%s AS "currencyCode",exchange_rate AS "exchangeRate",fx_status AS "fxStatus",
                   total_amount AS "totalAmount",base_amount AS "baseAmount",base_net_amount AS "baseNetAmount",
                   base_tax_amount AS "baseTaxAmount" FROM %s WHERE bill_no=?
            """.formatted(kind.currency(),kind.currency(),kind.table),no));
        return result;
    }

    @SuppressWarnings("unchecked")
    public Map<String,Object> detail(Kind kind,String no,Map<String,Object> payload) {
        no = no.trim();
        String key=payload.containsKey("order")?"order":"document";
        var result=new LinkedHashMap<>(payload);
        var head = header(kind,no,(Map<String,Object>)payload.get(key));
        if (kind != Kind.PURCHASE_REQUISITION)
            head.put("partyId",db.queryForObject("SELECT "+kind.owner()+"::text FROM "+kind.table+" WHERE bill_no=?",String.class,no));
        result.put(key, DocumentHeader.enrich(db,kind.table,head));
        var lines=(List<Map<String,Object>>)payload.get("lines");
        var data=db.queryForList("""
            SELECT %s l.id::text AS "lineId",l.line_no AS "lineNo",l.currency_code AS currency,l.currency_code AS "currencyCode",
                l.exchange_rate AS "exchangeRate",l.fx_status AS "fxStatus",l.base_amount AS "baseAmount",
                l.base_net_amount AS "baseNetAmount",l.base_tax_amount AS "baseTaxAmount",
                l.partner_mapping_id AS "partnerMappingId",l.partner_material_code AS "partnerMaterialCode",
                l.partner_material_name AS "partnerMaterialName",l.tax_included AS "taxIncluded",
                l.original_unit_price AS "originalUnitPrice",l.price_source AS "priceSource",l.price_version AS "priceVersion",
                CASE WHEN l.price_source='UNPRICED' THEN NULL ELSE l.%s END AS "unitPrice",l.%s AS "taxRate",
                CASE WHEN l.price_source='UNPRICED' THEN NULL WHEN l.tax_included THEN l.original_unit_price
                     ELSE round(l.%s*(1+l.%s/100),6) END AS "taxInclusiveUnitPrice",
                l.amount,l.tax_amount AS "taxAmount",l.price_tax_total AS "priceTaxTotal",
                l.product_code_snapshot AS "productCode",l.product_name_snapshot AS "productName",
                l.product_spec_snapshot AS spec,l.product_unit_snapshot AS unit
            FROM %s_line l JOIN %s b ON b.id=l.%s WHERE b.bill_no=? ORDER BY l.line_no
            """.formatted(CustomerPo.projection(kind.table),kind.price(),kind.tax(),kind.price(),kind.tax(),kind.table,kind.table,kind.fk),no);
        var byNo=new HashMap<Object,Map<String,Object>>();
        for (var row:data) byNo.put(row.get("lineNo"),row);
        result.put("lines",lines.stream().map(line -> {
            var copy=new LinkedHashMap<>(line);
            var snapshot=byNo.get(line.get("lineNo"));
            if (snapshot==null) throw conflict("明细已变更，请刷新");
            snapshot.forEach((field,value) -> {
                if (value != null || !Set.of("productCode","productName","spec","unit").contains(field))
                    copy.put(field,value);
            });
            if (snapshot.get("partnerMaterialCode")!=null)
                copy.put(kind.purchase()?"supplierMaterialCode":"customerMaterialCode",snapshot.get("partnerMaterialCode"));
            return copy;
        }).toList());
        return result;
    }
}
