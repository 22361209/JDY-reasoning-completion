package com.bld.erp.sales.application;

import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingService;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.masterdata.application.MasterDataCreateService;
import com.bld.erp.sales.kitcore.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.util.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ControlArmKits {
    private final TenantJdbc db;
    private final InventoryPostingService inventory;
    private final MasterDataCreateService masters;
    private final ObjectMapper json = new ObjectMapper()
        .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
        .enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);

    public ControlArmKits(TenantJdbc db, InventoryPostingService inventory, MasterDataCreateService masters) {
        this.db=db;
        this.inventory=inventory;
        this.masters=masters;
    }

    public enum Action { SAVE, SPLIT, PACK, CREATE }
    public record Offer(UUID id,String code,String name,String price,Integer days,boolean preferred) {}
    public record Part(UUID id,String code,String name,String unit,String source,String perKit,String position,
                       boolean enabled,boolean audited,boolean isKit,List<Offer> offers) {}
    public record Detail(UUID id,String code,String name,String customerCode,boolean published,long version,
                         List<Part> parts,Map<String,String> stock) {}
    private record Row(UUID id,String source,String perKit,String position,List<Bid> offers) {}
    private record Bid(UUID id,String price,Integer days,boolean preferred) {}
    private record Recipe(UUID id,String code,String name,String customerCode,Boolean published,List<Row> parts) {}
    private record Shipment(UUID id,UUID warehouse,int boxes,String standalonePieces,Map<String,String> choices,
                            List<Map<String,String>> checked,Map<String,String> stock) {}

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> list(String[] terms) {
        return db.queryForList("""
            SELECT k.id,k.code,r.name,r.customer_code AS "customerCode",r.published,k.version,
              (SELECT sum(per_kit) FROM sales_kit_part WHERE kit_id=k.id AND revision=k.revision
                AND source IN ('made','purchased'))::text AS "piecesWithoutPackaging",
              (SELECT count(*) FROM sales_kit_part WHERE kit_id=k.id AND revision=k.revision
                AND source='purchased') AS purchases,
              (SELECT sum(boxes) FROM sales_kit_dispatch WHERE kit_id=k.id) AS shipped
            FROM sales_kit k JOIN sales_kit_revision r ON (r.kit_id,r.revision)=(k.id,k.revision)
            WHERE NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',k.code,r.name,r.customer_code)),lower(search.term))=0) ORDER BY k.code
            """,(Object) terms);
    }

    @TenantTransactional(readOnly=true)
    public Object references(boolean manage) {
        var result=new LinkedHashMap<String,Object>();
        result.put("warehouses",db.queryForList("SELECT id,code,name FROM md_warehouse WHERE enabled AND audit_status='AUDITED' ORDER BY code"));
        if (manage) {
            result.put("products",db.queryForList("SELECT id,code,name,unit FROM md_product WHERE enabled AND is_inventory AND audit_status='AUDITED' ORDER BY code"));
            result.put("suppliers",db.queryForList("SELECT id,code,name FROM md_supplier WHERE enabled AND audit_status='AUDITED' ORDER BY code"));
            result.put("names",db.queryForList("SELECT code,name FROM md_product_name WHERE enabled AND audit_status='AUDITED' ORDER BY name,code"));
            result.put("categories",db.queryForList("SELECT id,code,name FROM md_product_category WHERE enabled AND audit_status='AUDITED' ORDER BY code::numeric, code"));
            result.put("units",db.queryForList("SELECT code,name FROM md_unit WHERE enabled AND audit_status='AUDITED' ORDER BY name,code"));
        }
        return result;
    }

    @TenantTransactional(readOnly=true,isolation=Isolation.REPEATABLE_READ)
    public Detail detail(UUID id,UUID warehouse,boolean manage) {
        var header=db.queryForList("""
            SELECT k.code,r.name,r.customer_code,r.published,k.version,k.revision FROM sales_kit k
            JOIN sales_kit_revision r ON (r.kit_id,r.revision)=(k.id,k.revision) WHERE k.id=?
            """,id);
        if (header.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND,"未找到套装");
        var h=header.getFirst();
        var revision=h.get("revision");
        var offers=new HashMap<UUID,List<Offer>>();
        if (manage) db.query("""
            SELECT o.product_id,s.id,s.code,s.name,o.price,o.days,o.preferred
            FROM sales_kit_offer o JOIN md_supplier s ON s.id=o.supplier_id
            WHERE o.kit_id=? AND o.revision=? ORDER BY o.slot
            """,rs->{
                offers.computeIfAbsent(rs.getObject(1,UUID.class),k->new ArrayList<>()).add(
                    new Offer(rs.getObject(2,UUID.class),rs.getString(3),rs.getString(4),plain(rs.getBigDecimal(5)),
                        rs.getObject(6,Integer.class),rs.getBoolean(7)));
            },id,revision);
        var stock=new HashMap<String,String>();
        var parts=db.query("""
            SELECT p.id,p.code,p.name,p.unit,l.source,l.per_kit,l.position_name,
                   p.enabled AND p.is_inventory,p.audit_status='AUDITED',coalesce(b.qty_available,0)
            FROM sales_kit_part l JOIN md_product p ON p.id=l.product_id
            LEFT JOIN inv_stock_balance b ON b.product_id=p.id AND b.warehouse_id=?
            WHERE l.kit_id=? AND l.revision=? ORDER BY l.line_no
            """,(rs,n)->{
                UUID key=rs.getObject(1,UUID.class);
                stock.put(key.toString(),plain(rs.getBigDecimal(10)));
                return new Part(key,rs.getString(2),rs.getString(3),rs.getString(4),rs.getString(5),
                    plain(rs.getBigDecimal(6)),rs.getString(7),rs.getBoolean(8),rs.getBoolean(9),false,offers.getOrDefault(key,List.of()));
            },warehouse,id,revision);
        return new Detail(id,(String)h.get("code"),(String)h.get("name"),(String)h.get("customer_code"),
            (boolean)h.get("published"),(long)h.get("version"),parts,stock);
    }

    private static String plain(BigDecimal n) { return n.stripTrailingZeros().toPlainString(); }
    private static void check(boolean valid) {
        if (!valid) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"请核对套装明细、数量与报价");
    }
    private static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT,"版本、请求号、库存或主档已变化，请刷新核对");
    }
    private static String label(String value,int max) {
        check(value!=null && !value.isBlank() && value.equals(value.strip()) && value.length()<=max);
        return value;
    }
    private static BigDecimal number(String value,int scale) {
        check(value!=null && value.matches("[0-9]{1,12}([.][0-9]{1,"+scale+"})?"));
        return new BigDecimal(value);
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> lastSplit(UUID kit,UUID warehouse) {
        return db.queryForList("""
            WITH last_plan AS (
                SELECT result FROM sales_kit_receipt
                WHERE result->>'kit'=? AND result->>'warehouse'=? AND result->>'groups' IS NOT NULL
                ORDER BY (result->>'version')::bigint DESC LIMIT 1
            )
            SELECT s.code AS "supplierCode",s.name AS "supplierName",l->>'code' AS code,l->>'qty' AS qty,
                   l->>'amount' AS amount,r.result->>'boxes' AS boxes
            FROM last_plan r CROSS JOIN LATERAL jsonb_each(r.result->'groups') g
            JOIN md_supplier s ON s.id=g.key::uuid CROSS JOIN LATERAL jsonb_array_elements(g.value) l
            ORDER BY s.code,l->>'code'
            """,kit.toString(),warehouse.toString());
    }

    @TenantTransactional
    public JsonNode execute(UUID actor,Action action,JsonNode body) {
        try {
            check(body.isObject() && body.size()==3 && body.path("expectedVersion").isIntegralNumber()
                && body.path("expectedVersion").canConvertToLong() && body.path("data").isObject());
            long expected=body.path("expectedVersion").longValue();
            check(expected>=0 && expected<Long.MAX_VALUE);
            UUID request=UUID.fromString(body.path("requestId").asText());
            var data=body.path("data");
            String hash=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest((action+json.writeValueAsString(json.convertValue(body,Map.class))).getBytes(StandardCharsets.UTF_8)));
            FitmentWriteLock.acquire(db);
            var old=db.queryForList("SELECT actor,fingerprint,result::text FROM sales_kit_receipt WHERE request_id=?",request);
            if (!old.isEmpty()) {
                var row=old.getFirst();
                if (!actor.equals(row.get("actor")) || !hash.equals(row.get("fingerprint"))) throw conflict();
                return json.readTree((String)row.get("result"));
            }
            Object result=switch(action) {
                case CREATE -> create(data,expected);
                case SAVE -> {
                    check(data.path("published").isBoolean());
                    for (var row:data.path("parts")) {
                        check(row.path("perKit").isTextual());
                        for (var bid:row.path("offers"))
                            check(bid.path("price").isTextual() && bid.path("preferred").isBoolean()
                                && (!bid.hasNonNull("days") || bid.path("days").isInt()));
                    }
                    yield save(json.convertValue(data,Recipe.class),expected);
                }
                case PACK,SPLIT -> {
                    check(data.path("boxes").isInt() && data.path("standalonePieces").isTextual());
                    for (var box:data.path("checked")) for (var value:box) check(value.isTextual());
                    yield ship(json.convertValue(data,Shipment.class),expected,action,actor);
                }
            };
            var response=json.valueToTree(result);
            db.update("INSERT INTO sales_kit_receipt(request_id,actor,fingerprint,result) VALUES(?,?,?,?::jsonb)",
                request,actor,hash,response.toString());
            return response;
        } catch (DuplicateKeyException e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                com.bld.erp.shared.application.DuplicateKeyMessages.resolve(e, "套装编码、版本或请求号已存在，请刷新核对"));
        } catch (IllegalArgumentException | com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"套装参数或逐箱核对明细不正确");
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException();
        }
    }

    private Object create(JsonNode data,long expected) {
        check(expected==0);
        var type=data.path("type").asText();
        check(Set.of("product","supplier").contains(type));
        var fields=new HashMap<String,String>();
        fields.put("code",label(data.path("code").asText(""),80));
        fields.put("name",label(data.path("name").asText(""),200));
        if (type.equals("product")) {
            fields.put("unit",label(data.path("unit").asText(""),40));
            fields.put("categoryId",UUID.fromString(data.path("categoryId").asText()).toString());
            fields.put("isInventory","true");
            fields.put("isPurchase","true");
        }
        var created=masters.create(type,fields);
        return Map.of("code",fields.get("code"),"name",fields.get("name"),"id",created.get("id"),"draft",true);
    }

    private void lockProducts(Collection<UUID> products,Collection<UUID> suppliers,boolean audited) {
        var ids=products.stream().distinct().sorted().toArray(UUID[]::new);
        var vendors=suppliers.stream().distinct().sorted().toArray(UUID[]::new);
        if (db.queryForList("""
            SELECT id FROM md_product WHERE id=ANY(?) AND enabled AND is_inventory
            AND (NOT ? OR audit_status='AUDITED') ORDER BY id FOR SHARE
            """,ids,audited).size()!=ids.length || db.queryForList("""
            SELECT id FROM md_supplier WHERE id=ANY(?) AND enabled
            AND (NOT ? OR audit_status='AUDITED') ORDER BY id FOR SHARE
            """,vendors,audited).size()!=vendors.length) throw conflict();
    }

    private Object save(Recipe recipe,long expected) {
        check(recipe.id!=null && recipe.published!=null && recipe.customerCode!=null && recipe.customerCode.length()<=120
            && recipe.parts!=null && recipe.parts.size()<=64);
        label(recipe.name,200);
        label(recipe.code,80);
        var products=new HashSet<UUID>();
        var suppliers=new HashSet<UUID>();
        var parts=new ArrayList<KitDefinition.Part>();
        for (var row:recipe.parts) {
            check(row!=null && row.id!=null && products.add(row.id) && row.source!=null
                && row.offers!=null && row.offers.size()<=3);
            var source=KitDefinition.Source.valueOf(row.source.toUpperCase(Locale.ROOT));
            check(row.source.equals(source.name().toLowerCase(Locale.ROOT)));
            parts.add(new KitDefinition.Part(row.id.toString(),row.id.toString(),row.position,source,
                number(row.perKit,4),null,label(row.position,120),true,false));
            var distinct=new HashSet<UUID>();
            int preferred=0;
            for (var bid:row.offers) {
                check(bid!=null && bid.id!=null && distinct.add(bid.id) && (bid.days==null || bid.days>=0));
                number(bid.price,8);
                suppliers.add(bid.id);
                if (bid.preferred) preferred++;
            }
            check(preferred<=1 && (source!=KitDefinition.Source.MADE || row.offers.isEmpty()));
            if (recipe.published && source==KitDefinition.Source.PURCHASED) check(preferred==1);
        }
        var kit=new KitDefinition(recipe.id.toString(),parts);
        lockProducts(products,suppliers,recipe.published);
        long next=expected+1;
        if (expected==0) db.update("INSERT INTO sales_kit(id,code,version,revision) VALUES(?,?,1,1)",recipe.id,recipe.code);
        else if (db.update("UPDATE sales_kit SET version=?,revision=? WHERE id=? AND code=? AND version=?",
                next,next,recipe.id,recipe.code,expected)!=1) throw conflict();
        db.update("INSERT INTO sales_kit_revision VALUES(?,?,?,?,?)",recipe.id,next,recipe.name,recipe.customerCode,recipe.published);
        int line=0;
        for (var row:recipe.parts) {
            db.update("INSERT INTO sales_kit_part VALUES(?,?,?,?,?,?,?)",recipe.id,next,row.id,++line,row.source,
                new BigDecimal(row.perKit),row.position);
            int slot=0;
            for (var bid:row.offers) db.update("INSERT INTO sales_kit_offer VALUES(?,?,?,?,?,?,?,?)",
                recipe.id,next,row.id,bid.id,++slot,new BigDecimal(bid.price),bid.days,bid.preferred);
        }
        return Map.of("version",next,"piecesWithoutPackaging",plain(kit.piecesPerKit()));
    }

    private Object ship(Shipment order,long expected,Action action,UUID actor) {
        check(order.id!=null && order.warehouse!=null && order.boxes>=1 && order.boxes<=1000000);
        boolean pack=action==Action.PACK;
        var current=detail(order.id,order.warehouse,!pack);
        if (!current.published || expected!=current.version) throw conflict();
        var ids=current.parts.stream().map(Part::id).toList();
        lockProducts(ids,current.parts.stream().flatMap(p->p.offers.stream()).map(Offer::id).toList(),true);
        var warehouses=db.queryForList("SELECT code FROM md_warehouse WHERE id=? AND enabled AND audit_status='AUDITED' FOR SHARE",
            String.class,order.warehouse);
        if (warehouses.isEmpty()) throw conflict();
        db.lockInventoryState();
        var revision=db.queryForList("UPDATE sales_kit SET version=version+1 WHERE id=? AND version=? RETURNING revision",
            Long.class,order.id,expected);
        if (revision.isEmpty()) throw conflict();
        var available=new HashMap<String,BigDecimal>();
        db.query("""
            SELECT product_id,qty_available FROM inv_stock_balance WHERE warehouse_id=? AND product_id=ANY(?)
            ORDER BY product_id FOR UPDATE
            """,rs->{ available.put(rs.getString(1),rs.getBigDecimal(2)); },order.warehouse,ids.toArray(UUID[]::new));
        var kit=new KitDefinition(order.id.toString(),current.parts.stream().map(p->new KitDefinition.Part(
            p.id.toString(),p.code,p.name,KitDefinition.Source.valueOf(p.source.toUpperCase(Locale.ROOT)),
            new BigDecimal(p.perKit),null,p.position,p.enabled,false)).toList());
        var standalone=number(order.standalonePieces,4);
        var totals=KitEngine.summarize(List.of(new KitEngine.OrderLine(kit,order.boxes)),standalone);
        var result=new LinkedHashMap<String,Object>();
        result.put("version",expected+1);
        result.put("piecesWithoutPackaging",plain(totals.totalProductPieces()));
        if (!pack) {
            check(order.choices!=null && order.checked==null && order.stock!=null);
            // A different shortage would change the supplier commitments the operator saw.
            if (order.stock.size()!=ids.size() || ids.stream().map(UUID::toString).anyMatch(id->
                    !plain(available.getOrDefault(id,BigDecimal.ZERO)).equals(order.stock.get(id)))) throw conflict();
            var offers=new HashMap<String,List<KitEngine.Quote>>();
            for (Part p:current.parts) offers.put(p.id.toString(),p.offers.stream().map(o->
                new KitEngine.Quote(o.id.toString(),new BigDecimal(o.price),o.preferred,o.days,expected)).toList());
            var plan=KitEngine.split(kit,order.boxes,available,offers,order.choices);
            var groups=new TreeMap<String,List<Map<String,String>>>();
            BigDecimal total=BigDecimal.ZERO;
            for (var group:plan.bySupplier().entrySet()) {
                var lines=new ArrayList<Map<String,String>>();
                for (var purchase:group.getValue()) {
                    var gap=purchase.gap();
                    var amount=gap.shortage().multiply(purchase.selected().orElseThrow().unitPrice());
                    total=total.add(amount);
                    lines.add(Map.of("code",gap.part().code(),"qty",plain(gap.shortage()),"amount",plain(amount)));
                }
                groups.put(group.getKey(),lines);
            }
            result.put("groups",groups);
            result.put("pending",plan.pending().size());
            result.put("pricedSubtotal",plain(total));
            result.put("revision",revision.getFirst());
            result.put("standalonePieces",plain(standalone));
            result.put("kit",order.id);
            result.put("warehouse",order.warehouse);
            result.put("boxes",order.boxes);
        } else {
            check(standalone.signum()==0 && order.stock==null && order.choices==null && order.checked!=null && order.checked.size()==order.boxes);
            var counts=new ArrayList<Map<String,BigDecimal>>();
            for (var box:order.checked) {
                check(box!=null);
                var counted=new HashMap<String,BigDecimal>();
                box.forEach((id,value)->counted.put(id,number(value,4)));
                counts.add(counted);
            }
            Map<String,BigDecimal> deductions;
            try {
                deductions=KitEngine.deductions(kit,order.boxes,counts,available);
            } catch (KitEngine.InsufficientStock e) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,"可用库存不足，请刷新核对");
            }
            UUID dispatch=UUID.randomUUID();
            String bill="KT-"+dispatch.toString().replace("-","").substring(0,16).toUpperCase(Locale.ROOT);
            db.update("""
                INSERT INTO sales_kit_dispatch(id,kit_id,revision,warehouse_id,boxes,counted,bill_no,audited_by)
                VALUES(?,?,?,?,?,?::jsonb,?,?)
                """,dispatch,order.id,revision.getFirst(),order.warehouse,order.boxes,json.valueToTree(counts).toString(),bill,actor);
            for (var p:current.parts) {
                UUID line=UUID.randomUUID();
                var qty=deductions.get(p.id.toString());
                db.update("INSERT INTO sales_kit_dispatch_line VALUES(?,?,?,?)",line,dispatch,p.id,qty);
                inventory.post(InventoryPostingCommand.document(p.code,warehouses.getFirst(),qty.negate(),
                    "KIT_DISPATCH","KIT_DISPATCH",dispatch,line,bill,LocalDate.now(),InventoryPostingCommand.PostingAction.AUDIT));
            }
            result.put("billNo",bill);
        }
        return result;
    }
}
