package com.bld.erp.inventory.planttransfer;

import com.bld.erp.collaboration.TransferEvents;
import com.bld.erp.inventory.application.InventoryPostingCommand;
import com.bld.erp.inventory.application.InventoryPostingCommand.PostingAction;
import com.bld.erp.production.application.RelayKanban;
import com.bld.erp.shared.application.*;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.*;
import java.math.BigDecimal;
import java.security.SecureRandom;
import java.security.MessageDigest;
import java.nio.charset.StandardCharsets;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import com.bld.erp.inventory.planttransfer.TransferBills.*;
import java.util.function.Supplier;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.inventory.planttransfer.InTransitTransferPolicy.*;
import static com.bld.erp.system.security.CurrentSessionService.*;
import static org.springframework.http.HttpStatus.*;

@Service
@TenantTransactional
public class TransitService {
    public static final String SEND="inventory.stock_transfer.audit", RECEIVE="inventory.transfer.receive",
        MANAGE="inventory.transfer.variance.manage", COMPLETE="production.document.audit";
    public record Leg(UUID productId,UUID sourceId,UUID targetId,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,UUID completionLineId) {}
    public record Send(UUID requestId,Long expectedVersion) {}
    public record Receipt(UUID requestId,Long version,String ticket,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal receivedQty,boolean confirmShortage) {}
    public record Cancel(UUID requestId,Long version,boolean returned) {}
    public enum Kind { RETURN,SUPPLEMENT,LOSS }
    public record Resolution(UUID requestId,Long version,Kind kind,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,String reason) {}
    private final TransferBills bills;
    private final TenantJdbc db;
    private final TenantCredentialCipher cipher;
    private final PostingPipeline pipeline;
    private final ObjectMapper json;
    private final TransferEvents events;
    private final RelayKanban relay;
    private final OperationLogService audit;
    private final SecureRandom random=new SecureRandom();

    public TransitService(TenantJdbc db,PostingPipeline pipeline,ObjectMapper json,TransferEvents events,RelayKanban relay,
                          OperationLogService audit,TenantCredentialCipher cipher,TransferBills bills) {
        this.bills=bills;
        this.cipher=cipher;
        this.audit=audit;
        this.db=db; this.pipeline=pipeline; this.json=json; this.events=events; this.relay=relay;
    }

    static void valid(boolean ok) {
        if(!ok) throw new ResponseStatusException(BAD_REQUEST,"请核对发运行、仓库、数量与操作依据");
    }
    static void current(boolean ok) {
        if(!ok) throw new ResponseStatusException(CONFLICT,"请求重复或单据、库存、票据状态已变化，请刷新");
    }
    private static UUID account() { return UUID.fromString(TenantContext.requireTenant().accountSetId()); }

    private static String digest(String token) {
        if(token==null) return null;
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch(java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private static void checkTicket(String expected,String token) {
        current(token!=null && token.matches("BLD-PT:1:[A-Za-z0-9_-]{43}"));
        byte[] expectedHashBytes=HexFormat.of().parseHex(expected);
        byte[] actualHashBytes=HexFormat.of().parseHex(digest(token));
        current(MessageDigest.isEqual(expectedHashBytes,actualHashBytes));
    }

    private String openTicket(UUID line,long version,String encrypted,String hash) {
        current(encrypted!=null);
        try {
            var token=cipher.openTicket(encrypted,line,version);
            checkTicket(hash,token);
            return token;
        } catch(IllegalArgumentException | IllegalStateException invalid) {
            throw new ResponseStatusException(CONFLICT,"跟车票据认证失败");
        }
    }

    // Never include encrypted data or its lookup hash in a response.
    private List<Map<String,Object>> printable(List<Map<String,Object>> rows) {
        for(var row:rows) {
            String encrypted=(String)row.remove("encrypted");
            String hash=(String)row.remove("ticket_hash");
            String token=hash==null ? null : openTicket((UUID)row.get("lineId"),
                Long.parseLong(row.get("version").toString()),encrypted,hash);
            row.put("ticket",token);
        }
        return rows;
    }

    // Only the current ticket table can supply a printable token. Never substitute a replacement on replay.
    private JsonNode journalTickets(JsonNode node,boolean restore) {
        if(node instanceof ObjectNode row && row.hasNonNull("ticket")) {
            String value=row.path("ticket").asText();
            if(restore) {
                var tokens=db.queryForList("""
                    SELECT ticket_token_enc FROM inv_transfer_scan_ticket
                    WHERE line_id=?::uuid AND account_id=? AND ticket_hash=? AND version=? AND consumed_at IS NULL AND expires_at>statement_timestamp()
                    """,String.class,row.path("lineId").asText(),account(),value,row.path("version").asLong());
                current(tokens.size()==1);
                row.put("ticket",openTicket(UUID.fromString(row.path("lineId").asText()),
                    row.path("version").asLong(),tokens.getFirst(),value));
            } else row.put("ticket",digest(value));
        }
        node.path("lines").forEach(line->journalTickets(line,restore));
        return node;
    }

    private JsonNode execute(UUID request,String permission,String action,UUID subject,Object body,Supplier<Object> change) {
        FitmentWriteLock.acquire(db);
        db.lockInventoryState();
        UUID actor=transferActor(permission);
        valid(request!=null);
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,230))",request.toString());
        var payload=journalTickets(json.valueToTree(body),false).toString();
        var prior=db.queryForList("""
            SELECT actor=? AND action=? AND subject=? AND payload=?::jsonb matches,result::text receipt
            FROM inv_transfer_journal WHERE request_id=?
            """,actor,action,subject,payload,request);
        if(!prior.isEmpty()) {
            current(Boolean.TRUE.equals(prior.getFirst().get("matches")));
            if(action.equals("RECEIVE")) requireReceiver(load(subject,false).target);
            if(body instanceof Resolution r && r.kind==Kind.SUPPLEMENT) {
                transferActor(RECEIVE);
                requireKeeper(load(db.queryForObject("SELECT line_id FROM inv_transfer_variance_case WHERE id=?",UUID.class,subject),false).target);
            }
            try { return journalTickets(json.readTree((String)prior.getFirst().get("receipt")),true); }
            catch(java.io.IOException e) { throw new IllegalStateException(e); }
        }
        JsonNode result;
        try { result=json.valueToTree(change.get()); }
        catch(IllegalArgumentException e) { throw new ResponseStatusException(BAD_REQUEST,"调拨行数量、仓库或来源无效",e); }
        db.update("""
            INSERT INTO inv_transfer_journal(request_id,actor,action,subject,payload,result)
            VALUES(?,?,?,?,?::jsonb,?::jsonb)
            """,request,actor,action,subject,payload,journalTickets(result.deepCopy(),false).toString());
        return result;
    }

