package com.bld.erp.sales.exportdoc;

import com.bld.erp.sales.exportdoccore.CiPlWorkbookExporter;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.sales.exportdoc.ExportCalculation.*;

@Service
public class ExportDocuments {
    private final TenantJdbc db;
    private final ObjectMapper json=new ObjectMapper();
    private static final Pattern BOX=Pattern.compile("(?i)^\\s*(\\d{1,5}(?:\\.\\d{1,4})?)\\s*[x×*]\\s*(\\d{1,5}(?:\\.\\d{1,4})?)\\s*[x×*]\\s*(\\d{1,5}(?:\\.\\d{1,4})?)\\s*(mm|cm)?\\s*$");
    public ExportDocuments(TenantJdbc db) { this.db=db; }

    private static ResponseStatusException conflict(String reason) {
        return new ResponseStatusException(HttpStatus.CONFLICT,reason);
    }
    private static ResponseStatusException missing() {
        return new ResponseStatusException(HttpStatus.NOT_FOUND,"未找到当前账套的单证、来源或抬头");
    }

    private ObjectNode parse(String value) {
        try { return (ObjectNode)json.readTree(value); }
        catch (JsonProcessingException e) { throw new IllegalStateException("单证快照无法读取",e); }
    }

    @TenantTransactional(readOnly=true)
    public Object list(String[] terms) {
        return db.queryForList("""
            SELECT d.id,d.bill_no AS number,d.status,d.version::text,d.owner_code AS owner,
                   r.result->'branch'->>'name' AS name,r.result->>'quantity' AS quantity,
                   r.result->'data'->>'container' AS container,r.result->>'amount' AS amount
            FROM sales_export_doc d JOIN sales_export_receipt r ON (r.doc_id,r.version)=(d.id,d.version)
            WHERE NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',d.bill_no,r.result->'branch'->>'name')),lower(search.term))=0)
            ORDER BY d.created_at DESC,d.id LIMIT 500
            """,(Object) terms);
    }

    @TenantTransactional(readOnly=true)
    public ObjectNode detail(UUID id) {
        var rows=db.queryForList("""
            SELECT r.result::text FROM sales_export_doc d JOIN sales_export_receipt r
              ON (r.doc_id,r.version)=(d.id,d.version) WHERE d.id=?
            """,String.class,id);
        if (rows.isEmpty()) throw missing();
        return parse(rows.getFirst());
    }

    @TenantTransactional(readOnly=true)
    public CiPlWorkbookExporter.Document workbook(UUID id) {
        var data=detail(id);
        if (!"LOCKED".equals(data.path("status").asText())) throw conflict("锁定单证后才可导出");
        return calculate(data);
    }

