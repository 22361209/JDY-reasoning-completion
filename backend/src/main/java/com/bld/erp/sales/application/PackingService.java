package com.bld.erp.sales.application;

import java.math.BigDecimal;
import java.util.*;
import org.springframework.stereotype.Service;
import com.bld.erp.inventory.application.NoticeReservation;
import com.bld.erp.shared.application.DocumentLockService;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.bld.erp.system.security.CurrentSessionService;
import com.bld.erp.system.tenant.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import static com.bld.erp.sales.application.SalesFulfillment.*;
import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.*;
import static com.bld.erp.shared.application.PurchaseWriteCoordinator.conflict;

@Service
public class PackingService {
    private final TenantJdbc db;
    private final CurrentSessionService user;
    private final DocumentLockService locks;
    private final ObjectMapper json;

    private final TransactionTemplate transaction;

    public PackingService(@Qualifier("tenantTransactionManager") PlatformTransactionManager manager, TenantJdbc db, CurrentSessionService user, DocumentLockService locks,ObjectMapper json) {
        this.transaction=new TransactionTemplate(manager);
        this.db=db;
        this.user=user;
        this.locks=locks;
        this.json=json;
    }

    public record Recipient(UUID id, String name) {}

    public List<Recipient> recipients() {
        return user.accountRecipients(TenantContext.requireTenant().accountSetId()).stream()
            .filter(r -> Arrays.asList(r.get("rights").toString().split(",")).contains("sales.out.read"))
            .map(r -> new Recipient((UUID) r.get("id"), String.valueOf(r.get("display_name"))))
            .toList();
    }

    public enum ShortPack { SHORT_RELEASE_TO_ORDER, KEEP_PICKING }
    public record Request(UUID requestId,Long expectedVersion,UUID noticeLineId,boolean packAll,
                          @JsonDeserialize(using=DecimalLiteral.class) BigDecimal packedQty,int cartonCount,String shippingMark,ShortPack shortResolution,UUID remindUserId) {}

    // Shared by the notice list and its detail/receipt. Keep one aggregate per document.
    public static final String PROGRESS_SQL = """
        SELECT n.id, n.bill_no, n.version,
          CASE WHEN n.status<>'AUDITED' THEN '待打包'
            WHEN sum(d.picking_qty+d.packed_qty)=0 THEN '已完结'
            WHEN sum(d.qty-d.released_qty-d.picking_qty-d.packed_qty)>0 THEN '部分出库·余货待发'
            WHEN sum(d.picking_qty)=0 THEN '已包齐·可约物流'
            WHEN sum(d.packed_qty)>0 THEN '打包中' ELSE '待打包' END AS "packingStatus",
          coalesce(sum(d.carton_count),0) AS "totalCartons",
          coalesce(sum(d.picking_qty),0) AS "pickingQty",coalesce(sum(d.packed_qty),0) AS "packedQty"
        FROM delivery_notice n LEFT JOIN delivery_notice_line d ON d.bill_id=n.id GROUP BY n.id
        """;

    static Map<String,Object> state(TenantJdbc db,String no) {
        return db.queryForMap("""
            SELECT "packingStatus","totalCartons","pickingQty","packedQty",version
            FROM (%s) progress WHERE bill_no=?
            """.formatted(PROGRESS_SQL),no);
    }

    public Map<String,Object> report(String no,Request request) {
        if (request.requestId()==null || request.expectedVersion()==null || request.cartonCount()<=0
            || request.shippingMark()!=null && request.shippingMark().length()>500
            || request.packAll() && (request.noticeLineId()!=null || request.packedQty()!=null)
            || !request.packAll() && (request.noticeLineId()==null || request.packedQty()==null)) throw conflict("请核对打包请求、版本、箱数和唛头");
        var actor=UUID.fromString(user.currentUserId());
        if (!request.packAll()) exactQuantity(request.packedQty());
        locks.assertWritable("deliveryNotice",no);
        var allowed=request.remindUserId()==null || recipients().stream().anyMatch(r -> request.remindUserId().equals(r.id()));
        return transaction.execute(status -> post(no,request,actor,allowed));
    }

