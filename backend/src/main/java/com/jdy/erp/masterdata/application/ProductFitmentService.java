package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.*;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.shared.application.*;
import org.springframework.stereotype.Service;
import java.util.*;
import static com.jdy.erp.shared.application.OperationLogCommand.StateField.*;
import static com.jdy.erp.masterdata.application.FitmentNormalizer.*;
import static com.jdy.erp.masterdata.application.ProductFitmentQueryService.*;

@Service
public class ProductFitmentService {
    private final ProductFitmentQueryService query;
    private final TenantJdbc db;
    private final FitmentNormalizer keys;
    private final VehicleModelService models;
    private final OperationLogService logs;
    private final CurrentSessionService session;

    public ProductFitmentService(ProductFitmentQueryService query,VehicleModelService models,
                                 OperationLogService logs,CurrentSessionService session,TenantJdbc db,FitmentNormalizer keys) {
        this.query=query;
        this.db=db;
        this.keys=keys;
        this.models=models;
        this.logs=logs;
        this.session=session;
    }

    public static final class Collision extends RuntimeException {
        public final List<Map<String,Object>> sources;
        public final String confirmation;
        Collision(List<Map<String,Object>> sources,String confirmation) {
            this.sources=sources;
            this.confirmation=confirmation;
        }
    }

    @TenantTransactional
    public Detail save(UUID id,Change change) {
        query.manage();
        require(change.expectedVersion()!=null,"请刷新物料");
        List<Row> vehicles=change.vehicles()==null?null:models.resolve(id,change.vehicles());
        var old=query.load(id,true);
        check(old.version()==change.expectedVersion(),"物料已更新，请刷新后重试");
        return apply(old,vehicles,change.oes(),change.confirmation(),true);
    }

    public record Preview(List<Map<String,Object>> sources,String confirmation) {}

    @TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Preview preview(UUID id,Change change) {
        query.manage();
        var old=query.load(id,false);
        if (change.oes()==null || !Objects.equals(change.expectedVersion(),old.version())) {
            // The authoritative PUT checks the version under the parent lock.
            return new Preview(List.of(),null);
        }
        var norms=new TreeSet<>(keys.oeKeys(prepare(change.oes(),old.oes())));
        norms.removeAll(keys.oeKeys(old.oes()));
        return preview(old,norms);
    }

    private Preview preview(Detail old,Set<String> norms) {
        var sources=query.sources(norms,old.id());
        return new Preview(sources,sources.isEmpty()?null:
            digest(List.of(TenantContext.requireTenant().accountSetId(),old.code(),old.version(),norms,sources)));
    }

    void requireManage() { query.manage(); }

    // The enclosing create/patch owns the parent version and transaction.
    void legacy(UUID id,String raw,String confirmation) {
        query.manage();
        var old=query.load(id,true);
        var rows=new ArrayList<>(old.oes());
        if (keys.name(raw).isEmpty()) {
            check(rows.size()<=1,"存在副码，请在适配页明确选择主 OE");
            rows.clear();
        } else {
            String norm=keys.oe(raw);
            Row match=rows.stream().filter(r->keys.oe(r.oeNo()).equals(norm)).findFirst().orElse(primary(rows));
            rows.replaceAll(r->new Row(r.id(),null,null,null,r==match?raw:r.oeNo(),r==match,r.sortNo(),r.remark(),false));
            if (match==null) rows.add(new Row(null,null,null,null,raw,true,0,null,false));
        }
        apply(old,null,rows,confirmation,false);
    }

    static Row primary(List<Row> rows) {
        return rows.stream().filter(Row::primary).findFirst().orElse(null);
    }

    static List<Row> prepare(List<Row> input,List<Row> previous) {
        var ids=new HashSet<UUID>();
        var allowed=new HashSet<UUID>();
        previous.forEach(r->allowed.add(r.id()));
        for (var row:input) {
            require(row!=null && row.sortNo()>=0 && (row.remark()==null || row.remark().length()<=500),"排序或备注无效");
            require(row.id()==null || allowed.contains(row.id()) && ids.add(row.id()),"明细不属于该物料或重复");
        }
        require(input.stream().filter(Row::primary).count()<=1,"只能指定一个主条");
        if (input.isEmpty() || primary(input)!=null) return input;
        Row old=primary(previous);
        Row winner=input.stream().filter(r->old!=null && old.id().equals(r.id())).findFirst()
            .orElseGet(()->input.stream().min(Comparator.comparingInt(Row::sortNo)
                .thenComparing(r->r.id()==null?"~":r.id().toString())).orElseThrow());
        return input.stream().map(r->r!=winner?r:new Row(r.id(),r.modelId(),r.nameZh(),r.nameEn(),r.oeNo(),
            true,r.sortNo(),r.remark(),false)).toList();
    }