    // Source versions and all commercial values come exclusively from this tenant.
    private List<ObjectNode> sources(String[] terms,String ids) {
        return db.query("""
            SELECT l.id::text,o.id::text AS "orderId",o.bill_no AS "orderNo",o.customer_id::text AS customer,
              c.name AS "customerTitle",o.version::text AS "orderVersion",p.version::text AS "productVersion",
              coalesce(l.product_code_snapshot,p.code) AS code,coalesce(l.product_name_snapshot,p.name) AS name,
              coalesce(nullif(l.customer_material_code,''),pc.partner_product_code,p.code) AS "customerCode",
              coalesce(pc.partner_product_name,l.product_name_snapshot,p.name) AS "customerName",
              p.outer_box_spec AS spec,p.pack_qty AS pack,l.unit_price::text AS price,o.currency,
              coalesce(l.net_weight_snapshot,p.net_weight_kg)::text AS "unitNet",
              coalesce(l.gross_weight_snapshot,p.gross_weight_kg)::text AS "unitGross",
              t.bank::text AS bank, floor(l.qty+l.reship_qty-l.closed_short_qty-coalesce(x.used,0)) AS qty
            FROM sales_order o JOIN sales_order_line l ON l.order_id=o.id JOIN md_product p ON p.id=l.product_id
            JOIN md_customer c ON c.id=o.customer_id LEFT JOIN sales_export_terms t ON t.order_id=o.id
            LEFT JOIN LATERAL (SELECT partner_product_code,partner_product_name FROM md_product_partner_code
              WHERE partner_type='CUSTOMER' AND product_id=p.id AND customer_id=c.id AND enabled
              AND (nullif(l.customer_material_code,'') IS NULL OR partner_product_code=l.customer_material_code)
              ORDER BY partner_product_code,id LIMIT 1) pc ON true
            LEFT JOIN LATERAL (SELECT sum(e.qty) AS used FROM sales_export_doc_line e JOIN sales_export_doc d
              ON (d.id,d.version)=(e.doc_id,e.version) WHERE e.source_line_id=l.id AND d.status='LOCKED') x ON true
            WHERE o.status='AUDITED' AND o.close_status='OPEN' AND o.frozen_status='NORMAL'
              AND l.line_frozen_status='NORMAL' AND l.line_close_status='OPEN' AND NOT l.line_closed
              AND o.currency='USD' AND (?<>'' OR l.qty+l.reship_qty-l.closed_short_qty-coalesce(x.used,0)>=1)
              AND (?='' OR l.id=ANY(string_to_array(?,',')::uuid[]))
              AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',o.bill_no,c.name,p.code,p.name)),lower(search.term))=0)
            ORDER BY o.bill_date DESC,o.bill_no,l.line_no LIMIT 500
            """,(rs,n)->{
                var node=json.createObjectNode();
                for (int i=1;i<=rs.getMetaData().getColumnCount();i++)
                    node.put(rs.getMetaData().getColumnLabel(i),rs.getString(i));
                node.put("pack",rs.getInt("pack"));
                node.put("qty",rs.getBigDecimal("qty").min(BigDecimal.valueOf(Integer.MAX_VALUE)).intValueExact());
                if (rs.getString("bank")!=null) node.set("bank",parse(rs.getString("bank")));
                var box=BOX.matcher(node.path("spec").asText(""));
                if (box.matches()) {
                    var size=node.putObject("box");
                    int shift="cm".equalsIgnoreCase(box.group(4)) ? 0 : 1;
                    String[] keys={"length","width","height"};
                    for (int i=0;i<3;i++) size.put(keys[i],new BigDecimal(box.group(i+1)).movePointLeft(shift).toPlainString());
                }
                return node;
            },ids,ids,ids,terms);
    }

    @TenantTransactional(readOnly=true)
    public Object references(String[] terms) {
        return Map.of("lines",sources(terms,""),"branches",db.query("""
            SELECT id,customer_id,code,details::text,version FROM sales_export_consignee ORDER BY code
            """,(rs,n)->parse(rs.getString(4)).put("id",rs.getString(1)).put("customer",rs.getString(2))
                .put("code",rs.getString(3)).put("version",rs.getString(5))));
    }

    public enum Action { BRANCH, SAVE, LOCK }

    @TenantTransactional
    public ObjectNode execute(UUID actor,Action action,JsonNode body) {
        try {
            if (!body.isObject() || body.size()!=3 || !body.path("data").isObject()
                || body.toString().length()>300000) throw bad("请核对单证内容及大小");
            UUID request=id(body,"requestId");
            long expected=version(body,"expectedVersion");
            // Only this optional module uses this tenant-local transaction mutex.
            db.queryForList("SELECT pg_advisory_xact_lock(331,23)");
            var old=db.queryForList("""
                SELECT result::text,actor=? AND action=? AND payload=?::jsonb AS same
                FROM sales_export_receipt WHERE request_id=?
                """,actor,action.name(),body.toString(),request);
            if (!old.isEmpty()) {
                if (!Boolean.TRUE.equals(old.getFirst().get("same"))) throw conflict("请求号已用于其他操作");
                return parse((String)old.getFirst().get("result"));
            }
            JsonNode data=body.path("data");
            ObjectNode result=action==Action.BRANCH ? branch(data,expected) : save(data,expected,actor,action);
            db.update("""
                INSERT INTO sales_export_receipt(request_id,actor,action,payload,result,doc_id,version)
                VALUES(?,?,?,?::jsonb,?::jsonb,?,?)
                """,request,actor,action.name(),body.toString(),result.toString(),
                action==Action.BRANCH ? null : id(result,"id"),expected+1);
            return result;
        } catch (DuplicateKeyException e) {
            throw conflict(com.bld.erp.shared.application.DuplicateKeyMessages.resolve(e, "外贸单证唯一记录冲突，请刷新核对"));
        } catch (IllegalArgumentException | ArithmeticException e) {
            throw bad("请核对来源、收款账户、箱规、数量、托盘尺寸及净毛重");
        }
    }

