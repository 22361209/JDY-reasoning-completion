package com.bld.erp.sales.application;

import com.bld.erp.inventory.application.NoticeReservation;
import com.bld.erp.sales.lean3doc.*;
import com.bld.erp.shared.application.PurchaseWriteCoordinator;
import com.bld.erp.system.tenant.TenantContext;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.*;

import static com.bld.erp.sales.lean3doc.ConsolidationPolicy.*;
import static com.bld.erp.sales.lean3doc.AllocationStageCalculator.*;
import static com.bld.erp.sales.lean3doc.ShortShipAndReturnPolicy.*;
import static com.bld.erp.shared.application.PurchaseWriteCoordinator.conflict;
import static java.math.BigDecimal.ZERO;

/** Runs inside the document transaction, after taking the shared trade graph lock. */
public final class SalesFulfillment {
    private final TenantJdbc db;
    public SalesFulfillment(TenantJdbc db) { this.db=db; }

    static BigDecimal q(Map<String,Object> row,String field) { return (BigDecimal)row.get(field); }
    static UUID id(Map<String,Object> row,String field) { return (UUID)row.get(field); }

    static void exactQuantity(BigDecimal quantity) {
        if (quantity==null || quantity.stripTrailingZeros().scale()>4 || quantity.abs().compareTo(BigDecimal.TEN.pow(14))>=0)
            throw conflict("销售数量最多十四位整数、四位小数");
    }

