package com.bld.erp.inventory.planttransfer;

import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.bld.erp.shared.application.DocumentDateGuard;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.inventory.planttransfer.TransitService.*;
import static com.bld.erp.system.security.CurrentSessionService.*;
import static org.springframework.http.HttpStatus.*;

/** Stored bill revisions are append-only. Dispatch lines and stock transactions retain their original keys. */
@Component
public class TransferBills {
    public static final String READ="inventory.stock_transfer.read", CREATE="inventory.stock_transfer.create",
        REVERSE="inventory.stock_transfer.reverse", DELETE="inventory.stock_transfer.delete";
    public enum Kind { OUT, IN }
    public enum Action { SAVE, LOCK, RELEASE, DELETE_DRAFT, AUDIT, REVERSE_AUDIT, PRINT }
    public record Item(UUID productId,UUID lineId,
        @JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal qty,String remark,boolean confirmShortage) {}
    public record Command(UUID requestId,UUID id,Long expectedVersion,UUID lease,UUID dispatchId,
                          UUID sourceId,UUID targetId,LocalDate billDate,String remark,List<Item> lines) {}
    record Bill(UUID id,String no,LocalDate date,UUID dispatch,UUID source,UUID target,String status,long version) {}
    record Row(UUID id,UUID product,UUID line,BigDecimal qty,BigDecimal due,boolean confirmShortage) {}

    private final TenantJdbc db;
    private final DocumentDateGuard dates;
    private final CurrentSessionService session;
    private final com.bld.erp.system.security.CurrentPermissionService access;
    TransferBills(TenantJdbc db,DocumentDateGuard dates,CurrentSessionService session,com.bld.erp.system.security.CurrentPermissionService access) {
        this.db=db;
        this.dates=dates;
        this.session=session;
        this.access=access;
    }

    boolean canCreate() { return access.hasPermission(CREATE); }

    String maker() { return session.currentDisplayName(); }

    public static String permission(Kind kind,Action action) {
        if(kind==Kind.IN) return RECEIVE;
        return switch(action) {
            case SAVE,LOCK,RELEASE -> CREATE;
            case AUDIT -> SEND;
            case DELETE_DRAFT -> DELETE;
            case REVERSE_AUDIT -> REVERSE;
            case PRINT -> READ;
        };
    }

    static void checkRemaining(BigDecimal actual,BigDecimal remaining) {
        checkRemaining(actual,remaining,false);
    }

    static void checkRemaining(BigDecimal actual,BigDecimal remaining,boolean confirmed) {
        valid(actual!=null && (confirmed ? actual.signum()==0 && actual.scale()<=4 : actual.signum()>0));
        if(remaining==null || remaining.signum()<=0 || remaining.compareTo(actual)<0)
            throw new ResponseStatusException(CONFLICT,"实收超过源单剩余在途量，请重新选源");
    }

    private static String note(String text) {
        valid(text==null || text.length()<=1000);
        return text==null?"":text.strip();
    }

    Bill lock(Kind kind,Command c,Action action,UUID actor) {
        var list=db.query("""
            SELECT b.*,coalesce(expires_at>clock_timestamp(),false) held,
                EXISTS(SELECT FROM inv_transfer_journal j WHERE j.subject=b.id AND j.action='IN_REVERSE_AUDIT') archived
            FROM inv_transfer_bill b
            WHERE id=? AND kind=? AND status<>'DELETED' AND dispatch_id IS NOT DISTINCT FROM ?::uuid FOR UPDATE
            """,(r,n)->{
                if(kind==Kind.IN && r.getBoolean("archived")
                    && (action==Action.LOCK || action==Action.SAVE || action==Action.AUDIT))
                    throw new ResponseStatusException(CONFLICT,"该调拨入库单已反审留痕，请另建新调拨入库单");
                boolean owner=actor.equals(r.getObject("editor")) && Objects.equals(c.lease,r.getObject("lease"));
                boolean held=r.getBoolean("held");
                if(action!=Action.PRINT && held && !owner)
                    throw new ResponseStatusException(CONFLICT,"单据由其他窗口编辑中");
                // An expired, unreplaced lease may still save under the header version fence.
                if(action==Action.SAVE || action==Action.RELEASE) current(owner);
                return new Bill(c.id,r.getString("bill_no"),r.getObject("bill_date",LocalDate.class),c.dispatchId,
                    r.getObject("source_id",UUID.class),r.getObject("target_id",UUID.class),r.getString("status"),r.getLong("version"));
            },c.id,kind.name(),c.dispatchId);
        current(list.size()==1);
        var b=list.getFirst();
        current(Objects.equals(c.expectedVersion,b.version));
        boolean audited=action==Action.REVERSE_AUDIT || action==Action.PRINT;
        current(b.status.equals(audited?"AUDITED":"DRAFT"));
        return b;
    }