    public UUID prepareDirect(List<Leg> lines,UUID completion) {
        FitmentWriteLock.acquire(db);
        db.lockInventoryState();
        transferActor(COMPLETE);
        valid(completion!=null);
        try {
            UUID header=(UUID)create(lines,completion).get("dispatchId");
            lockHeader(header);
            for(var line:db.queryForList("SELECT id FROM inv_transfer_dispatch_line WHERE dispatch_id=? ORDER BY id",UUID.class,header)) {
                var f=load(line,true);
                valid(!db.queryForList("""
                    SELECT id FROM production_completion_line WHERE completion_id=? AND id=? AND product_id=? AND warehouse_id=?
                    """,completion,f.origin,f.product,f.source).isEmpty());
            }
            return header;
        } catch(IllegalArgumentException e) { throw new ResponseStatusException(BAD_REQUEST,"直送行无效",e); }
    }

    private Map<String,Object> create(List<Leg> lines,UUID completion) {
        valid(completion!=null && lines!=null && !lines.isEmpty() && lines.size()<=500);
        var header=db.queryForMap("""
            INSERT INTO inv_transfer_dispatch(actor,completion_id) VALUES(?,?) RETURNING id AS "dispatchId",bill_no AS "billNo"
            """,transferActor(SEND),completion);
        var ids=new ArrayList<UUID>();
        for(var leg:lines) {
            valid(leg!=null && leg.productId!=null && leg.sourceId!=null && leg.targetId!=null
                && leg.completionLineId!=null);
            var id=UUID.randomUUID();
            new Line(id.toString(),leg.productId.toString(),leg.sourceId.toString(),leg.targetId.toString(),leg.qty);
            current(db.update("""
                INSERT INTO inv_transfer_dispatch_line(id,dispatch_id,completion_line_id,product_id,source_id,target_id,qty)
                SELECT ?,?,?,p.id,s.id,t.id,? FROM md_product p,md_warehouse s,md_warehouse t
                WHERE p.id=? AND s.id=? AND t.id=? AND p.enabled AND p.is_inventory AND p.audit_status='AUDITED'
                AND s.enabled AND s.audit_status='AUDITED' AND t.enabled AND t.audit_status='AUDITED'
                """,id,header.get("dispatchId"),leg.completionLineId,leg.qty,leg.productId,leg.sourceId,leg.targetId)==1);
            ids.add(id);
        }
        header.put("lineIds",ids);
        header.put("version",0);
        return header;
    }

    private record Flight(UUID id,UUID header,String number,UUID completion,UUID origin,UUID product,String code,
                          UUID source,String from,UUID target,String to,BigDecimal qty,State state,long version) {
        InTransitTransferPolicy policy() {
            return InTransitTransferPolicy.draft(new Line(id.toString(),product.toString(),source.toString(),target.toString(),qty));
        }
        InTransitTransferPolicy flying(Long expected) {
            current(state==State.DISPATCHED_IN_TRANSIT && Objects.equals(expected,version));
            return policy().dispatch(qty);
        }
    }

    private Flight load(UUID id,boolean lock) {
        var rows=db.query("""
            SELECT l.*,h.bill_no,h.completion_id,p.code,s.code src,t.code dst
            FROM inv_transfer_dispatch_line l JOIN inv_transfer_dispatch h ON h.id=l.dispatch_id
            JOIN md_product p ON p.id=l.product_id JOIN md_warehouse s ON s.id=l.source_id JOIN md_warehouse t ON t.id=l.target_id
            WHERE l.id=? AND p.enabled AND p.audit_status='AUDITED' AND s.enabled AND s.audit_status='AUDITED'
            AND t.enabled AND t.audit_status='AUDITED'
            """+(lock?" FOR UPDATE OF l FOR SHARE OF p,s,t":""),
            (r,i)->new Flight(id,r.getObject("dispatch_id",UUID.class),r.getString("bill_no"),r.getObject("completion_id",UUID.class),
                r.getObject("completion_line_id",UUID.class),r.getObject("product_id",UUID.class),r.getString("code"),
                r.getObject("source_id",UUID.class),r.getString("src"),r.getObject("target_id",UUID.class),r.getString("dst"),
                r.getBigDecimal("qty"),State.valueOf(r.getString("state")),r.getLong("version")),id);
        current(rows.size()==1);
        return rows.getFirst();
    }

