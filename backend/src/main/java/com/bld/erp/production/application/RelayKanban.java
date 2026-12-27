package com.bld.erp.production.application;

import com.bld.erp.collaboration.TransferEvents;
import com.bld.erp.inventory.planttransfer.PlantRelayKanbanCalculator;
import com.bld.erp.inventory.planttransfer.PlantRelayKanbanCalculator.*;
import com.bld.erp.system.tenant.*;
import java.math.*;
import com.fasterxml.jackson.databind.annotation.JsonSerialize;
import com.fasterxml.jackson.databind.ser.std.ToStringSerializer;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static java.math.BigDecimal.ZERO;

@Service
public class RelayKanban {
    private final TenantJdbc db;
    private final TransferEvents events;
    public RelayKanban(TenantJdbc db,TransferEvents events) { this.db=db; this.events=events; }

    public record FrozenPart(String productId,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal usageNumerator,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal usageDenominator,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal sourceWarehouseQty,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal inTransitQty,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal targetWarehouseQty) {}
    public record FrozenRow(FrozenPart component,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal requiredQty,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal gapQty,
            @JsonSerialize(using=ToStringSerializer.class) BigDecimal projectedGapQty,Light light) {}
    public record FrozenBoard(String taskId,String parentCode,
            @JsonSerialize(using=ToStringSerializer.class) BigInteger targetSets,
            @JsonSerialize(using=ToStringSerializer.class) BigInteger readySets,
            @JsonSerialize(using=ToStringSerializer.class) BigInteger projectedSets,List<FrozenRow> rows,List<String> bottlenecks) {
        Optional<ReadyNotice> afterReceipt(BigInteger previous,BigInteger threshold) {
            return new Board(taskId,parentCode,targetSets,readySets,projectedSets,List.of(),bottlenecks)
                .afterReceipt(previous,threshold);
        }
    }
    public record Station(UUID taskId,String taskNo,String operation,UUID warehouseId,String warehouse,
            @JsonSerialize(using=ToStringSerializer.class) long revision,
            @JsonSerialize(using=ToStringSerializer.class) long version,
            @JsonSerialize(using=ToStringSerializer.class) BigInteger threshold,FrozenBoard board) {}
    private record Key(UUID task,String operation,UUID warehouse,long revision,long version,Long threshold) {}

    // Lock every executable task using this material here, before locking the dispatch or balances.
    public List<UUID> lockTasks(UUID product,UUID warehouse) {
        return db.queryForList("""
            SELECT t.id FROM production_task t WHERE t.status='AUDITED' AND t.close_status='OPEN' AND t.frozen_status='NORMAL'
              AND EXISTS(SELECT FROM production_task_material_snapshot s WHERE s.task_id=t.id AND s.issue_strategy='ISSUE'
                AND s.product_id=? AND s.issue_warehouse_id=? AND s.line_close_status='OPEN' AND s.line_frozen_status='NORMAL')
            ORDER BY t.id FOR UPDATE OF t
            """,UUID.class,product,warehouse);
    }