    private ObjectNode branch(JsonNode data,long expected) {
        UUID customer=id(data,"customer");
        if (db.queryForList("SELECT id FROM md_customer WHERE id=? AND enabled AND audit_status='AUDITED' ORDER BY id FOR SHARE",customer).isEmpty())
            throw missing();
        String code=text(data,"code");
        if (code.length()>60) throw bad("分店编码最多 60 字符");
        var details=json.createObjectNode();
        for (String key:List.of("name","address","consignee","notify","origin","destination"))
            details.put(key,text(data,key));
        UUID key=data.hasNonNull("id") ? id(data,"id") : UUID.randomUUID();
        if (!data.hasNonNull("id") && expected==0)
            db.update("INSERT INTO sales_export_consignee VALUES(?,?,?,?::jsonb,1)",key,customer,code,details.toString());
        else {
            if (db.queryForList("SELECT id FROM sales_export_consignee WHERE id=? AND customer_id=?",key,customer).isEmpty())
                throw missing();
            if (db.update("""
                UPDATE sales_export_consignee SET details=?::jsonb,version=version+1
                WHERE id=? AND customer_id=? AND code=? AND version=?
                """,details.toString(),key,customer,code,expected)!=1) throw conflict("分店编码或版本已变化");
        }
        return details.put("id",key.toString()).put("customer",customer.toString()).put("code",code)
            .put("version",Long.toString(expected+1));
    }

    // Serialize against source edits without upgrading locks. Recheck relationships after waiting.
    private void lockSources(String ids,int count) {
        var products=db.queryForList("""
            SELECT id FROM md_product WHERE id IN
              (SELECT product_id FROM sales_order_line WHERE id=ANY(string_to_array(?,',')::uuid[]))
            ORDER BY id FOR SHARE
            """,UUID.class,ids);
        var orders=db.queryForList("""
            SELECT id FROM sales_order WHERE id IN
              (SELECT order_id FROM sales_order_line WHERE id=ANY(string_to_array(?,',')::uuid[]))
            ORDER BY id FOR SHARE
            """,UUID.class,ids);
        var lines=db.queryForList("""
            SELECT id,product_id,order_id FROM sales_order_line
            WHERE id=ANY(string_to_array(?,',')::uuid[]) ORDER BY id FOR SHARE
            """,ids);
        if (lines.size()!=count) throw missing();
        for (var line:lines)
            if (!products.contains(line.get("product_id")) || !orders.contains(line.get("order_id")))
                throw conflict("来源明细已变化，请重新选择");
    }