    private Map<String,Object> post(String no,Request request,UUID actor,boolean allowed) {
        var service=new SalesFulfillment(db);
        service.enter();
        var payload=json.valueToTree(request).toString();
        var existing=db.queryForList("""
            SELECT r.result::text FROM sales_packing_report r JOIN delivery_notice n ON n.id=r.bill_id
            WHERE request_id=? AND n.bill_no=? AND actor_id=? AND payload=?::jsonb
            """,String.class,request.requestId(),no,actor,payload);
        if (!existing.isEmpty()) {
            try { return json.readValue(existing.getFirst(),new com.fasterxml.jackson.core.type.TypeReference<>() {}); }
            catch (java.io.IOException e) { throw conflict("打包回执异常"); }
        }
        if (!db.queryForList("SELECT 1 FROM sales_packing_report WHERE request_id=?",request.requestId()).isEmpty())
            throw conflict("打包请求键已使用");
        var rows=service.noticeRows(no);
        var first=rows.getFirst();
        if (!request.expectedVersion().equals(first.get("notice_version"))) throw conflict("发货通知已变化，请刷新");
        service.lockBalances(rows);
        boolean shortPack=false;
        int count=0;
        for (var row:rows) {
            if (!request.packAll() && !request.noticeLineId().equals(row.get("id"))) continue;
            var available=q(row,"picking_qty");
            if (available.signum()==0) continue;
            var quantity=request.packAll()?available:request.packedQty();
            var key=line(row);
            try {
                var result=pack(service.stock(key),key,new PackingReport(quantity,request.cartonCount(),request.shippingMark(),request.remindUserId()));
                var allocation=result.stock().allocations().get(key.noticeLineId());
                var left=allocation.picking();
                shortPack=left.signum()>0;
                if (shortPack!=(request.shortResolution()!=null)) throw conflict("短包必须选择释放或继续凑货，包齐无需选择");
                boolean release=request.shortResolution()==ShortPack.SHORT_RELEASE_TO_ORDER;
                if (release) NoticeReservation.adjust(db,key.noticeLineId(),left.negate());
                // A whole-document carton total belongs to the batch. Count it once across its rows.
                db.update("""
                    UPDATE delivery_notice_line SET picking_qty=?,packed_qty=?,carton_count=carton_count+?,
                      shipping_mark=?,released_qty=released_qty+?,
                      short_close_mode=CASE WHEN ? THEN 'SHORT_RELEASE_TO_ORDER' ELSE short_close_mode END WHERE id=?
                    """,release?BigDecimal.ZERO:left,allocation.packed(),count++==0?request.cartonCount():0,
                    result.report().mark(),release?left:BigDecimal.ZERO,release,key.noticeLineId());
            } catch (IllegalArgumentException e) { throw conflict(e.getMessage()); }
        }
        if (count==0) throw conflict("没有匹配的待打包行");
        if (db.update("UPDATE delivery_notice SET version=version+1,updated_at=now() WHERE id=? AND version=?",
                first.get("bill_id"),request.expectedVersion())!=1) throw conflict("通知已变化");
        var result=state(db,no);
        result.put("requestId",request.requestId().toString());
        db.update("INSERT INTO sales_packing_report(request_id,bill_id,actor_id,payload,result) VALUES(?,?,?,?::jsonb,?::jsonb)",
            request.requestId(),first.get("bill_id"),actor,payload,json.valueToTree(result).toString());
        var recipients=new LinkedHashSet<UUID>();
        if ((shortPack || "已包齐·可约物流".equals(result.get("packingStatus"))) && first.get("created_by")!=null)
            recipients.add(id(first,"created_by"));
        if (request.remindUserId()!=null) {
            if (!allowed)
                throw conflict("提醒接收人无本账套发货通知权限");
            recipients.add(request.remindUserId());
        }
        for (var recipient:recipients) {
            db.update("""
                INSERT INTO collab_event(kind,source_type,source_id,source_version,event_key,affected_keys)
                VALUES(?,'delivery_notice',?,?,?,jsonb_build_object('recipient',?::uuid,'cartons',?::bigint,'billNo',?::text))
                ON CONFLICT(event_key) DO NOTHING
                """,shortPack?"SALES_SHORT_PACK":"SALES_BOOKING",first.get("bill_id"),result.get("version"),
                "pack/"+request.requestId()+"/"+recipient,recipient,result.get("totalCartons"),no);
        }
        if (!recipients.isEmpty()) db.queryForList("SELECT set_config('erp.collaboration','pending',true)");
        return result;
    }
}