    @TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<Station> stations(String taskNo,List<UUID> tasks,UUID warehouse) {
        if(tasks!=null && tasks.isEmpty()) return List.of();
        ProductionKitQuery.validateTaskData(db,taskNo,tasks);
        var rows=db.queryForList(ProductionKitQuery.taskSourcesSql()+"""
            , stock AS (%s), arrivals AS (
                SELECT product_id,target_id,sum(in_transit) qty FROM inv_transfer_dispatch_line
                WHERE state='DISPATCHED_IN_TRANSIT' GROUP BY product_id,target_id
            )
            SELECT s.*,coalesce(t.department_code,'') operation,t.version,coalesce(c.version,0) station_version,c.threshold,
                greatest(net_issued_qty-loss,0) effective_issued,coalesce(b.available_qty,0) available,
                coalesce(a.qty,0) travelling,src.qty staged,src.invalid invalid_source
            FROM task_sources s JOIN production_task t ON t.id=s.task_id
            LEFT JOIN production_relay_station c ON c.task_id=t.id AND c.warehouse_id=s.warehouse_id
            LEFT JOIN stock b ON b.product_id=s.material_id AND b.warehouse_id=s.warehouse_id
            LEFT JOIN arrivals a ON a.product_id=s.material_id AND a.target_id=s.warehouse_id
            LEFT JOIN LATERAL (
                -- A known route without a balance has zero stock. No route has unknown stock.
                SELECT sum(coalesce(v.available_qty,0)) qty,
                    bool_or(raw.qty_available<0 OR raw.qty_available::text IN ('NaN','Infinity','-Infinity')) invalid
                FROM (SELECT DISTINCT source_id FROM inv_transfer_dispatch_line d
                      WHERE d.target_id=s.warehouse_id AND d.product_id=s.material_id AND d.state<>'CANCELLED') routes
                LEFT JOIN stock v ON v.product_id=s.material_id AND v.warehouse_id=routes.source_id
                LEFT JOIN inv_stock_balance raw ON raw.product_id=s.material_id AND raw.warehouse_id=routes.source_id
            ) src ON true
            WHERE s.warehouse_id IS NOT NULL AND (?::uuid IS NULL OR s.warehouse_id=?)
              AND (?::uuid[] IS NULL OR s.task_id=ANY(?::uuid[]))
            ORDER BY t.id,s.warehouse_id,s.material_id,s.source_line_no
            """.formatted(ProductionKitQuery.STOCK),taskNo,warehouse,warehouse,
            tasks==null?null:tasks.toArray(UUID[]::new),tasks==null?null:tasks.toArray(UUID[]::new));
        var groups=new LinkedHashMap<Key,Map<UUID,List<Map<String,Object>>>>();
        for(var r:rows) {
            if(Boolean.TRUE.equals(r.get("invalid_source"))) throw new ResponseStatusException(CONFLICT,"来源仓可用库存异常");
            for(String column:List.of("available","travelling","staged","processed","loss","effective_issued")) {
                var value=r.get(column);
                if(value==null && column.equals("staged")) continue;
                if(!(value instanceof BigDecimal decimal) || decimal.signum()<0)
                    throw new ResponseStatusException(CONFLICT,"任务或调拨库存数量异常");
            }
            var key=new Key((UUID)r.get("task_id"),(String)r.get("operation"),(UUID)r.get("warehouse_id"),
                (Long)r.get("version"),(Long)r.get("station_version"),(Long)r.get("threshold"));
            groups.computeIfAbsent(key,k->new LinkedHashMap<>())
                .computeIfAbsent((UUID)r.get("material_id"),k->new ArrayList<>()).add(r);
        }
        var result=new ArrayList<Station>();
        groups.forEach((k,parts)->{
            var head=parts.values().iterator().next().getFirst();
            var task=(BigDecimal)head.get("task_qty");
            var processed=(BigDecimal)head.get("processed");
            var target=BomQuantityPolicy.remainingSets(task,processed);
            if(target.signum()<=0) return;
            var boardRows=new ArrayList<FrozenRow>();
            var bottlenecks=new ArrayList<String>();
            BigInteger ready=target, projected=target;
            for(var entry:parts.entrySet()) {
                var lines=entry.getValue();
                var r=lines.getFirst();
                if(lines.stream().anyMatch(l->!Objects.equals(l.get("group_id"),r.get("group_id"))))
                    throw new ResponseStatusException(CONFLICT,"任务快照单位不一致");
                var demand=lines.stream().map(l->new ProductionMaterialQuantityService.KitLine(
                    (BigDecimal)l.get("required_qty"),(BigDecimal)l.get("effective_issued"))).toList();
                // Match supportedByStock at full task output, preserving each line's own loss and surplus.
                var required=demand.stream().map(l->l.required().subtract(l.issued()).max(ZERO)).reduce(ZERO,BigDecimal::add);
                var available=(BigDecimal)r.get("available");
                var transit=(BigDecimal)r.get("travelling");
                // Reuse the exact frozen-line simulation. Never round a recurring usage ratio into a new BOM.
                var now=PlantRelayKanbanCalculator.supportedSets(target,
                    ProductionMaterialQuantityService.supportedByStock(task,demand,available),processed,available.compareTo(required)>=0);
                var expected=available.add(transit);
                var soon=PlantRelayKanbanCalculator.supportedSets(target,
                    ProductionMaterialQuantityService.supportedByStock(task,demand,expected),processed,expected.compareTo(required)>=0);
                if(now.compareTo(ready)<0) { ready=now; bottlenecks.clear(); }
                projected=projected.min(soon);
                var gap=required.subtract(available).max(ZERO);
                String material=(String)r.get("material_code");
                if(now.equals(ready) && gap.signum()>0) bottlenecks.add(material);
                // Calculate lights against one outstanding batch. Whole sets above use the unrounded frozen ratios.
                var staged=(BigDecimal)r.get("staged");
                var numerator=demand.stream().map(ProductionMaterialQuantityService.KitLine::required).reduce(ZERO,BigDecimal::add);
                var component=new FrozenPart(material,numerator,task,staged,transit,available);
                if(required.signum()>0) {
                    var batch=new Component(material,required,Objects.requireNonNullElse(staged,ZERO),transit,available);
                    var row=PlantRelayKanbanCalculator.calculate(k.task.toString(),(String)head.get("product_code"),
                        BigInteger.ONE,List.of(batch)).rows().getFirst();
                    boardRows.add(new FrozenRow(component,required,row.gapQty(),row.projectedGapQty(),row.light()));
                } else boardRows.add(new FrozenRow(component,ZERO,ZERO,ZERO,Light.READY));
            }
            if(boardRows.isEmpty()) return;
            var board=new FrozenBoard(k.task.toString(),(String)head.get("product_code"),target,ready,projected,boardRows,bottlenecks);
            result.add(new Station(k.task,(String)head.get("task_no"),k.operation,k.warehouse,
                (String)head.get("warehouse_name"),k.revision,k.version,k.threshold==null?target:BigInteger.valueOf(k.threshold).min(target),board));
        });
        return result;
    }