    // The header is immutable (runtime has no UPDATE grant). All writers take its transaction lock first.
    private void lockHeader(UUID header) {
        db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?,231))",header.toString());
    }
    private record Stock(UUID product,UUID warehouse) {}
    private void balances(Collection<Stock> keys) {
        for(var k:keys.stream().distinct().sorted(Comparator.comparing((Stock x)->x.product.toString())
                .thenComparing(x->x.warehouse.toString())).toList()) {
            db.update("""
                INSERT INTO inv_stock_balance(product_id,warehouse_id) VALUES(?,?)
                ON CONFLICT(product_id,warehouse_id) DO NOTHING
                """,k.product,k.warehouse);
            db.queryForObject("SELECT version FROM inv_stock_balance WHERE product_id=? AND warehouse_id=? FOR UPDATE",
                Long.class,k.product,k.warehouse);
        }
    }

    public JsonNode dispatch(UUID header,Send input) {
        return execute(input.requestId,SEND,"DISPATCH",header,input,()->{
            current(Objects.equals(input.expectedVersion,0L));
            return ship(header,null);
        });
    }

    public Object finishDirect(UUID header,UUID completion) {
        FitmentWriteLock.acquire(db);
        db.lockInventoryState();
        transferActor(COMPLETE);
        transferActor(SEND);
        valid(completion!=null);
        try {
            ship(header,completion);
            return Map.of("dispatchId",header);
        } catch(IllegalArgumentException e) { throw new ResponseStatusException(BAD_REQUEST,"直送数量超出完工行可用量",e); }
    }

    private Object ship(UUID header,UUID completion) {
        lockHeader(header);
        var lines=db.queryForList("SELECT id FROM inv_transfer_dispatch_line WHERE dispatch_id=? AND state<>'CANCELLED' ORDER BY id",UUID.class,header)
            .stream().map(id->load(id,true)).toList();
        current(!lines.isEmpty());
        var needed=new LinkedHashMap<Stock,BigDecimal>();
        for(var f:lines) {
            current(f.state==State.DRAFT && f.version==0 && Objects.equals(f.completion,completion));
            needed.merge(new Stock(f.product,f.source),f.qty,BigDecimal::add);
        }
        balances(needed.keySet());
        var available=new HashMap<Stock,BigDecimal>();
        needed.forEach((key,total)->{
            var value=db.queryForObject("SELECT qty_available FROM inv_stock_balance WHERE product_id=? AND warehouse_id=?",
                BigDecimal.class,key.product,key.warehouse);
            current(value.compareTo(total)>=0);
            available.put(key,value);
        });
        var used=new HashMap<UUID,BigDecimal>();
        var tickets=new ArrayList<Map<String,Object>>();
        for(var f:lines) {
            var qty=available.get(new Stock(f.product,f.source));
            if(completion!=null) {
                var origin=db.queryForList("""
                    SELECT product_id,warehouse_id,qty FROM production_completion_line WHERE id=? AND completion_id=?
                    """,f.origin,completion);
                valid(origin.size()==1);
                var r=origin.getFirst();
                var remaining=((BigDecimal)r.get("qty")).subtract(used.getOrDefault(f.origin,BigDecimal.ZERO));
                f.policy().dispatchDirect(new CompletionLine(r.get("product_id").toString(),r.get("warehouse_id").toString(),remaining),qty);
                used.merge(f.origin,f.qty,BigDecimal::add);
            } else f.policy().dispatch(qty);
            current(db.update("""
                UPDATE inv_transfer_dispatch_line SET state='DISPATCHED_IN_TRANSIT',version=version+1,
                  unit_cost=(SELECT unit_cost FROM inv_stock_balance WHERE product_id=? AND warehouse_id=? AND qty_on_hand>0)
                WHERE id=? AND version=0 AND state='DRAFT'
                """,f.product,f.source,f.id)==1);
            post(f,false,f.qty.negate(),"TRANSFER_DISPATCH",f.id);
            String token=newToken();
            db.update("""
                INSERT INTO inv_transfer_scan_ticket(line_id,account_id,target_id,version,ticket_token_enc,ticket_hash,expires_at)
                VALUES(?,?,?,1,?,?,clock_timestamp()+interval '7 days')
                """,f.id,account(),f.target,cipher.sealTicket(token,f.id,1),digest(token));
            tickets.add(Map.of("lineId",f.id,"ticket",token,"version",1,"dispatchQty",f.qty.toPlainString()));
        }
        return Map.of("dispatchId",header,"billNo",lines.getFirst().number,"lines",tickets);
    }

    private String newToken() {
        byte[] bytes=new byte[32];
        random.nextBytes(bytes);
        return "BLD-PT:1:"+Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public JsonNode reissue(UUID id,Send input) {
        return execute(input.requestId,SEND,"REISSUE",id,input,()->{
            var source=load(id,false).header;
            lockHeader(source);
            lockSource(source);
            var f=load(id,true);
            f.flying(input.expectedVersion);
            var token=newToken();
            current(db.update("""
                UPDATE inv_transfer_scan_ticket SET ticket_token_enc=?,ticket_hash=?,version=version+1,
                  expires_at=clock_timestamp()+interval '7 days'
                WHERE line_id=? AND account_id=? AND target_id=? AND version=?
                  AND consumed_at IS NULL AND expires_at<=clock_timestamp()
                """,cipher.sealTicket(token,id,f.version+1),digest(token),id,account(),f.target,f.version)==1);
            current(db.update("""
                UPDATE inv_transfer_dispatch_line SET version=version+1
                WHERE id=? AND version=? AND state='DISPATCHED_IN_TRANSIT'
                """,id,f.version)==1);
            audit.logCurrent(OperationLogCommand.success("INVENTORY","REISSUE_TRANSFER_TICKET",
                "inv_transfer_dispatch_line",id,f.number,
                OperationLogCommand.state(OperationLogCommand.StateField.VERSION,f.version),
                OperationLogCommand.state(OperationLogCommand.StateField.VERSION,f.version+1,
                    OperationLogCommand.StateField.REQUEST_ID,input.requestId)));
            return Map.of("lineId",id,"ticket",token,"version",f.version+1,"dispatchQty",f.qty.toPlainString());
        });
    }

    private void post(Flight f,boolean target,BigDecimal qty,String type,UUID fact) {
        pipeline.post(PostingContext.inventory(InventoryPostingCommand.document(f.code,target?f.to:f.from,qty,type,
            "IN_TRANSIT_TRANSFER",f.header,fact,f.number,db.queryForList("SELECT bill_date FROM inv_transfer_bill WHERE id=?",java.time.LocalDate.class,f.header)
                .stream().findFirst().orElse(AccountTimeZone.today()),
            type.endsWith("_REVERSE")?PostingAction.REVERSE:PostingAction.AUDIT)));
    }

    public static final class KeeperRequired extends ResponseStatusException {
        public KeeperRequired() {
            super(FORBIDDEN,"当前账号尚未绑定中转仓仓管员，请联系管理员在仓库或用户管理中绑定后再签收。");
        }
    }

    private static final String MANAGED_WAREHOUSES="""
            SELECT w.id FROM md_warehouse w JOIN md_employee e ON e.name=w.manager
            WHERE w.enabled AND w.audit_status='AUDITED' AND btrim(w.manager)<>''
              AND e.enabled AND e.audit_status='AUDITED'
            GROUP BY w.id HAVING count(*)=1 AND min(e.code)=?
            """;

    private List<UUID> managedWarehouses() {
        var warehouses=db.queryForList(MANAGED_WAREHOUSES,UUID.class,transferEmployee().orElseThrow(KeeperRequired::new));
        if(warehouses.isEmpty()) throw new KeeperRequired();
        return warehouses;
    }

    private void requireKeeper(UUID warehouse) {
        if(!managedWarehouses().contains(warehouse))
            throw new ResponseStatusException(FORBIDDEN,"仅目标仓授权仓管可签收");
    }

    // Only receipt operations may substitute the account's built-in administrator.
    // Variance supplements still require the designated keeper.
    private void requireReceiver(UUID warehouse) {
        transferActor(RECEIVE);
        if(!transferAdministrator()) requireKeeper(warehouse);
    }

    public static void retireExpired(TenantJdbc db) {
        db.update("""
            UPDATE inv_transfer_scan_ticket SET ticket_token_enc=NULL
            WHERE ticket_token_enc IS NOT NULL AND expires_at<=statement_timestamp()
            """);
    }

    public List<Map<String,Object>> pending(String billNo) {
        transferActor(RECEIVE);
        retireExpired(db);
        return printable(pendingRows(null,billNo.strip()));
    }

    @TenantTransactional(readOnly=true)
    public Map<String,Object> verify(String token) {
        transferActor(RECEIVE);
        if(token==null) throw new ResponseStatusException(BAD_REQUEST,"缺少票据");
        String hash=digest(token);
        var matches=pendingRows(hash,"");
        if(matches.isEmpty() && !transferAdministrator()) {
            var targets=db.queryForList("""
                SELECT target_id FROM inv_transfer_scan_ticket WHERE account_id=? AND ticket_hash=?
                  AND consumed_at IS NULL AND expires_at>statement_timestamp()
                """,UUID.class,account(),hash);
            if(!targets.isEmpty()) requireKeeper(targets.getFirst());
        }
        if(matches.isEmpty() && token.matches("BLD-PT:1:[A-Za-z0-9_-]{43}") && retiredByPartialReceipt(hash)) {
            throw new ResponseStatusException(CONFLICT,
                "该跟车码已随前次部分签收失效，请重打最新跟车联，或直接点击下方待签收单据办理签收");
        }
        if(matches.size()!=1) throw new ResponseStatusException(CONFLICT,"票据失效或不属于当前仓管");
        // The hash index locates a candidate. Authenticate both the scan and the stored copy.
        checkTicket((String)matches.getFirst().get("ticket_hash"),token);
        return printable(matches).getFirst();
    }

    // Only diagnose a retired digest for an authorized, still receivable line. Never return its replacement.
    private boolean retiredByPartialReceipt(String hash) {
        UUID[] allowed=targets();
        return Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS (
                SELECT 1 FROM inv_transfer_journal j
                JOIN inv_transfer_dispatch_line l ON l.id=j.subject
                JOIN inv_transfer_scan_ticket k ON k.line_id=l.id AND k.target_id=l.target_id AND k.version=l.version
                JOIN md_product p ON p.id=l.product_id
                JOIN md_warehouse s ON s.id=l.source_id JOIN md_warehouse t ON t.id=l.target_id
                WHERE j.action='PARTIAL_RECEIPT_TICKET' AND j.payload->>'hash'=?
                  AND j.payload->>'account'=k.account_id::text AND j.payload->>'target'=k.target_id::text
                  AND k.account_id=? AND k.consumed_at IS NULL AND k.expires_at>statement_timestamp()
                  AND l.state='DISPATCHED_IN_TRANSIT' AND l.in_transit>0 AND l.received>0
                  AND p.enabled AND p.audit_status='AUDITED' AND s.enabled AND s.audit_status='AUDITED'
                  AND t.enabled AND t.audit_status='AUDITED' AND k.ticket_token_enc IS NOT NULL
                  AND (?::uuid[] IS NULL OR l.target_id=ANY(?::uuid[]))
            )
            """,Boolean.class,hash,account(),allowed,allowed));
    }

    private List<Map<String,Object>> pendingRows(String hash,String billNo) {
        boolean admin=transferAdministrator();
        String employee=admin ? null : transferEmployee().orElseThrow(KeeperRequired::new);
        var rows=db.queryForList("""
            SELECT l.id AS "lineId",l.version::text version,h.bill_no AS "billNo",
                   k.expires_at AS "expiresAt",k.expires_at<=statement_timestamp() AS expired,
                   CASE WHEN k.expires_at>statement_timestamp() THEN k.ticket_token_enc END encrypted,
                   CASE WHEN k.expires_at>statement_timestamp() THEN k.ticket_hash END ticket_hash,
                   s.name source,t.name destination,p.id AS "productId",p.code material,p.unit,l.in_transit::text AS "dispatchQty"
            FROM inv_transfer_dispatch_line l JOIN inv_transfer_dispatch h ON h.id=l.dispatch_id
            JOIN md_product p ON p.id=l.product_id JOIN md_warehouse s ON s.id=l.source_id JOIN md_warehouse t ON t.id=l.target_id
            JOIN inv_transfer_scan_ticket k ON k.line_id=l.id AND k.target_id=l.target_id AND k.version=l.version
            WHERE l.state='DISPATCHED_IN_TRANSIT' AND k.account_id=? AND k.consumed_at IS NULL
              AND (?::text IS NULL OR k.expires_at>statement_timestamp())
              AND k.ticket_hash=coalesce(?,k.ticket_hash) AND p.enabled AND p.audit_status='AUDITED'
              AND s.enabled AND s.audit_status='AUDITED' AND t.enabled AND t.audit_status='AUDITED'
              AND (? OR l.target_id IN (%s)) AND (?='' OR h.bill_no=?)
            ORDER BY h.created_at,l.id
            """.formatted(MANAGED_WAREHOUSES),account(),hash,hash,admin,employee,billNo,billNo);
        // Distinguish an empty queue from a missing assignment without widening the ticket query.
        if(rows.isEmpty() && !admin) {
            var managed=managedWarehouses();
            if(!billNo.isEmpty() && db.queryForList("""
                SELECT l.target_id FROM inv_transfer_dispatch_line l JOIN inv_transfer_dispatch h ON h.id=l.dispatch_id
                JOIN inv_transfer_scan_ticket k ON k.line_id=l.id AND k.account_id=? AND k.consumed_at IS NULL
                WHERE h.bill_no=? AND l.state='DISPATCHED_IN_TRANSIT'
                """,UUID.class,account(),billNo).stream().anyMatch(target->!managed.contains(target)))
                throw new ResponseStatusException(FORBIDDEN,"仅目标仓授权仓管可签收");
        }
        return rows;
    }

    @TenantTransactional(readOnly=true)
    public JsonNode receipt(UUID requestId) {
        var found=db.queryForList("""
            SELECT subject,result::text AS result FROM inv_transfer_journal
            WHERE request_id=? AND actor=? AND action='RECEIVE'
            """,requestId,transferActor(RECEIVE));
        if(found.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"未找到签收回执");
        requireReceiver(load((UUID)found.getFirst().get("subject"),false).target);
        try { return json.readTree((String)found.getFirst().get("result")); }
        catch(java.io.IOException ex) { throw new IllegalStateException(ex); }
    }

    public JsonNode receive(UUID id,Receipt input) {
        return execute(input.requestId,RECEIVE,"RECEIVE",id,input,()->{
            var f=load(id,false);
            lockHeader(f.header);
            lockSource(f.header);
            var locked=load(id,true);
            current(f.equals(locked));
            requireReceiver(f.target);
            f.flying(input.version);
            var tickets=db.queryForList("""
                SELECT ticket_hash,ticket_token_enc FROM inv_transfer_scan_ticket
                WHERE line_id=? AND account_id=? AND target_id=? AND version=?
                  AND expires_at>clock_timestamp() AND consumed_at IS NULL FOR UPDATE
                """,id,account(),f.target,f.version);
            current(tickets.size()==1);
            var stored=tickets.getFirst();
            String hash=(String)stored.get("ticket_hash");
            checkTicket(hash,input.ticket);
            openTicket(id,f.version,(String)stored.get("ticket_token_enc"),hash);
            current(db.update("""
                UPDATE inv_transfer_scan_ticket SET consumed_at=clock_timestamp(),ticket_token_enc=NULL WHERE line_id=? AND account_id=?
                AND target_id=? AND version=? AND ticket_hash=? AND expires_at>clock_timestamp() AND consumed_at IS NULL
                """,id,account(),f.target,f.version,hash)==1);
            var data=new Command(input.requestId,null,null,null,f.header,f.source,f.target,AccountTimeZone.today(),
                "扫码签收",List.of(new Item(f.product,id,input.receivedQty,"",input.confirmShortage)));
            var bill=bills.save(TransferBills.Kind.IN,data,null,transferActor(RECEIVE));
            var response=arrive(bill,false,input.requestId);
            bills.status(bill,"AUDITED");
            response.put("billNo",bill.no());
            response.put("lineId",id);
            response.put("receivedQty",input.receivedQty.toPlainString());
            audit.logCurrent(OperationLogCommand.success("INVENTORY","TRANSFER_RECEIVE",
                "inv_transfer_dispatch_line",id,f.number,
                OperationLogCommand.state(OperationLogCommand.StateField.STATUS,f.state.name()),
                OperationLogCommand.state(OperationLogCommand.StateField.STATUS,response.get("state"),
                    OperationLogCommand.StateField.QUANTITY_DELTA,input.receivedQty,
                    OperationLogCommand.StateField.REQUEST_ID,input.requestId)));
            return response;
        });
    }

    private List<RelayKanban.Station> prepareArrival(Flight f,List<UUID> tasks) {
        var keys=new ArrayList<Stock>();
        keys.add(new Stock(f.product,f.target));
        return prepareArrival(f.target,tasks,keys);
    }

    private List<RelayKanban.Station> prepareArrival(UUID target,List<UUID> tasks,List<Stock> keys) {
        keys.addAll(db.query("""
            SELECT DISTINCT product_id FROM production_task_material_snapshot WHERE task_id=ANY(?::uuid[])
              AND issue_strategy='ISSUE' AND issue_warehouse_id=?
            """,(r,i)->new Stock(r.getObject(1,UUID.class),target),tasks.toArray(UUID[]::new),target));
        balances(keys);
        return relay.stations(null,tasks,target);
    }

    private void transition(Flight f,InTransitTransferPolicy result) {
        current(db.update("""
            UPDATE inv_transfer_dispatch_line SET state=?,received=?,version=version+1
            WHERE id=? AND state=? AND version=?
            """,result.state().name(),result.receivedQty(),f.id,f.state.name(),f.version)==1);
    }

    public JsonNode voidDraft(UUID header,Send input) {
        return execute(input.requestId,SEND,"VOID",header,input,()->{
            lockHeader(header);
            var ids=db.queryForList("SELECT id FROM inv_transfer_dispatch_line WHERE dispatch_id=? ORDER BY id FOR UPDATE",UUID.class,header);
            current(!ids.isEmpty() && Objects.equals(input.expectedVersion,0L));
            for(var id:ids) {
                var f=load(id,false);
                current(f.state==State.DRAFT && f.version==0);
                transition(f,f.policy().cancel());
            }
            return Map.of("dispatchId",header,"state",State.CANCELLED);
        });
    }

    @TenantTransactional(readOnly=true)
    public List<Map<String,Object>> dispatches(String billNo) {
        transferActor(SEND);
        return db.queryForList("""
            SELECT h.id AS "dispatchId",h.bill_no AS "billNo",l.id AS "lineId",l.version,l.state,
                p.code material,p.name,s.name source,t.name destination,l.qty::text AS "dispatchQty",
                l.received::text AS "receivedQty",k.expires_at<=statement_timestamp() AS expired
            FROM inv_transfer_dispatch h JOIN inv_transfer_dispatch_line l ON l.dispatch_id=h.id
            JOIN md_product p ON p.id=l.product_id JOIN md_warehouse s ON s.id=l.source_id
            JOIN md_warehouse t ON t.id=l.target_id
            LEFT JOIN inv_transfer_scan_ticket k ON k.line_id=l.id AND k.account_id=? AND k.consumed_at IS NULL
            WHERE (h.bill_no NOT LIKE 'DBCK%' OR l.state<>'CANCELLED') AND (?='' OR h.bill_no=?)
            ORDER BY h.created_at DESC,h.id,l.id LIMIT 500
            """,account(),billNo.strip(),billNo.strip());
    }

    @TenantTransactional(readOnly=true)
    public Map<String,Object> options(String keyword) {
        if(!bills.canCreate()) transferActor(SEND);
        return Map.of("warehouses",db.queryForList("""
            SELECT id,code,name FROM md_warehouse WHERE enabled AND audit_status='AUDITED' ORDER BY code
            """),"products",db.queryForList("""
            SELECT id,code,name,unit,spec FROM md_product WHERE enabled AND audit_status='AUDITED' AND is_inventory
            AND strpos(lower(code||' '||name),lower(?))>0 ORDER BY code LIMIT 100
            """,keyword.strip()));
    }

    public List<Map<String,Object>> manifest(UUID header) {
        transferActor(SEND);
        retireExpired(db);
        var rows = printable(db.queryForList("""
            SELECT h.bill_no AS "billNo",l.id AS "lineId",l.state,l.version,p.id AS "productId",p.code material,p.name,p.spec,p.unit,s.name source,
                (SELECT j.created_at FROM inv_transfer_journal j WHERE j.subject=h.id AND j.action IN ('DISPATCH','OUT_AUDIT')
                 ORDER BY j.created_at DESC LIMIT 1) AS "dispatchedAt",
                t.name destination,l.qty::text AS "dispatchQty",l.received::text AS "receivedQty",
                v.id AS "caseId",v.variance_pending::text AS "variancePending",k.ticket_token_enc AS encrypted,k.ticket_hash,k.expires_at AS "expiresAt"
            FROM inv_transfer_dispatch_line l JOIN inv_transfer_dispatch h ON h.id=l.dispatch_id
            JOIN md_product p ON p.id=l.product_id JOIN md_warehouse s ON s.id=l.source_id JOIN md_warehouse t ON t.id=l.target_id
            LEFT JOIN inv_transfer_variance_case v ON v.line_id=l.id
            LEFT JOIN inv_transfer_scan_ticket k ON k.line_id=l.id AND k.account_id=? AND k.consumed_at IS NULL
              AND k.expires_at>clock_timestamp() AND k.version=l.version AND k.target_id=l.target_id
            WHERE l.dispatch_id=? AND l.state<>'CANCELLED' ORDER BY l.id
            """,account(),header));
        for (var row : rows) row.put("dispatchDate",
            com.bld.erp.shared.application.AccountTimeZone.formatIfInstant(row.remove("dispatchedAt")).split(" ")[0]);
        return rows;
    }

    public List<Map<String,Object>> variances() {
        transferActor(MANAGE);
        return db.queryForList("""
            SELECT v.id,v.version,v.shortage::text,v.variance_pending::text AS "variancePending",v.lost::text,
                l.id AS "lineId",h.bill_no AS "billNo",p.code material,s.name source,t.name destination,
                l.qty::text AS "dispatchQty",l.received::text AS "receivedQty"
            FROM inv_transfer_variance_case v JOIN inv_transfer_dispatch_line l ON v.line_id=l.id
            JOIN inv_transfer_dispatch h ON h.id=l.dispatch_id JOIN md_product p ON p.id=l.product_id
            JOIN md_warehouse s ON s.id=l.source_id JOIN md_warehouse t ON t.id=l.target_id
            WHERE v.closed_at IS NULL ORDER BY h.created_at,l.id
            """);
    }

    public JsonNode cancel(UUID id,Cancel input) {
        return execute(input.requestId,SEND,"CANCEL",id,input,()->{
            lockHeader(load(id,false).header);
            var f=load(id,true);
            valid(input.returned);
            current(db.queryForList("SELECT id FROM inv_transfer_bill WHERE (id=? OR dispatch_id=?) AND status<>'DELETED'",f.header,f.header).isEmpty());
            var result=f.flying(input.version).cancel();
            current(db.update("UPDATE inv_transfer_scan_ticket SET consumed_at=now(),ticket_token_enc=NULL WHERE line_id=? AND consumed_at IS NULL",id)==1);
            balances(List.of(new Stock(f.product,f.source)));
            post(f,false,f.qty,"TRANSFER_DISPATCH_REVERSE",id);
            transition(f,result);
            return Map.of("state",result.state(),"lineId",id);
        });
    }

    public JsonNode resolve(UUID caseId,Resolution input) {
        return execute(input.requestId,MANAGE,"RESOLVE",caseId,input,()->{
            valid(input.kind!=null && (input.kind!=Kind.LOSS || input.reason!=null && !input.reason.isBlank()));
            var ids=db.queryForList("SELECT line_id FROM inv_transfer_variance_case WHERE id=?",UUID.class,caseId);
            current(ids.size()==1);
            var f=load(ids.getFirst(),false);
            new Line(f.id.toString(),f.code,f.from,f.to,input.qty);
            boolean arrival=input.kind==Kind.SUPPLEMENT;
            lockHeader(f.header);
            lockSource(f.header);
            var tasks=arrival?relay.lockTasks(f.product,f.target):List.<UUID>of();
            current(f.equals(load(f.id,true)) && (f.state==State.RECEIVED_WITH_VARIANCE || f.state==State.DISPATCHED_IN_TRANSIT));
            if(arrival) { transferActor(RECEIVE); requireKeeper(f.target); }
            var rows=db.queryForList("""
                UPDATE inv_transfer_variance_case SET variance_pending=variance_pending-?,version=version+1,
                  lost=lost+?,closed_at=CASE WHEN variance_pending=? THEN now() END
                WHERE id=? AND version=? AND variance_pending>=? AND closed_at IS NULL
                RETURNING variance_pending::text AS "variancePending",version,closed_at IS NOT NULL AS closed
                """,input.qty,input.kind==Kind.LOSS?input.qty:BigDecimal.ZERO,input.qty,caseId,input.version,input.qty);
            current(rows.size()==1);
            if(f.state==State.DISPATCHED_IN_TRANSIT) {
                var next=db.queryForObject("""
                    UPDATE inv_transfer_dispatch_line SET settled=settled+?,version=version+1,
                        state=CASE WHEN in_transit=? THEN 'RECEIVED_WITH_VARIANCE' ELSE state END
                    WHERE id=? AND in_transit>=? RETURNING in_transit
                    """,BigDecimal.class,input.qty,input.qty,f.id,input.qty);
                renew(f,next);
            }
            var loss=input.kind==Kind.LOSS ?
                com.bld.erp.inventory.application.TransferCosts.consume(db,f.id,input.qty,
                    Boolean.TRUE.equals(rows.getFirst().get("closed"))) : null;
            db.update("""
                INSERT INTO inv_transfer_variance_action(id,case_id,kind,qty,reason,actor,loss_amount,loss_known_amount,loss_unknown_qty)
                VALUES(?,?,?,?,?,?,?,?,?)
                """,input.requestId,caseId,input.kind.name(),input.qty,input.reason,transferActor(MANAGE),
                loss==null?null:loss.amount(),loss==null?null:loss.known(),loss==null?null:loss.unknown());
            if(arrival) {
                var before=prepareArrival(f,tasks);
                post(f,true,input.qty,"TRANSFER_SUPPLEMENT",input.requestId);
                relay.after(before,tasks,f.target,input.requestId);
            } else if(input.kind==Kind.RETURN) {
                balances(List.of(new Stock(f.product,f.source)));
                post(f,false,input.qty,"TRANSFER_RETURN",input.requestId);
            }
            return rows.getFirst();
        });
    }

    private void lockSource(UUID dispatch) {
        // Legacy production dispatches have no DBCK header. All writers share lockHeader.
        db.lockRows("SELECT id FROM inv_transfer_bill WHERE id=? FOR UPDATE",dispatch);
        db.lockRows("SELECT id FROM inv_transfer_dispatch_line WHERE dispatch_id=? ORDER BY id FOR UPDATE",dispatch);
    }

    private void renew(Flight f,BigDecimal remaining) {
        if(remaining.signum()==0) {
            db.update("UPDATE inv_transfer_scan_ticket SET consumed_at=now(),ticket_token_enc=NULL WHERE line_id=?",f.id);
        } else {
            var token=newToken();
            current(db.update("""
                UPDATE inv_transfer_scan_ticket SET consumed_at=NULL,version=?,ticket_token_enc=?,ticket_hash=?,
                    expires_at=clock_timestamp()+interval '7 days' WHERE line_id=? AND account_id=?
                """,f.version+1,cipher.sealTicket(token,f.id,f.version+1),digest(token),f.id,account())==1);
        }
    }

    private void outbound(Bill b,boolean reverse) {
        if(!reverse) {
            db.update("""
                INSERT INTO inv_transfer_dispatch(id,bill_no,actor)
                SELECT id,bill_no,actor FROM inv_transfer_bill WHERE id=? ON CONFLICT(id) DO NOTHING
                """,b.id());
            int added=db.update("""
                INSERT INTO inv_transfer_dispatch_line(dispatch_id,product_id,source_id,target_id,qty)
                SELECT b.id,i.product_id,b.source_id,b.target_id,i.qty
                FROM inv_transfer_bill b JOIN inv_transfer_item i ON i.bill_id=b.id AND i.revision=b.revision WHERE b.id=?
                """,b.id());
            current(added>0);
            ship(b.id(),null);
            return;
        }
        // A reversed receipt is retained for history and no longer occupies its dispatch.
        if(!db.queryForList("""
            SELECT r.id FROM inv_transfer_bill r WHERE r.dispatch_id=? AND
              (r.status='AUDITED' OR (r.status='DRAFT' AND NOT EXISTS (
                SELECT FROM inv_transfer_journal j WHERE j.subject=r.id AND j.action='IN_REVERSE_AUDIT')))
            ORDER BY r.id FOR UPDATE
            """,b.id()).isEmpty())
            throw new ResponseStatusException(CONFLICT,"请先反审已审核的调拨入库单或删除未审核的关联草稿");
        var lines=db.queryForList("""
            SELECT id FROM inv_transfer_dispatch_line WHERE dispatch_id=? AND state<>'CANCELLED'
              AND received=0 AND settled=0 ORDER BY id FOR UPDATE
            """,UUID.class,b.id()).stream().map(id->load(id,true)).toList();
        current(!lines.isEmpty() && lines.size()==bills.rows(b).size());
        balances(lines.stream().map(f->new Stock(f.product,f.source)).toList());
        for(var f:lines) {
            var cancelled=f.flying(f.version).cancel();
            renew(f,BigDecimal.ZERO);
            post(f,false,f.qty,"TRANSFER_DISPATCH_REVERSE",f.id);
            transition(f,cancelled);
        }
    }

    private void reversible(Bill b,Row row) {
        // A later replenishment cannot hide a consumption of the received lot.
        if(!db.queryForList("""
            SELECT 1 FROM inv_stock_txn original JOIN inv_stock_balance b USING(product_id,warehouse_id)
            WHERE original.source_bill_id=? AND original.source_bill_line_id=? AND original.txn_type='TRANSFER_RECEIVE'
              AND NOT EXISTS(SELECT FROM inv_stock_txn r WHERE r.reversal_of_txn_id=original.id)
              AND (b.qty_reserved>original.transfer_reserved_at_receipt OR EXISTS(
                SELECT FROM inv_stock_txn later
                WHERE later.product_id=original.product_id AND later.warehouse_id=original.warehouse_id
                  AND later.occurred_at>=original.occurred_at AND later.reversal_of_txn_id IS NULL
                  AND (later.qty_delta<0 OR later.posting_action='RESERVE' AND b.qty_reserved>0)
                  AND NOT EXISTS(SELECT FROM inv_stock_txn r WHERE r.reversal_of_txn_id=later.id)
              )) LIMIT 1
            """,b.id(),row.id()).isEmpty())
            throw new ResponseStatusException(CONFLICT,"调入库存已有后续消耗或预留，请先撤销下游单据");
    }

    private Map<String,Object> arrive(Bill b,boolean reverse,UUID request) {
        var response=new LinkedHashMap<String,Object>();
        var items=bills.rows(b);
        current(!items.isEmpty());
        var flights=items.stream().map(row->load(row.line(),true)).toList();
        var tasks=flights.stream().map(Flight::product).distinct().sorted()
            .flatMap(product->relay.lockTasks(product,b.target()).stream()).distinct().sorted().toList();
        var keys=new ArrayList<Stock>();
        for(var f:flights) keys.add(new Stock(f.product,b.target()));
        var before=prepareArrival(b.target(),tasks,keys);
        for(int i=0;i<items.size();i++) {
            var row=items.get(i);
            var f=flights.get(i);
            current(f.header.equals(b.dispatch()) && f.product.equals(row.product())
                && f.source.equals(b.source()) && f.target.equals(b.target()));
            if(reverse) {
                current(row.confirmShortage()==Boolean.TRUE.equals(db.queryForObject(
                    "SELECT short_confirmed FROM inv_transfer_dispatch_line WHERE id=?",Boolean.class,f.id)));
                if(!row.confirmShortage()) reversible(b,row);
                current(db.queryForList("""
                    SELECT 1 FROM inv_transfer_variance_case v JOIN inv_transfer_variance_action a ON a.case_id=v.id
                    WHERE v.line_id=?
                    """,f.id).isEmpty());
            } else current(f.state==State.DISPATCHED_IN_TRANSIT);
            var delta=reverse?row.qty().negate():row.qty();
            var changed=db.queryForList("""
                UPDATE inv_transfer_dispatch_line SET received=received+?,version=version+1,
                    short_confirmed=?,state=CASE WHEN ? THEN 'RECEIVED_WITH_VARIANCE'
                               WHEN received+?+settled<qty THEN 'DISPATCHED_IN_TRANSIT'
                               WHEN settled=0 THEN 'RECEIVED' ELSE 'RECEIVED_WITH_VARIANCE' END
                WHERE id=? AND version=? AND received+? BETWEEN 0 AND qty-settled
                  AND (? OR in_transit=?)
                RETURNING in_transit,received,state
                """,delta,!reverse && row.confirmShortage(),!reverse && row.confirmShortage(),delta,f.id,f.version,delta,reverse,row.due());
            current(changed.size()==1);
            var result=changed.getFirst();
            var remaining=(BigDecimal)result.get("in_transit");
            var received=(BigDecimal)result.get("received");
            if(!reverse && delta.signum()>0 && remaining.signum()>0) {
                // Both desk and mobile receipts rotate the same ticket in this transaction.
                db.update("""
                    INSERT INTO inv_transfer_journal(request_id,actor,action,subject,payload,result)
                    SELECT gen_random_uuid(),?,'PARTIAL_RECEIPT_TICKET',line_id,
                        jsonb_build_object('hash',ticket_hash,'account',account_id,'target',target_id,
                                           'version',version,'receipt',?::uuid),'{}'::jsonb
                    FROM inv_transfer_scan_ticket
                    WHERE line_id=? AND account_id=? AND target_id=? AND version=? AND expires_at>statement_timestamp()
                    """,transferActor(RECEIVE),request,f.id,account(),f.target,f.version);
            }
            renew(f,remaining);
            if(!row.confirmShortage()) pipeline.post(PostingContext.inventory(InventoryPostingCommand.document(f.code,f.to,delta,
                reverse?"TRANSFER_RECEIVE_REVERSE":"TRANSFER_RECEIVE","IN_TRANSIT_TRANSFER",b.id(),row.id(),
                b.no(),b.date(),reverse?PostingAction.REVERSE:PostingAction.AUDIT)));
            // A confirmed zero closes the ticket, while the entire shortage goes to variance handling.
            if(row.confirmShortage() && !reverse) remaining=row.due();
            response.put("state",result.get("state"));
            response.put("variancePending",remaining.toPlainString());
            if(remaining.signum()>0 && (received.signum()>0 || row.confirmShortage() && !reverse)) {
                UUID caseId=db.queryForObject("""
                    INSERT INTO inv_transfer_variance_case AS v(line_id,shortage,variance_pending) VALUES(?,?,?)
                    ON CONFLICT(line_id) DO UPDATE SET variance_pending=excluded.variance_pending,
                      shortage=greatest(v.shortage,excluded.shortage),version=v.version+1,closed_at=NULL
                    RETURNING id
                    """,UUID.class,f.id,remaining,remaining);
                response.put("caseId",caseId);
                if(!reverse) events.enqueue("TRANSFER_SHORT",f.id,"short/"+f.id+"/"+f.version,
                    Map.of("source",f.source,"lineId",f.id,"caseId",caseId,"dispatchQty",f.qty,"receivedQty",received,
                        "shortage",remaining,"difference",remaining.negate(),"message",f.number+" · "+f.code+" 剩余待收 "+remaining));
            } else db.update("""
                UPDATE inv_transfer_variance_case SET variance_pending=0,closed_at=now(),version=version+1
                WHERE line_id=? AND closed_at IS NULL
                """,f.id);
        }
        if(!reverse) relay.after(before,tasks,b.target(),request);
        return response;
    }

    public JsonNode command(TransferBills.Kind kind,Action action,Command input) {
        var permission=TransferBills.permission(kind,action);
        boolean in=kind==TransferBills.Kind.IN;
        valid(in==(input.dispatchId()!=null) && (input.id()!=null || action==Action.SAVE));
        if(!in) transferActor(TransferBills.READ);
        if(in) {
            valid(input.targetId()!=null);
            requireReceiver(input.targetId());
            if(action==Action.REVERSE_AUDIT) transferActor(TransferBills.REVERSE);
            if(action==Action.DELETE_DRAFT) transferActor(TransferBills.DELETE);
        }
        var subject=input.id()==null?input.requestId():input.id();
        return execute(input.requestId(),permission,kind+"_"+action,subject,input,()->{
            var actor=transferActor(permission);
            UUID source=in?input.dispatchId():input.id();
            if(source!=null) {
                lockHeader(source);
                lockSource(source);
            }
            Bill b=input.id()==null?null:bills.lock(kind,input,action,actor);
            if(in && b!=null) current(b.target().equals(input.targetId()));
            switch(action) {
                case LOCK -> {
                    valid(input.lease()!=null);
                    bills.lease(b,actor,input.lease());
                }
                case RELEASE -> bills.lease(b,null,null);
                case SAVE -> b=bills.save(kind,input,b,actor);
                case DELETE_DRAFT -> bills.deleteDraft(b);
                case AUDIT,REVERSE_AUDIT -> {
                    boolean reverse=action==Action.REVERSE_AUDIT;
                    if(in) arrive(b,reverse,input.requestId());
                    else outbound(b,reverse);
                    bills.status(b,reverse?"DRAFT":"AUDITED");
                }
                case PRINT -> bills.printed(b,input.requestId(),actor);
            }
            if(action!=Action.LOCK && action!=Action.RELEASE)
                audit.logCurrent(OperationLogCommand.success("INVENTORY",action.name(),
                    "inv_transfer_bill",b.id(),b.no(),null,
                    OperationLogCommand.state(OperationLogCommand.StateField.REQUEST_ID,input.requestId())));
            return Map.of("id",b.id(),"billNo",b.no());
        });
    }

    private UUID[] targets() {
        return transferAdministrator()?null:managedWarehouses().toArray(UUID[]::new);
    }

    @TenantTransactional(readOnly=true)
    public Object documents(TransferBills.Kind kind,UUID id,String keyword) {
        boolean in=kind==TransferBills.Kind.IN;
        transferActor(in?RECEIVE:TransferBills.READ);
        var list=bills.list(kind,id,in?targets():null,keyword);
        if(id==null) return list;
        current(list.size()==1);
        var header=list.getFirst();
        header.put("lines",bills.detail(id));
        return header;
    }

    @TenantTransactional(readOnly=true)
    public Object sources(UUID dispatch) {
        transferActor(RECEIVE);
        UUID[] allowed=targets();
        return db.queryForList("""
            SELECT h.id AS "dispatchId",h.bill_no AS "sourceNo",s.name source,t.name destination,
                l.source_id AS "sourceId",l.target_id AS "targetId",l.id AS "lineId",l.product_id AS "productId",
                p.code,p.name,p.unit,p.spec,l.in_transit::text due
            FROM inv_transfer_dispatch h JOIN inv_transfer_dispatch_line l ON h.id=l.dispatch_id
            JOIN md_product p ON p.id=l.product_id JOIN md_warehouse s ON s.id=l.source_id JOIN md_warehouse t ON t.id=l.target_id
            WHERE l.state='DISPATCHED_IN_TRANSIT' AND h.id=coalesce(?::uuid,h.id)
                AND p.enabled AND p.is_inventory AND p.audit_status='AUDITED'
                AND s.enabled AND t.enabled AND s.audit_status='AUDITED' AND t.audit_status='AUDITED'
                AND (?::uuid[] IS NULL OR l.target_id=ANY(?::uuid[]))
            ORDER BY h.created_at DESC,h.id,l.source_id,l.target_id,l.id
            """,dispatch,allowed,allowed);
    }

    @TenantTransactional(readOnly=true)
    public Object defaults(TransferBills.Kind kind) {
        transferActor(kind==TransferBills.Kind.IN?RECEIVE:TransferBills.READ);
        return Map.of("today",AccountTimeZone.today().toString(),"maker",bills.maker());
    }

    @TenantTransactional(readOnly=true)
    public Object available(UUID warehouse,UUID[] products) {
        transferActor(TransferBills.CREATE);
        valid(products!=null && products.length<=500);
        return db.queryForList("""
            SELECT product_id AS id,qty_available::text AS available FROM inv_stock_balance
            WHERE warehouse_id=? AND product_id=ANY(?::uuid[])
            """,warehouse,products);
    }
}
