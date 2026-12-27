package com.bld.erp.shared.application;

import java.util.*;

import com.bld.erp.masterdata.application.FitmentReads;
import com.bld.erp.shared.application.NumberingService.NumberingRule;
import com.bld.erp.system.security.CurrentPermissionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@TenantTransactional(readOnly = true)
public class WorkspaceAssistQueryService {
    private final TenantJdbc db;
    private final CurrentPermissionService user;
    private final DocumentPermissionPolicy policy;
    private static final Map<String, NumberingRule> RULES = new LinkedHashMap<>();

    static {
        for (var rule : NumberingService.workspaceRules()) {
            if (!Set.of("bom", "purchasePlan").contains(rule.documentType())) RULES.put(rule.documentType(), rule);
        }
    }

    private final FitmentReads fitment;

    public WorkspaceAssistQueryService(TenantJdbc db, CurrentPermissionService user, DocumentPermissionPolicy policy,
            FitmentReads fitment) {
        this.fitment = fitment;
        this.db = db;
        this.user = user;
        this.policy = policy;
    }

    private static void check(boolean valid) {
        if (!valid) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "请检查查询参数");
    }

    private boolean readable(String type) {
        check(RULES.containsKey(type));
        return type.startsWith("outsourcing") ? user.hasPermission("production.document.read")
            : policy.hasPermission(type, DocumentAction.READ);
    }

    private static boolean sales(String type) {
        return type.startsWith("sales") || type.equals("deliveryNotice");
    }

    private boolean productAccess() {
        return user.hasPermission("master.product.read") || user.hasPermission("inventory.stock.view");
    }

    private boolean priceAccess(String type) {
        String permission;
        if (sales(type)) permission = "master.customerMaterialPrice.";
        else if (Set.of("purchaseOrder","purchaseIn","purchaseReturn").contains(type)) {
            permission = "master.supplierMaterialPrice.";
        } else return false;
        return user.hasPermission(permission + "read") || user.hasPermission(permission + "manage");
    }

    public record Item(Integer rowIndex, String rawCode, String rawWarehouse) {}
    public record Paste(String documentType, String codeMode, UUID partnerId, List<Item> items) {}

    public Map<String,Object> resolve(Paste request) {
        String type = request.documentType();
        if (!readable(type)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var items = request.items();
        check(items != null && !items.isEmpty() && items.size() <= 200 && request.codeMode() != null
            && Set.of("OWN","PARTNER","BOTH").contains(request.codeMode()));
        var indices = new HashSet<Integer>();
        for (var item : items) {
            check(item != null && item.rowIndex() != null && item.rowIndex() >= 0 && indices.add(item.rowIndex())
                && item.rawCode() != null && !item.rawCode().isBlank() && item.rawCode().length() <= 256
                && (item.rawWarehouse() == null || item.rawWarehouse().length() <= 256));
        }
        boolean partnerOnly = request.codeMode().equals("PARTNER");
        boolean both = request.codeMode().equals("BOTH");
        if (partnerOnly) check(request.partnerId() != null);
        boolean partner = (partnerOnly || both) && request.partnerId() != null && priceAccess(type);
        if (partnerOnly && !partner) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var sources = new ArrayList<String>();
        var args = new ArrayList<Object>();
        args.add(items.stream().map(i -> i.rawCode().strip()).toArray(String[]::new));
        if (!partnerOnly) sources.add("SELECT id, 'OWN' AS kind, 1 AS priority FROM md_product WHERE code = i.raw");
        if (partner) {
            String owner = sales(type) ? "md_customer" : "md_supplier";
            if (partnerOnly) check(Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM " + owner
                + " WHERE id=? AND enabled AND audit_status='AUDITED')", Boolean.class, request.partnerId())));
            sources.add("""
                SELECT m.product_id AS id, 'PARTNER' AS kind, 2 AS priority FROM md_product_partner_code m
                JOIN %s a ON a.id=m.partner_id AND a.enabled AND a.audit_status='AUDITED'
                WHERE m.enabled AND m.partner_id=? AND m.partner_type=? AND m.partner_code_norm=partner_code_norm(i.raw)
                """.formatted(owner));
            args.add(request.partnerId());
            args.add(sales(type) ? "CUSTOMER" : "SUPPLIER");
        }
        if (both && fitment.allowed()) {
            sources.add("SELECT product_id, 'OE', 3 FROM md_product_oe WHERE oe_no_norm=oe_key_v1(i.raw)");
        }
        var hits = db.queryForList("""
            SELECT i.raw, h.* FROM (SELECT DISTINCT unnest(?::text[]) AS raw) i
            CROSS JOIN LATERAL (
                SELECT p.id::text AS "productId", p.code, p.name, coalesce(p.spec,'') spec,
                       coalesce(p.unit,'') unit, (ARRAY['OWN','PARTNER','OE'])[min(m.priority)] AS "matchKind"
                FROM (%s) m JOIN md_product p ON p.id=m.id
                WHERE p.enabled AND p.audit_status='AUDITED'
                GROUP BY p.id ORDER BY min(m.priority), p.code LIMIT 10
            ) h
            """.formatted(String.join(" UNION ALL ", sources)), args.toArray());
        var grouped = new HashMap<String,Map<Object,Map<String,Object>>>();
        for (var hit : hits) grouped.computeIfAbsent((String)hit.remove("raw"), k -> new LinkedHashMap<>())
            .put(hit.get("productId"), hit);
        var result = new ArrayList<Map<String,Object>>();
        var warehouses = warehouses(items);
        for (var item : items) {
            var candidates = grouped.getOrDefault(item.rawCode().strip(), Map.of()).values();
            var row = new LinkedHashMap<String,Object>();
            row.put("rowIndex", item.rowIndex());
            row.put("candidates", candidates);
            row.put("status", switch (candidates.size()) { case 0 -> "NOT_FOUND"; case 1 -> "UNIQUE"; default -> "CANDIDATES"; });
            if (item.rawWarehouse() != null && !item.rawWarehouse().isBlank()) {
                String raw = item.rawWarehouse().strip();
                var codes = warehouses.getOrDefault(raw, Set.of());
                if (codes.contains(raw)) row.put("warehouseCode", raw);
                else if (codes.size()==1) row.put("warehouseCode", codes.iterator().next());
                else row.put("warehouseStatus", "WAREHOUSE_UNRESOLVED");
            }
            result.add(row);
        }
        return Map.of("items", result);
    }

    private Map<String,Set<String>> warehouses(List<Item> items) {
        String[] keys = items.stream().map(Item::rawWarehouse).filter(Objects::nonNull)
            .map(String::strip).filter(k -> !k.isEmpty()).distinct().toArray(String[]::new);
        var result = new HashMap<String,Set<String>>();
        if (keys.length > 0) {
            db.query("""
                SELECT code, name FROM md_warehouse WHERE enabled AND audit_status='AUDITED'
                    AND (code=ANY(?::text[]) OR name=ANY(?::text[]))
                """, rs -> {
                    String code = rs.getString("code");
                    result.computeIfAbsent(code, k -> new HashSet<>()).add(code);
                    result.computeIfAbsent(rs.getString("name"), k -> new HashSet<>()).add(code);
                }, keys, keys);
        }
        return result;
    }

    public Map<String,Object> context(String type, String code, UUID id, String warehouse, UUID partner, String partnerCode, String no) {
        if (!readable(type)) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        check(code == null || code.length() <= 256);
        check(id != null || code != null && !code.isBlank());
        var products = db.queryForList("SELECT id FROM md_product WHERE " + (id == null ? "code=?" : "id=?"),
            UUID.class, id == null ? code.strip() : id);
        check(products.size()==1);
        var product = products.getFirst();
        var result = new LinkedHashMap<String,Object>();
        if (user.hasPermission("inventory.stock.view")) {
            result.put("stocks", db.queryForList("""
                SELECT w.code AS "warehouseCode", w.name AS "warehouseName", b.qty_on_hand::text AS "onHand",
                    b.qty_reserved::text AS reserved, b.qty_available::text AS available
                FROM inv_stock_balance b JOIN md_warehouse w ON w.id=b.warehouse_id
                WHERE b.product_id=? AND w.enabled AND w.audit_status='AUDITED'
                ORDER BY (w.code=?) DESC, w.code LIMIT 20
                """, product, warehouse));
        }
        String ownerCode = partnerCode == null ? "" : partnerCode.strip();
        check(ownerCode.length() <= 64);
        boolean prices = priceAccess(type) && readable(sales(type) ? "salesOut" : "purchaseIn");
        if (prices && partner == null && !ownerCode.isEmpty()) {
            String owner = sales(type) ? "md_customer" : "md_supplier";
            partner = db.queryForObject("SELECT (SELECT id FROM " + owner + " WHERE code=?)", UUID.class, ownerCode);
        }
        if (prices && partner != null) {
            boolean sale = sales(type);
            String table = sale ? "sales_out" : "purchase_in";
            result.put("recentPrices", db.queryForList("""
                SELECT ? AS "sourceType", h.bill_no AS "billNo", h.bill_date::text AS "billDate", h.currency,
                    l.price AS "taxUnitPrice"
                FROM %1$s h JOIN LATERAL (
                    SELECT round(coalesce(original_unit_price,unit_price)
                        * CASE WHEN tax_included THEN 1 ELSE 1+tax_rate/100 END, 6)::text price FROM %1$s_line
                    WHERE bill_id=h.id AND product_id=? AND qty>0 AND fx_status='KNOWN' AND currency_code=h.currency ORDER BY line_no LIMIT 1
                ) l ON true
                WHERE h.%2$s=? AND h.status='AUDITED' AND h.fx_status='KNOWN' AND h.red_source_bill_id IS NULL
                    AND NOT EXISTS(SELECT FROM %1$s r WHERE r.red_source_bill_id=h.id AND r.status='AUDITED')
                ORDER BY h.bill_date DESC, h.bill_no DESC LIMIT 3
                """.formatted(table, sale ? "customer_id" : "supplier_id"),
                sale ? "sales-out" : "purchase-in", product, partner));
        }
        if (no != null) no = no.strip();
        if (no != null && !no.isBlank() && Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT FROM "
                + RULES.get(type).tableName() + " WHERE bill_no=? AND status<>'VOID')", Boolean.class, no))) {
            var nodes = chain(type, no);
            if (!nodes.isEmpty()) result.put("documentChain", nodes);
        }
        return result;
    }

    // All SQL identifiers originate in the numbering registry and these fixed relations.
    private record Link(String parent, String child, String join) {
        Link orHeader(String column) {
            return new Link(parent, child, "(c." + column + "=p.id OR " + join + ")");
        }
        static Link header(String parent, String child, String column) {
            return new Link(parent, child, "c." + column + "=p.id");
        }
        static Link line(String parent, String child, String fk, String source) {
            return new Link(parent, child, "EXISTS(SELECT FROM " + RULES.get(child).tableName()
                + "_line l WHERE l." + fk + "=c.id AND l." + source + "=p.bill_no)");
        }
    }
    private static final List<Link> LINKS = List.of(
        Link.line("salesQuote","salesOrder","order_id","source_order_no"),
        Link.line("salesOrder","deliveryNotice","bill_id","source_order_no"),
        Link.line("salesOrder","salesOut","bill_id","source_order_no").orHeader("source_order_id"),
        Link.line("deliveryNotice","salesOut","bill_id","source_delivery_notice_no").orHeader("source_delivery_notice_id"),
        Link.line("salesOut","salesReturn","bill_id","source_out_no"),
        Link.line("purchaseRequisition","purchaseOrder","order_id","source_requisition_no"),
        Link.line("purchaseOrder","purchaseIn","bill_id","source_order_no").orHeader("source_order_id"),
        Link.line("purchaseIn","purchaseReturn","bill_id","source_in_no"),
        Link.header("productionPlan","purchaseRequisition","source_plan_id"),
        Link.header("productionPlan","productionTask","plan_id"),
        Link.header("productionTask","materialIssue","task_id"),
        Link.header("productionTask","productIn","task_id"),
        Link.header("materialIssue","materialReturn","source_issue_id"),
        Link.header("materialIssue","materialScrap","source_issue_id"),
        Link.header("stockCount","stockCountGain","source_bill_id"),
        Link.header("stockCount","stockCountLoss","source_bill_id"),
        Link.header("productIn","outsourcingWorkOrder","source_completion_id"),
        Link.header("outsourcingWorkOrder","outsourcingIssue","source_work_order_id"),
        Link.header("outsourcingWorkOrder","outsourcingMaterialReturn","source_work_order_id"),
        Link.header("outsourcingWorkOrder","outsourcingReceipt","source_work_order_id"),
        Link.header("outsourcingReceipt","outsourcingReturn","source_receipt_id"),
        Link.header("outsourcingReceipt","outsourcingScrap","source_receipt_id")
    );

    private List<Map<String,Object>> chain(String type, String no) {
        var nodes = new ArrayList<Map<String,Object>>();
        for (var link : LINKS) {
            boolean up = type.equals(link.child);
            if (!up && !type.equals(link.parent)) continue;
            String target = up ? link.parent : link.child;
            if (!readable(target)) continue;
            String date = Set.of("productionPlan","productionTask","materialIssue","productIn").contains(target)
                ? "created_at::date" : "bill_date";
            nodes.addAll(db.queryForList("""
                SELECT ? AS relation, ? AS "documentType", %1$s.bill_no AS "billNo", %1$s.status,
                    %1$s.%2$s::text AS "billDate"
                FROM %3$s p JOIN %4$s c ON %5$s WHERE %6$s.bill_no=? AND %1$s.status<>'VOID' ORDER BY %1$s.bill_no LIMIT ?
                """.formatted(up ? "p":"c", date, RULES.get(link.parent).tableName(),
                    RULES.get(link.child).tableName(), link.join, up ? "c":"p"),
                up ? "UPSTREAM":"DOWNSTREAM", target, no, 10-nodes.size()));
            if (nodes.size()==10) break;
        }
        return nodes;
    }

    private static String prefix(String q) {
        return q.replace("!", "!!").replace("_", "!_").replace("%", "!%") + "%";
    }

    // Historical fixture numbers also occur as RED-A36-XSCK-... and XSCK-A36-...
    private static final Map<String,String> LEGACY = Map.of(
        "XSCK","salesOut", "SCLL","materialIssue", "CPRK","productIn", "DBD","stockTransfer");

    private static String historicalType(String q) {
        String base = q.replaceFirst("^RED-(?:A[0-9]+-)?", "");
        int separator = base.indexOf('-');
        return separator > 0 ? LEGACY.get(base.substring(0, separator)) : null;
    }

    public Map<String,Object> search(String q) {
        check(q.length() <= 64);
        var items = new ArrayList<Map<String,Object>>();
        if (q.length()<3) return Map.of("items", items);
        db.execute("SET LOCAL statement_timeout = '80ms'");
        var matches = new LinkedHashMap<NumberingRule,Integer>();
        if (q.matches("[A-Za-z0-9_-]+")) {
            var configured = new HashMap<String,String>();
            db.query("SELECT document_type,prefix FROM document_number_sequence", rs -> {
                configured.put(rs.getString(1),rs.getString(2));
            });
            // A complete number has a 1..24 character prefix, optional date and 3..12 digit sequence.
            boolean complete = q.matches("[A-Za-z0-9_-]{1,24}(?:[0-9]{8}-?)?[0-9]{3,12}");
            String historical = historicalType(q);
            for (var rule : RULES.values()) {
                String custom = configured.getOrDefault(rule.documentType(), rule.prefix());
                int length = Math.max(q.startsWith(custom) ? custom.length() : 0,
                    q.startsWith(rule.prefix()) ? rule.prefix().length() : 0);
                boolean fallback = complete && (historical == null
                    ? !custom.equals(rule.prefix()) : historical.equals(rule.documentType()));
                if ((length > 0 || fallback) && readable(rule.documentType())) matches.put(rule, length);
            }
        }
        int longest = matches.values().stream().mapToInt(Integer::intValue).max().orElse(0);
        if (longest > 0) documents(items, matches, longest, q);
        if (items.size()<20 && productAccess()) {
            items.addAll(db.queryForList("""
                SELECT 'product' AS kind, code, name AS "displayName" FROM md_product p
                WHERE p.enabled AND p.audit_status='AUDITED' AND upper(p.code) LIKE upper(?) ESCAPE '!' ORDER BY code LIMIT ?
                """, prefix(q), Math.min(5,20-items.size())));
            if (items.size()<20 && fitment.allowed()) {
                String normalized = db.queryForObject("SELECT oe_key_v1(?)", String.class, q);
                if (normalized != null && normalized.length()>=3) {
                    items.addAll(db.queryForList("""
                        SELECT 'oe' AS kind, p.code, p.name AS "displayName", o.oe_no AS "matchedOe"
                        FROM md_product_oe o JOIN md_product p ON o.product_id=p.id
                        WHERE p.enabled AND p.audit_status='AUDITED' AND o.oe_no_norm LIKE ? ESCAPE '!' ORDER BY o.oe_no_norm,p.code LIMIT ?
                        """, prefix(normalized), Math.min(5,20-items.size())));
                }
            }
        }
        if (longest == 0 && !matches.isEmpty() && items.size()<20) {
            documents(items, matches, 0, q);
        }
        return Map.of("items", items);
    }

    private void documents(List<Map<String,Object>> items, Map<NumberingRule,Integer> matches, int longest, String q) {
        for (var rule : matches.keySet()) {
            if (items.size()>=20) break;
            if (matches.get(rule)!=longest) continue;
            items.addAll(db.queryForList("""
                SELECT 'document' AS kind, ? AS "documentType", bill_no AS "billNo", bill_no AS code,
                    ? AS "displayName", status FROM %s WHERE bill_no %s ORDER BY bill_no LIMIT ?
                """.formatted(rule.tableName(), longest==0 ? "= ?" : "LIKE ? ESCAPE '!'"),
                rule.documentType(), rule.label(), longest==0 ? q : prefix(q), Math.min(5,20-items.size())));
        }
    }
}