    @TenantTransactional
    public void threshold(UUID task,UUID warehouse,Long expectedVersion,Long threshold) {
        FitmentWriteLock.acquire(db);
        com.bld.erp.system.security.CurrentSessionService.transferActor("production.task.audit");
        com.bld.erp.system.security.CurrentSessionService.transferActor("production.relayKanban.read");
        if(expectedVersion==null || expectedVersion<0)
            throw new ResponseStatusException(BAD_REQUEST,"缺少有效的工位版本");
        db.queryForList("SELECT singleton_key FROM tenant_runtime_state WHERE singleton_key FOR SHARE");
        if(db.queryForList("SELECT id FROM production_task WHERE id=? FOR UPDATE",task).isEmpty())
            throw new ResponseStatusException(CONFLICT,"任务版本已变化");
        var station=stations(null,List.of(task),warehouse);
        if(warehouse==null || station.size()!=1 || threshold!=null && (threshold<=0 || threshold>station.getFirst().board.targetSets().longValueExact()))
            throw new ResponseStatusException(BAD_REQUEST,"开工套数或工位无效");
        int changed=expectedVersion==0 ? db.update("""
            INSERT INTO production_relay_station(task_id,warehouse_id,threshold,version) VALUES(?,?,?,1)
            ON CONFLICT(task_id,warehouse_id) DO NOTHING
            """,task,warehouse,threshold) : db.update("""
            UPDATE production_relay_station SET threshold=?,version=version+1
            WHERE task_id=? AND warehouse_id=? AND version=?
            """,threshold,task,warehouse,expectedVersion);
        if(changed!=1) throw new ResponseStatusException(CONFLICT,"工位阈值已变化，请刷新");
    }

    private static boolean sameDemand(List<FrozenRow> after,List<FrozenRow> before) {
        if(after.size()!=before.size()) return false;
        for(int i=0;i<before.size();i++) {
            var a=after.get(i);
            var b=before.get(i);
            if(!a.component.productId.equals(b.component.productId)
                    || a.component.usageNumerator.compareTo(b.component.usageNumerator)!=0
                    || a.component.usageDenominator.compareTo(b.component.usageDenominator)!=0
                    || a.requiredQty.compareTo(b.requiredQty)!=0) return false;
        }
        return true;
    }

    public void after(List<Station> before,List<UUID> tasks,UUID warehouse,UUID event) {
        var after=stations(null,tasks,warehouse);
        if(before.size()!=after.size()) throw new ResponseStatusException(CONFLICT,"任务清单已变化");
        for(int i=0;i<after.size();i++) {
            var a=after.get(i);
            var b=before.get(i);
            if(!a.taskId.equals(b.taskId) || a.revision!=b.revision || a.version!=b.version
                    || !sameDemand(a.board.rows,b.board.rows) || !a.operation.equals(b.operation)
                    || !a.threshold.equals(b.threshold) || !a.board.targetSets().equals(b.board.targetSets()))
                throw new ResponseStatusException(CONFLICT,"任务版本已变化");
            a.board.afterReceipt(b.board.readySets(),a.threshold).ifPresent(notice->{
                if(db.update("""
                    INSERT INTO production_relay_alert_edge(task_id,operation,warehouse_id,revision,threshold,event_id)
                    VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING
                    """,a.taskId,a.operation,warehouse,a.revision,a.threshold.longValueExact(),event)==1)
                    events.enqueue("RELAY_READY",a.taskId,"relay/"+a.taskId+"/"+warehouse+"/"+a.revision+"/"+a.threshold+"/"+event,
                        Map.of("operation",a.operation,"task",a.taskNo,"warehouse",warehouse,"threshold",a.threshold,
                            "message",a.taskNo+" · "+notice.message()));
            });
        }
    }
}