    public void protectOrder(String no) {
        if (Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT FROM delivery_notice_line d JOIN delivery_notice n ON n.id=d.bill_id
              WHERE n.status<>'VOID' AND (d.source_order_no=? OR d.source_order_id=(SELECT id FROM sales_order WHERE bill_no=?)))
            OR EXISTS(SELECT FROM sales_out_line s JOIN sales_out h ON h.id=s.bill_id
              WHERE h.status<>'VOID' AND s.legacy_direct AND s.source_order_no=?)
            """,Boolean.class,no,no,no))) throw conflict("销售订单已有非作废发货通知（含草稿）或历史直出，不能修改、删除或反审核");
    }

    private static final String SOURCE = """
        SELECT d.*,n.bill_no,n.created_by,n.version AS notice_version,o.customer_id,o.currency,
          l.qty AS ordered,l.shipped_qty,l.reship_qty,l.closed_short_qty,l.product_id AS ordered_product,
          l.original_unit_price AS locked_price,l.tax_rate AS locked_tax,l.tax_included AS included,
          (SELECT coalesce(sum(x.picking_qty+x.packed_qty),0) FROM delivery_notice_line x
           WHERE x.source_order_line_id=l.id) AS reserved
        FROM delivery_notice n JOIN delivery_notice_line d ON d.bill_id=n.id
        JOIN sales_order o ON o.id=d.source_order_id AND o.bill_no=d.source_order_no
        JOIN sales_order_line l ON l.order_id=o.id AND l.id=d.source_order_line_id AND l.line_no=d.source_line_no
        WHERE o.status='AUDITED' AND o.customer_id=n.customer_id AND o.currency=n.currency
          AND o.exchange_rate=n.exchange_rate AND l.product_id=d.product_id AND NOT l.line_closed
          AND o.fx_status='KNOWN' AND n.fx_status='KNOWN' AND l.fx_status='KNOWN' AND d.fx_status='KNOWN'
          AND l.original_unit_price IS NOT NULL AND l.tax_rate IS NOT NULL
          AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL' AND o.frozen_status='NORMAL'
          AND (d.original_unit_price,d.tax_rate,d.tax_included,d.currency_code,d.exchange_rate,d.product_unit_snapshot)
            IS NOT DISTINCT FROM
              (l.original_unit_price,l.tax_rate,l.tax_included,l.currency_code,l.exchange_rate,l.product_unit_snapshot)
          AND d.line_frozen_status='NORMAL' AND n.frozen_status='NORMAL'
        """;
    private static final String LOCK = " ORDER BY o.id,l.id,n.id,d.id FOR UPDATE OF o,l,n,d";

    List<Map<String,Object>> noticeRows(String no) {
        var rows=db.queryForList(SOURCE+" AND n.bill_no=? AND n.status='AUDITED' AND n.close_status='OPEN' AND o.close_status='OPEN' AND d.picking_qty>0"+LOCK,no);
        if (rows.isEmpty() || rows.size()!=db.queryForObject("""
            SELECT count(*) FROM delivery_notice_line d JOIN delivery_notice n ON n.id=d.bill_id
            WHERE n.bill_no=? AND d.picking_qty>0
            """,Integer.class,no)) throw conflict("待拣来源已失效，请核对通知和订单行");
        return rows;
    }

    private void checkCount(String no,int count,boolean out) {
        var sql=out ? "SELECT count(*) FROM sales_out_line l JOIN sales_out h ON h.id=l.bill_id WHERE h.bill_no=?"
                    : "SELECT count(*) FROM delivery_notice_line l JOIN delivery_notice h ON h.id=l.bill_id WHERE h.bill_no=?";
        if (count==0 || count!=db.queryForObject(sql,Integer.class,no)) throw conflict("来源身份、交易快照、仓库或可执行状态已变化");
    }

    static Source origin(Map<String,Object> row) {
        return new Source(id(row,"source_order_id"),id(row,"source_order_line_id"),id(row,"ordered_product"));
    }
    static Line line(Map<String,Object> row) {
        return new Line(id(row,"id"),origin(row),new Bucket(id(row,"product_id"),id(row,"warehouse_id")));
    }
    private static OrderBalance balance(Map<String,Object> row) {
        var credit=q(row,"reship_qty");
        return new OrderBalance(origin(row),q(row,"ordered"),q(row,"shipped_qty"),q(row,"reserved"),
                q(row,"closed_short_qty"),credit,credit,false);
    }

    void notice(String no,boolean audit) {
        if (!audit) db.update("""
            UPDATE delivery_notice_line d SET source_order_id=o.id,source_order_line_id=l.id
            FROM delivery_notice n,sales_order o JOIN sales_order_line l ON l.order_id=o.id
            WHERE d.bill_id=n.id AND n.bill_no=? AND o.bill_no=d.source_order_no AND l.line_no=d.source_line_no
              AND d.product_id=l.product_id AND (d.source_order_line_id IS NULL OR
                 (d.source_order_id,d.source_order_line_id)=(o.id,l.id))
            """,no);
        var rows=db.queryForList(SOURCE+" AND n.bill_no=? AND o.close_status='OPEN' AND NOT d.line_closed"+LOCK,no);
        checkCount(no,rows.size(),false);
        var sources=new LinkedHashMap<Source,OrderLine>();
        var selections=new ArrayList<Selection>();
        try {
            for (var r:rows) {
                var key=origin(r);
                sources.put(key,new OrderLine(key,id(r,"customer_id"),(String)r.get("currency"),balance(r).backlog(),
                    new LockedPrice(q(r,"locked_price"),q(r,"locked_tax"),Boolean.TRUE.equals(r.get("included")))));
                selections.add(new Selection(key,q(r,"qty")));
            }
            var notice=consolidate(List.copyOf(sources.values()),selections);
            if (!audit) return;
            lockBalances(rows);
            for (int i=0;i<rows.size();i++) {
                var r=rows.get(i);
                var key=line(r);
                var approval=approveNotice(stock(key),key.noticeLineId(),notice.lines().get(i),key.bucket(),balance(r));
                var qty=approval.stock().allocations().get(key.noticeLineId()).picking();
                if (db.update("UPDATE delivery_notice_line SET picking_qty=? WHERE id=? AND picking_qty=0 AND packed_qty=0 AND released_qty=0",
                    qty,key.noticeLineId())!=1) throw conflict("通知行已经预占");
            }
        } catch (IllegalArgumentException e) { throw conflict(e.getMessage()); }
    }

    void reverseNotice(String no) {
        var rows=db.queryForList(SOURCE+" AND n.bill_no=?"+LOCK,no);
        checkCount(no,rows.size(),false);
        lockBalances(rows);
        for (var r:rows) {
            var outstanding=q(r,"picking_qty").add(q(r,"packed_qty"));
            if (outstanding.signum()==0 || q(r,"released_qty").signum()!=0)
                throw conflict("已释放的通知不能反审核，请核对余量");
            db.update("UPDATE delivery_notice_line SET packed_qty=0,picking_qty=0,carton_count=0,shipping_mark=NULL WHERE id=?",r.get("id"));
        }
    }

    void lockBalances(List<Map<String,Object>> rows) {
        // Opening-stock edits take this lock before any balance. Formal activation
        // remains in InventoryPostingService and rolls back with the document.
        var account=TenantContext.requireTenant().accountSetId();
        if (db.queryForList("SELECT 1 FROM tenant_runtime_state WHERE account_set_id=?::uuid FOR UPDATE",account).size()!=1)
            throw conflict("当前账套库存状态不存在");
        var buckets=rows.stream().map(r->new Bucket(id(r,"product_id"),id(r,"warehouse_id"))).distinct()
            .sorted(Comparator.comparing(Bucket::productId).thenComparing(Bucket::warehouseId)).toList();
        for (var bucket:buckets) {
            var locked=db.queryForList("""
                SELECT b.qty_reserved,b.qty_on_hand-b.qty_available AS allocated,
                  (SELECT coalesce(sum(d.picking_qty+d.packed_qty),0) FROM delivery_notice_line d
                   WHERE d.product_id=b.product_id AND d.warehouse_id=b.warehouse_id AND d.picking_qty+d.packed_qty>0) AS owned
                FROM inv_stock_balance b WHERE b.product_id=? AND b.warehouse_id=? FOR UPDATE OF b
                """,bucket.productId(),bucket.warehouseId());
            if (locked.size()!=1 || q(locked.getFirst(),"qty_reserved").compareTo(q(locked.getFirst(),"owned"))!=0
                  || q(locked.getFirst(),"allocated").compareTo(q(locked.getFirst(),"owned"))!=0)
                throw conflict("库存不足或仓库预占与通知行不一致");
        }
    }

    // Project only the current line plus free quantity. Reservations owned by other lines are excluded.
    Stock stock(Line line) {
        var r=db.queryForMap("""
            SELECT b.qty_available,d.picking_qty,d.packed_qty,b.qty_reserved,b.qty_on_hand
            FROM delivery_notice_line d JOIN inv_stock_balance b USING(product_id,warehouse_id)
            WHERE d.id=? AND d.product_id=? AND d.warehouse_id=? FOR UPDATE OF b
            """,line.noticeLineId(),line.bucket().productId(),line.bucket().warehouseId());
        var picking=q(r,"picking_qty");
        var packed=q(r,"packed_qty");
        var remaining=picking.add(packed);
        var free=q(r,"qty_available");
        if (free.add(q(r,"qty_reserved")).compareTo(q(r,"qty_on_hand"))!=0 || free.signum()<0)
            throw conflict("仓库库存不守恒");
        return new Stock(line.bucket(),free.add(remaining),remaining.signum()==0 ? Map.of() :
            Map.of(line.noticeLineId(),new Allocation(line.source(),picking,packed)));
    }

    void bindOut(String no) {
        int bound=db.update("""
            UPDATE sales_out_line s SET source_notice_id=n.id,source_notice_line_id=d.id
            FROM sales_out h,delivery_notice n JOIN delivery_notice_line d ON d.bill_id=n.id
            WHERE h.id=s.bill_id AND h.bill_no=? AND n.bill_no=s.source_delivery_notice_no
              AND d.line_no=s.source_delivery_line_no AND n.status='AUDITED' AND NOT d.line_closed
              AND h.customer_id=n.customer_id AND h.currency=n.currency AND s.product_id=d.product_id
              AND s.warehouse_id=d.warehouse_id AND s.qty<=d.picking_qty+d.packed_qty
            """,no);
        checkCount(no,bound,true);
        outRows(no,false,0);
    }

    private List<Map<String,Object>> outRows(String no,boolean restoring,int historical) {
        var rows=db.queryForList(SOURCE.replace("SELECT d.*","""
            SELECT s.id AS out_id,s.qty AS actual,s.urgent_direct_ship,s.urgent_direct_qty,
              s.short_resolution,s.released_picking,s.released_packed,d.*""").replace("WHERE o.status", """
            JOIN sales_out_line s ON s.source_notice_id=n.id AND s.source_notice_line_id=d.id
            JOIN sales_out h ON h.id=s.bill_id
            WHERE h.bill_no=? AND h.customer_id=n.customer_id AND h.currency=n.currency AND h.exchange_rate=n.exchange_rate
              AND s.product_id=d.product_id AND s.warehouse_id=d.warehouse_id
              AND s.source_delivery_notice_no=n.bill_no AND s.source_delivery_line_no=d.line_no
              AND s.source_order_no=o.bill_no AND s.source_line_no=l.line_no
              AND (s.original_unit_price,s.tax_rate,s.tax_included,s.currency_code,s.exchange_rate,s.product_unit_snapshot)
                IS NOT DISTINCT FROM
                  (d.original_unit_price,d.tax_rate,d.tax_included,d.currency_code,d.exchange_rate,d.product_unit_snapshot)
              AND n.status='AUDITED' AND n.close_status='OPEN'
              AND (o.close_status='OPEN' OR (? AND o.close_mode='AUTO'))
              AND o.status""")+LOCK+",s",no,restoring);
        checkCount(no,rows.size()+historical,true);
        if (rows.stream().map(r->r.get("id")).distinct().count()!=rows.size()) throw conflict("同一出库单不可重复选择通知行");
        return rows;
    }

    void ship(String no,boolean restoring,boolean red,List<Map<String,Object>> postings) {
        var direct=postings.stream().filter(r->Boolean.TRUE.equals(r.get("legacy_direct"))).toList();
        if (!direct.isEmpty() && !restoring && !red) throw conflict("历史直出反审后须重新选择发货通知");
        var rows=outRows(no,restoring,direct.size());
        var checked=new ArrayList<>(rows);
        if (!direct.isEmpty()) {
            var orders=db.queryForList("""
                SELECT o.id source_order_id,l.id source_order_line_id,l.product_id ordered_product,
                  l.qty ordered,l.shipped_qty,l.reship_qty,l.closed_short_qty,s.qty actual,
                  s.released_picking,s.released_packed,
                  (SELECT coalesce(sum(x.picking_qty+x.packed_qty),0) FROM delivery_notice_line x
                   WHERE x.source_order_line_id=l.id) reserved
                FROM sales_out h JOIN sales_out_line s ON h.id=s.bill_id
                JOIN sales_order o ON o.bill_no=s.source_order_no AND o.customer_id=h.customer_id
                  AND (h.source_order_id IS NULL OR h.source_order_id=o.id)
                JOIN sales_order_line l ON l.order_id=o.id AND l.line_no=s.source_line_no AND l.product_id=s.product_id
                WHERE h.bill_no=? AND s.legacy_direct AND o.status='AUDITED' AND o.frozen_status='NORMAL'
                  AND (o.close_status='OPEN' OR (? AND o.close_mode='AUTO')) AND NOT l.line_closed
                  AND l.line_close_status='OPEN' AND l.line_frozen_status='NORMAL'
                ORDER BY o.id,l.id,s.id FOR UPDATE OF o,l,s
                """,no,restoring);
            if (orders.size()!=direct.stream().filter(r->r.get("sourceOrderNo")!=null || r.get("sourceLineNo")!=null
                    || r.get("headerOrderId")!=null).count()) throw conflict("历史直出订单来源不完整或不可执行");
            if (restoring) checked.addAll(orders);
            else {
                // Reversing a direct red correction consumes backlog, never another notice's reservation.
                var needed=new HashMap<UUID,BigDecimal>();
                for (var order:orders) {
                    var total=needed.merge(id(order,"source_order_line_id"),q(order,"actual").abs(),BigDecimal::add);
                    if (total.compareTo(balance(order).backlog())>0) throw conflict("历史直出冲销后的订单余量已使用");
                }
            }
        }
        if (restoring) validateRestoration(checked);
        var buckets=new ArrayList<>(rows);
        buckets.addAll(direct);
        lockBalances(buckets);
        for (var r:rows) {
            try {
                if (restoring) restore(r);
                else dispatch(r,red);
            } catch (IllegalArgumentException e) { throw conflict(e.getMessage()); }
        }
        db.update("""
            UPDATE delivery_notice SET version=version+1,updated_at=now() WHERE id IN
              (SELECT s.source_notice_id FROM sales_out_line s JOIN sales_out h ON h.id=s.bill_id WHERE h.bill_no=?)
            """,no);
    }

    private void dispatch(Map<String,Object> r,boolean red) {
        var key=line(r);
        var mode=Boolean.TRUE.equals(r.get("urgent_direct_ship")) ? DispatchMode.URGENT_DIRECT_SHIP : DispatchMode.PACKED_ONLY;
        var fork=r.get("short_resolution")==null?null:Fork.valueOf((String)r.get("short_resolution"));
        var out=approveShipment(stock(key),key,balance(r),q(r,"actual").abs(),mode,fork);
        var p=q(r,"picking_qty").subtract(out.fromPicking());
        var b=q(r,"packed_qty").subtract(out.fromPacked());
        boolean release=out.released().signum()>0;
        if (red && (q(r,"urgent_direct_qty").compareTo(out.fromPicking())!=0
             || q(r,"released_picking").compareTo(release?p:ZERO)!=0 || q(r,"released_packed").compareTo(release?b:ZERO)!=0))
            throw conflict("红冲后预占已变化，不能反审核");
        db.update("""
            UPDATE sales_out_line SET urgent_direct_qty=?,released_picking=?,released_packed=? WHERE id=?
            """,out.fromPicking(),release?p:ZERO,release?b:ZERO,r.get("out_id"));
        db.update("""
            UPDATE delivery_notice_line SET picking_qty=?,packed_qty=?,released_qty=released_qty+?,
              line_closed=?,short_close_mode=CASE WHEN ? THEN 'SHORT_RELEASE_TO_ORDER' ELSE short_close_mode END
            WHERE id=?
            """,release?ZERO:p,release?ZERO:b,out.released(),out.noticeLineClosed(),release,r.get("id"));
        NoticeReservation.adjust(db,key.noticeLineId(),out.released().negate());
    }

    private static void validateRestoration(List<Map<String,Object>> rows) {
        // Reversing a shipment frees its shipped quantity. Only the previously
        // released remainder needs additional order backlog, shared across notices.
        record Needed(BigDecimal shipped, BigDecimal released) {
            Needed plus(Needed other) {
                return new Needed(shipped.add(other.shipped),released.add(other.released));
            }
        }
        var totals=new HashMap<UUID,Needed>();
        var sources=new HashMap<UUID,Map<String,Object>>();
        for (var row:rows) {
            if ("MANUAL".equals(row.get("short_close_mode"))) throw conflict("已关闭通知，不能撤销出库");
            var source=id(row,"source_order_line_id");
            sources.putIfAbsent(source,row);
            totals.merge(source,new Needed(q(row,"actual").abs(),
                q(row,"released_picking").add(q(row,"released_packed"))),Needed::plus);
        }
        totals.forEach((id,needed)->{
            var source=sources.get(id);
            if (q(source,"shipped_qty").compareTo(needed.shipped())<0
                    || balance(source).backlog().compareTo(needed.released())<0)
                throw conflict("订单行已发量不足或释放余量已使用，不能撤销出库");
        });
    }

    private void restore(Map<String,Object> r) {
        var direct=q(r,"urgent_direct_qty");
        var qty=q(r,"actual").abs();
        var release=q(r,"released_picking").add(q(r,"released_packed"));
        db.update("""
            UPDATE delivery_notice_line SET picking_qty=picking_qty+?,packed_qty=packed_qty+?,
              released_qty=released_qty-?,line_closed=false,short_close_mode=CASE WHEN released_qty=? THEN NULL ELSE short_close_mode END
            WHERE id=?
            """,direct.add(q(r,"released_picking")),qty.subtract(direct).add(q(r,"released_packed")),release,release,r.get("id"));
        NoticeReservation.adjust(db,id(r,"id"),release);
    }

    public void close(String table,String no,Integer lineNo,boolean close) {
        if (!Set.of("sales_order","delivery_notice").contains(table)) return;
        if (table.equals("sales_order")) {
            // Production plan writers lock the order header first too. Read allocations in a
            // subsequent statement so a concurrent commit is visible after a lock wait.
            db.queryForList("SELECT id FROM sales_order WHERE bill_no=? FOR UPDATE",no);
            var rows=db.queryForList("""
                SELECT l.*, (SELECT coalesce(sum(picking_qty+packed_qty),0) FROM delivery_notice_line
                   WHERE source_order_line_id=l.id) reserved
                FROM sales_order_line l JOIN sales_order o ON o.id=l.order_id
                WHERE o.bill_no=? AND (?::int IS NULL OR l.line_no=?) ORDER BY l.id FOR UPDATE OF o,l
                """,no,lineNo,lineNo);
            for (var r:rows) {
                var qty=q(r,"qty").add(q(r,"reship_qty")).subtract(q(r,"shipped_qty"));
                if (q(r,"reserved").signum()!=0 || !"NORMAL".equals(r.get("line_frozen_status")))
                    throw conflict("请先释放通知预占或解冻订单行");
                if (lineNo!=null && (qty.signum()<=0 || close==Boolean.TRUE.equals(r.get("line_closed"))))
                    throw conflict("没有可操作的订单余量");
                if (qty.signum()>0) db.update("""
                    UPDATE sales_order_line SET line_closed=?,closed_short_qty=?,line_close_status=? WHERE id=?
                    """,close,close?qty:ZERO,close?"CLOSED":"OPEN",r.get("id"));
            }
        } else {
            PurchaseWriteCoordinator.enter(db);
            var rows=db.queryForList("""
                SELECT d.* FROM delivery_notice_line d JOIN delivery_notice n ON n.id=d.bill_id
                WHERE n.bill_no=? AND (?::int IS NULL OR d.line_no=?) ORDER BY d.product_id,d.warehouse_id,d.id FOR UPDATE OF d,n
                """,no,lineNo,lineNo);
            if (!close) {
                reopenNotice(no,lineNo,rows);
                return;
            }
            if (rows.stream().noneMatch(r->q(r,"picking_qty").add(q(r,"packed_qty")).signum()>0))
                throw conflict("发货通知没有可关闭的剩余预占");
            lockBalances(rows);
            for (var r:rows) {
                var qty=q(r,"picking_qty").add(q(r,"packed_qty"));
                if (!"NORMAL".equals(r.get("line_frozen_status")) || lineNo!=null && qty.signum()==0)
                    throw conflict("通知行冻结或没有可释放余量");
                if (qty.signum()>0) {
                    NoticeReservation.adjust(db,id(r,"id"),qty.negate());
                    db.update("""
                        UPDATE delivery_notice_line SET line_closed=true,short_close_mode='MANUAL',
                          released_qty=released_qty+?,picking_qty=0,packed_qty=0 WHERE id=?
                        """,qty,r.get("id"));
                }
            }
        }
    }

    private void reopenNotice(String no,Integer lineNo,List<Map<String,Object>> closed) {
        // Manual release invalidates packing. A new reservation always starts at picking.
        var rows=db.queryForList(SOURCE+"""
            AND n.bill_no=? AND n.status='AUDITED' AND o.close_status='OPEN'
            AND (?::int IS NULL OR d.line_no=?) AND d.short_close_mode='MANUAL' AND d.line_closed
            AND NOT EXISTS (SELECT FROM sales_packing_report r WHERE r.bill_id=n.id
                AND r.payload->>'noticeLineId'=d.id::text AND r.payload->>'shortResolution'='SHORT_RELEASE_TO_ORDER')
            """+LOCK,no,lineNo,lineNo);
        // V15 could close a fully shipped header without a release record.
        if (lineNo==null && !closed.isEmpty() && closed.stream().allMatch(r->
                r.get("short_close_mode")==null && q(r,"released_qty").signum()==0
                && q(r,"picking_qty").signum()==0 && q(r,"packed_qty").signum()==0)) return;
        if (rows.isEmpty() || rows.size()!=closed.stream().filter(r->"MANUAL".equals(r.get("short_close_mode"))).count())
            throw conflict("只能重新预占来源仍有效、未短包释放的手动关余行");
        lockBalances(rows);
        var needed=new HashMap<Source,BigDecimal>();
        for (var row:rows) {
            var qty=q(row,"released_qty");
            var free=q(row,"ordered").add(q(row,"reship_qty")).subtract(q(row,"shipped_qty")).subtract(q(row,"reserved"));
            if (qty.signum()<=0 || needed.merge(origin(row),qty,BigDecimal::add).compareTo(free)>0)
                throw conflict("订单余量已使用，不能恢复预占");
            NoticeReservation.adjust(db,id(row,"id"),qty);
            db.update("""
                UPDATE delivery_notice_line SET picking_qty=released_qty,released_qty=0,short_close_mode=NULL,
                  line_closed=false,line_close_status='OPEN',line_close_reason=NULL,carton_count=0,shipping_mark=NULL WHERE id=?
                """,row.get("id"));
        }
    }

    Set<UUID> reship(Object bill,boolean reverse) {
        var rows=db.queryForList("""
            SELECT r.qty AS credit,l.*,o.close_mode,o.frozen_status,
              (SELECT coalesce(sum(picking_qty+packed_qty),0) FROM delivery_notice_line WHERE source_order_line_id=l.id) reserved
            FROM sales_return_line r JOIN sales_out_line s ON s.id=r.source_out_line_id AND r.product_id=s.product_id
            JOIN delivery_notice_line d ON d.id=s.source_notice_line_id AND d.bill_id=s.source_notice_id
              AND d.product_id=s.product_id AND d.warehouse_id=s.warehouse_id
            JOIN sales_order_line l ON l.id=d.source_order_line_id AND l.product_id=d.product_id
            JOIN sales_order o ON o.id=l.order_id AND o.id=d.source_order_id AND o.status='AUDITED'
            WHERE r.bill_id=?::uuid AND r.reship_required ORDER BY o.id,l.id,r.id FOR UPDATE OF o,l,d,s,r
            """,bill);
        int expected=db.queryForObject("SELECT count(*) FROM sales_return_line WHERE bill_id=?::uuid AND reship_required",
                Integer.class,bill);
        if (rows.size()!=expected) {
            rows.addAll(db.queryForList("""
                SELECT r.qty AS credit,l.*,o.close_mode,o.frozen_status,
                  (SELECT coalesce(sum(picking_qty+packed_qty),0) FROM delivery_notice_line WHERE source_order_line_id=l.id) reserved
                FROM sales_return_line r JOIN sales_out_line s ON s.id=r.source_out_line_id AND r.product_id=s.product_id
                JOIN sales_out h ON h.id=s.bill_id AND h.status='AUDITED'
                JOIN sales_order o ON o.bill_no=s.source_order_no AND o.customer_id=h.customer_id
                  AND (h.source_order_id IS NULL OR h.source_order_id=o.id) AND o.status='AUDITED'
                JOIN sales_order_line l ON l.order_id=o.id AND l.line_no=s.source_line_no AND l.product_id=s.product_id
                WHERE r.bill_id=?::uuid AND r.reship_required AND s.legacy_direct
                ORDER BY o.id,l.id,r.id FOR UPDATE OF o,l,s,r
                """,bill));
            if (rows.size()!=expected) throw conflict("退货来源不完整，不能补发");
        }
        var changed=new TreeSet<UUID>();
        for (var r:rows) {
            var delta=reverse?q(r,"credit").negate():q(r,"credit");
            if ("MANUAL".equals(r.get("close_mode")) || !"NORMAL".equals(r.get("frozen_status"))
                || db.update("""
                UPDATE sales_order_line SET reship_qty=reship_qty+? WHERE id=? AND NOT line_closed
                 AND line_close_status='OPEN' AND line_frozen_status='NORMAL' AND reship_qty+?>=0
                 AND qty+reship_qty+?>=shipped_qty+closed_short_qty+?
                """,delta,r.get("id"),delta,delta,r.get("reserved"))!=1)
                throw conflict("订单行已关闭、冻结或补发额度已使用");
            changed.add(id(r,"order_id"));
        }
        return changed;
    }
}