    private Detail apply(Detail old,List<Row> vehicles,List<Row> oes,String confirmation,boolean increment) {
        UUID id=old.id();
        var actor=UUID.fromString(session.currentUserId());
        var next=oes==null?old.oes():prepare(oes,old.oes());
        var norms=new TreeSet<>(keys.oeKeys(next));
        require(norms.size()==next.size(),"同一物料的 OE 号重复");
        var original=new HashSet<>(keys.oeKeys(old.oes()));
        var locks=new TreeSet<>(norms);
        locks.addAll(original);
        for (String key:locks) db.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 37))",key);
        norms.removeAll(original);
        Preview collisions=preview(old,norms);
        if (!Objects.equals(collisions.confirmation(),confirmation)) {
            check(!collisions.sources().isEmpty(),"撞码清单已变化，请重新保存");
            throw new Collision(collisions.sources(),collisions.confirmation());
        }

        if (vehicles!=null) replace(id,prepare(vehicles,old.vehicles()),true,actor);
        if (oes!=null) replace(id,next,false,actor);
        db.update("UPDATE md_product SET oe_no=?,version=version+?,updated_at=now(),updated_by=? WHERE id=?",
            next.isEmpty()?null:primary(next).oeNo(),increment?1:0,actor,id);
        var after=query.load(id,false);
        audit(logs,old,after,"");
        return after;
    }

    // Reinsert under parent lock to support swapping two unique keys in one edit.
    private void replace(UUID id,List<Row> rows,boolean vehicle,UUID actor) {
        String table=vehicle?"md_product_vehicle":"md_product_oe";
        var original=new HashMap<UUID,Map<String,Object>>();
        db.queryForList("DELETE FROM "+table+" WHERE product_id=? RETURNING id,created_at,created_by,version",id)
            .forEach(r->original.put((UUID)r.get("id"),r));
        for (Row r:rows) {
            var meta=original.getOrDefault(r.id(),Map.of());
            String sql="INSERT INTO "+table+"(product_id,id,created_at,created_by,updated_by,version,is_primary,sort_no,remark,";
            var args=new ArrayList<Object>(Arrays.asList(id,r.id()==null?UUID.randomUUID():r.id(),meta.get("created_at"),
                meta.getOrDefault("created_by",actor),actor,((Number)meta.getOrDefault("version",-1)).longValue()+1,
                r.primary(),r.sortNo(),r.remark()));
            sql+=(vehicle?"model_id,name_zh,name_en":"oe_no")+") VALUES (?,?,coalesce(?,now()),?,?,?,?,?,?,"+(vehicle?"?,?,?":"?")+")";
            if (vehicle) Collections.addAll(args,r.modelId(),r.nameZh(),r.nameEn());
            else args.add(r.oeNo());
            db.update(sql,args.toArray());
        }
    }

    private static Set<UUID> ids(Detail d) {
        var ids=new HashSet<UUID>();
        d.vehicles().forEach(r->ids.add(r.id()));
        d.oes().forEach(r->ids.add(r.id()));
        return ids;
    }

    static void audit(OperationLogService logs,Detail before,Detail after,String mapping) {
        var added=ids(after);
        var removed=ids(before);
        added.removeAll(ids(before));
        removed.removeAll(ids(after));
        logs.logCurrent(OperationLogCommand.success("MASTER_DATA","UPDATE_FITMENT","MD_PRODUCT",after.id(),after.code(),
            state(before,0,0,""),state(after,added.size(),removed.size(),mapping)));
    }

    private static Map<OperationLogCommand.StateField,Object> state(Detail d,int added,int removed,String mapping) {
        Row v=primary(d.vehicles()),o=primary(d.oes());
        return OperationLogCommand.state(VERSION,d.version(),PRIMARY_OE,o==null?"":o.oeNo(),
            PRIMARY_VEHICLE,v==null?"":v.nameZh()+" / "+v.nameEn(),ADDED,added,REMOVED,removed,MODEL_MAPPING,mapping);
    }
}