    private ObjectNode save(JsonNode data,long expected,UUID actor,Action action) {
        boolean create=!data.hasNonNull("id");
        UUID key=create ? UUID.randomUUID() : id(data,"id");
        String number="CI-"+key.toString().replace("-","").substring(0,12).toUpperCase(Locale.ROOT);
        var bank=data.path("bank");
        var selected=seller(bank);
        UUID branchId=id(data,"branchId");
        ObjectNode previous=null;
        if (create) {
            if (expected!=0 || action!=Action.SAVE) throw conflict("请先保存草稿");
        } else {
            previous=detail(key);
            number=text(previous,"number");
            if (!bank.equals(previous.at("/data/bank")) || !branchId.equals(id(previous.path("branch"),"id")))
                throw conflict("单证收款主体、银行账户与客户抬头不可变更");
            if ("LOCKED".equals(text(previous,"status")) || version(previous,"version")!=expected)
                throw conflict("单证已锁定或版本已变化");
        }
        var branches=db.query("""
            SELECT details::text,customer_id,code,version FROM sales_export_consignee WHERE id=?
            """,(rs,n)->parse(rs.getString(1)).put("customer",rs.getString(2)).put("code",rs.getString(3))
                .put("version",rs.getString(4)).put("id",branchId.toString()),branchId);
        if (branches.isEmpty()) throw missing();
        ObjectNode branch=branches.getFirst();
        if (version(data,"branchVersion")!=version(branch,"version")) throw conflict("客户抬头已变化，请刷新核对");
        var requested=data.path("lines");
        if (!requested.isArray() || requested.isEmpty() || requested.size()>500) throw bad("请选择 1 至 500 行");
        var wanted=new LinkedHashMap<UUID,JsonNode>();
        for (JsonNode row:requested)
            if (wanted.put(id(row,"id"),row)!=null) throw bad("来源行重复");
        String ids=wanted.keySet().stream().map(UUID::toString).collect(Collectors.joining(","));
        lockSources(ids,wanted.size());
        var available=new HashMap<UUID,ObjectNode>();
        for (var row:sources(new String[0],ids)) available.put(id(row,"id"),row);
        var snapshot=json.createObjectNode().put("id",key.toString()).put("number",number)
            .put("version",Long.toString(expected+1)).put("status",action==Action.LOCK ? "LOCKED" : "DRAFT");
        snapshot.set("branch",branch);
        snapshot.set("data",((ObjectNode)data).deepCopy().put("id",key.toString()));
        var lines=snapshot.putArray("lines");
        for (var entry:wanted.entrySet()) {
            ObjectNode source=available.get(entry.getKey());
            if (source==null) throw conflict("来源订单已失效，请重新选择");
            JsonNode input=entry.getValue();
            int qty=Math.toIntExact(version(input,"qty"));
            if (qty<1 || qty>source.path("qty").intValue() || !text(input,"orderVersion").equals(text(source,"orderVersion"))
                || !text(input,"productVersion").equals(text(source,"productVersion"))) throw conflict("来源版本或可出运数量已变化");
            if (!source.hasNonNull("bank")) {
                db.update("""
                    INSERT INTO sales_export_terms(order_id,owner_code,bank,actor)
                    VALUES(?,?,?::jsonb,?) ON CONFLICT(order_id) DO NOTHING
                    """,id(source,"orderId"),selected.id(),bank.toString(),actor);
                source.set("bank",bank);
            }
            lines.add(source.put("qty",qty));
        }
        var document=calculate(snapshot);
        BigDecimal amount=BigDecimal.ZERO;
        for (var line:document.plan().lines())
            amount=amount.add(line.price().multiply(BigDecimal.valueOf(line.quantity())).setScale(2,java.math.RoundingMode.HALF_UP));
        snapshot.put("amount",amount.toPlainString()).put("quantity",document.plan().lines().stream().mapToLong(l->l.quantity()).sum());
        if (action==Action.LOCK && (!snapshot.path("data").equals(previous.path("data")) ||
            !lines.equals(previous.path("lines")) || !branch.equals(previous.path("branch"))))
            throw conflict("内容已变化，请先保存并复核");
        if (create) {
            db.update("""
                INSERT INTO sales_export_doc(id,bill_no,consignee_id,owner_code,bank,status,version)
                VALUES(?,?,?,?,?::jsonb,'DRAFT',1)
                """,key,number,branchId,selected.id(),bank.toString());
        } else if (db.update("""
            UPDATE sales_export_doc SET status=?,version=version+1 WHERE id=? AND version=? AND status='DRAFT'
            """,text(snapshot,"status"),key,expected)!=1) throw conflict("单证已锁定或版本已变化");
        int i=0;
        for (var line:document.plan().lines())
            db.update("INSERT INTO sales_export_doc_line VALUES(?,?,?,?,?)",key,expected+1,++i,UUID.fromString(line.id()),line.quantity());
        return snapshot;
    }
}