    void lease(Bill b,UUID actor,UUID token) {
        db.update("""
            UPDATE inv_transfer_bill SET editor=?,lease=?,
                expires_at=CASE WHEN ?::uuid IS NOT NULL THEN clock_timestamp()+interval '30 minutes' END WHERE id=?
            """,actor,token,token,b.id);
    }

    void deleteDraft(Bill b) {
        // A zero receipt leaves no movement. Its audit is still immutable, including mobile receipts.
        if(Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM inv_stock_txn WHERE source_bill_id=?)
                OR EXISTS(SELECT FROM inv_transfer_dispatch_line WHERE dispatch_id=?)
                OR EXISTS(SELECT FROM inv_transfer_journal WHERE
                    (subject=? AND action IN ('IN_AUDIT','IN_REVERSE_AUDIT','OUT_AUDIT'))
                    OR (action='RECEIVE' AND result->>'billNo'=?))
            """,Boolean.class,b.id,b.id,b.id,b.no)))
            throw new ResponseStatusException(CONFLICT,"单据已有审核记录，不能删除");
        status(b,"DELETED");
    }

    void status(Bill b,String next) {
        current(db.update("""
            UPDATE inv_transfer_bill SET status=?,version=version+1,editor=NULL,lease=NULL,expires_at=NULL
            WHERE id=? AND version=?
            """,next,b.id,b.version)==1);
    }

    Bill save(Kind kind,Command c,Bill old,UUID actor) {
        boolean in=kind==Kind.IN;
        valid(c.billDate!=null && c.sourceId!=null && c.targetId!=null && !c.sourceId.equals(c.targetId)
            && (c.dispatchId!=null)==in && c.lines!=null && !c.lines.isEmpty() && c.lines.size()<=500);
        dates.check("inv_transfer_bill",old==null?null:old.no,c.billDate);
        current(db.queryForList("""
            SELECT id FROM md_warehouse WHERE id IN (?,?) AND enabled AND audit_status='AUDITED' ORDER BY id FOR SHARE
            """,c.sourceId,c.targetId).size()==2);
        if(in && old!=null) valid(old.source.equals(c.sourceId) && old.target.equals(c.targetId));
        UUID id=old==null?UUID.randomUUID():old.id;
        String no=old==null?(in?"DBRK":"DBCK")+db.queryForObject("SELECT nextval('inv_transfer_no')",Long.class):old.no;
        if(old==null) {
            valid(c.expectedVersion==null);
            db.update("""
                INSERT INTO inv_transfer_bill(id,kind,bill_no,bill_date,dispatch_id,source_id,target_id,actor,maker,remark)
                VALUES(?,?,?,?,?,?,?,?,?,?)
                """,id,kind.name(),no,c.billDate,c.dispatchId,c.sourceId,c.targetId,actor,session.currentDisplayName(),note(c.remark));
        } else {
            current(db.update("""
                UPDATE inv_transfer_bill SET source_id=?,target_id=?,bill_date=?,remark=?,revision=revision+1,
                    version=version+1,editor=NULL,lease=NULL,expires_at=NULL WHERE id=? AND version=?
                """,c.sourceId,c.targetId,c.billDate,note(c.remark),id,old.version)==1);
        }
        int index=0;
        var seen=new HashSet<UUID>();
        for(var item:c.lines) {
            valid(item!=null && item.productId!=null && (item.lineId!=null)==in && (!in || seen.add(item.lineId)));
            valid(in || !item.confirmShortage);
            if(!item.confirmShortage) new InTransitTransferPolicy.Line(id.toString(),item.productId.toString(),c.sourceId.toString(),c.targetId.toString(),item.qty);
            BigDecimal due=null;
            if(in) {
                var remaining=db.queryForList("""
                    SELECT in_transit FROM inv_transfer_dispatch_line WHERE id=? AND dispatch_id=? AND product_id=?
                    AND source_id=? AND target_id=? AND state='DISPATCHED_IN_TRANSIT' FOR UPDATE
                    """,BigDecimal.class,item.lineId,c.dispatchId,item.productId,c.sourceId,c.targetId);
                current(remaining.size()==1);
                due=remaining.getFirst();
                checkRemaining(item.qty,due,item.confirmShortage);
            }
            current(db.update("""
                INSERT INTO inv_transfer_item(bill_id,revision,line_no,dispatch_line_id,product_id,code,name,spec,unit,qty,due,remark,confirm_shortage)
                SELECT b.id,b.revision,?,?,p.id,p.code,p.name,p.spec,p.unit,?,?,?,?
                FROM inv_transfer_bill b,md_product p WHERE b.id=? AND p.id=? AND p.enabled AND p.is_inventory AND p.audit_status='AUDITED'
                """,++index,item.lineId,item.qty,due,note(item.remark),item.confirmShortage,id,item.productId)==1);
        }
        return new Bill(id,no,c.billDate,c.dispatchId,c.sourceId,c.targetId,"DRAFT",old==null?0:old.version+1);
    }

    List<Row> rows(Bill bill) {
        return db.query("""
            SELECT i.* FROM inv_transfer_item i JOIN inv_transfer_bill b ON b.id=i.bill_id AND b.revision=i.revision
            WHERE b.id=? ORDER BY i.line_no
            """,(r,n)->new Row(r.getObject("id",UUID.class),r.getObject("product_id",UUID.class),
                r.getObject("dispatch_line_id",UUID.class),r.getBigDecimal("qty"),r.getBigDecimal("due"),r.getBoolean("confirm_shortage")),bill.id);
    }

    void printed(Bill b,UUID request,UUID actor) {
        current(db.update("""
            INSERT INTO document_print_event(document_type,document_id,request_id,request_digest)
            VALUES(?,?,?,?) ON CONFLICT DO NOTHING
            """,b.dispatch==null?"transfer-out":"transfer-in",b.id,request,actor+"/"+b.version)==1);
    }

    List<Map<String,Object>> list(Kind kind,UUID id,UUID[] allowed,String[] terms) {
        return db.queryForList("""
            SELECT b.id,b.bill_no AS "billNo",b.bill_date::text AS "billDate",b.status,b.version,
                b.source_id AS "sourceId",b.target_id AS "targetId",b.maker,b.remark,s.name source,t.name destination,
                b.kind='IN' AND b.status='DRAFT' AND EXISTS(
                    SELECT FROM inv_transfer_journal j WHERE j.subject=b.id AND j.action='IN_REVERSE_AUDIT') AS archived,
                b.dispatch_id AS "dispatchId",h.bill_no AS "sourceNo",
                (SELECT count(*) FROM document_print_event WHERE document_id=b.id AND document_type=
                    CASE b.kind WHEN 'IN' THEN 'transfer-in' ELSE 'transfer-out' END) AS "printCount",
                CASE WHEN b.kind='OUT' AND b.status='AUDITED' THEN
                (SELECT CASE WHEN sum(in_transit)=0 AND bool_or(short_confirmed AND EXISTS(
                    SELECT FROM inv_transfer_variance_case v WHERE v.line_id=l.id AND v.closed_at IS NULL)) THEN '差异待处理'
                    WHEN sum(in_transit)=0 AND bool_or(settled>0 OR short_confirmed) THEN '差异已结 / 已关闭'
                    WHEN sum(in_transit)=0 THEN '已收齐 / 已关闭'
                    WHEN sum(received+settled)>0 THEN '部分收货' ELSE '在途' END
                 FROM inv_transfer_dispatch_line l WHERE dispatch_id=b.id AND state<>'CANCELLED') END AS progress
            FROM inv_transfer_bill b JOIN md_warehouse s ON s.id=b.source_id JOIN md_warehouse t ON t.id=b.target_id
            LEFT JOIN inv_transfer_dispatch h ON h.id=b.dispatch_id
            WHERE b.kind=? AND b.status<>'DELETED' AND b.id=coalesce(?::uuid,b.id)
              AND (?::uuid[] IS NULL OR b.target_id=ANY(?::uuid[]))
              AND NOT EXISTS (SELECT FROM unnest(?::text[]) AS search(term)
                WHERE strpos(lower(concat_ws(' ',b.bill_no,h.bill_no,s.name,t.name,b.maker,b.remark)),lower(search.term))=0)
            ORDER BY b.created_at DESC,b.id LIMIT 500
            """,kind.name(),id,allowed,allowed,terms);
    }

    List<Map<String,Object>> detail(UUID id) {
        return db.queryForList("""
            SELECT i.product_id AS "productId",i.dispatch_line_id AS "lineId",i.code,i.name,i.spec,i.unit,
                i.qty::text qty,i.remark,i.confirm_shortage AS "confirmShortage",CASE WHEN b.kind='OUT' THEN coalesce(a.qty_available,0)::text END available,
                (CASE WHEN b.status='DRAFT' AND NOT EXISTS(
                    SELECT FROM inv_transfer_journal j WHERE j.subject=b.id AND j.action='IN_REVERSE_AUDIT')
                    THEN l.in_transit ELSE i.due END)::text due
            FROM inv_transfer_bill b JOIN inv_transfer_item i ON i.bill_id=b.id AND i.revision=b.revision
            LEFT JOIN inv_stock_balance a ON a.product_id=i.product_id AND a.warehouse_id=b.source_id
            LEFT JOIN inv_transfer_dispatch_line l ON l.id=i.dispatch_line_id
            WHERE b.id=? ORDER BY i.line_no
            """,id);
    }
}
