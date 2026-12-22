package com.jdy.erp.masterdata.application;

import com.jdy.erp.system.tenant.*;
import com.jdy.erp.system.security.CurrentSessionService;
import com.jdy.erp.shared.application.*;
import org.springframework.stereotype.Service;
import java.util.*;
import static com.jdy.erp.masterdata.application.FitmentNormalizer.*;
import static com.jdy.erp.masterdata.application.ProductFitmentQueryService.*;

@Service
public class VehicleModelService {
    private final ProductFitmentQueryService query;
    private final TenantJdbc db;
    private final FitmentNormalizer keys;
    private final CurrentSessionService session;
    private final OperationLogService logs;

    public VehicleModelService(ProductFitmentQueryService query,TenantJdbc db,FitmentNormalizer keys,
                               CurrentSessionService session,OperationLogService logs) {
        this.query=query;
        this.db=db;
        this.keys=keys;
        this.session=session;
        this.logs=logs;
    }

    public record Model(UUID id,String nameZh,String nameEn,boolean enabled,long version,List<String> aliases) {}
    public record Edit(String nameZh,String nameEn,Boolean enabled,Long expectedVersion,List<String> aliases) {}
    public record Merge(UUID source,UUID target,Long sourceVersion,Long targetVersion,String confirmation) {}
    public record Plan(Model source,Model target,List<Detail> affected,int duplicates,List<String> remarks,String confirmation) {}

    private UUID actor() { return UUID.fromString(session.currentUserId()); }

    private List<Model> find(String clause,Object... args) {
        return db.query("SELECT * FROM md_vehicle_model "+clause,(r,i)->new Model(r.getObject("id",UUID.class),
            r.getString("name_zh"),r.getString("name_en"),r.getBoolean("enabled"),r.getLong("version"),
            List.of((String[])r.getArray("aliases").getArray())),args);
    }

    public List<Model> suggest(String q) {
        query.read();
        String key=keys.name(q);
        return find("""
            WHERE enabled AND (strpos(zh_key,?)>0 OR strpos(en_key,?)>0 OR EXISTS
              (SELECT FROM unnest(aliases) a WHERE strpos(a,?)>0))
            ORDER BY (zh_key=? OR en_key=? OR aliases @> ARRAY[?]::text[]) DESC,zh_key,en_key LIMIT 30
            """,key,key,key,key,key,key);
    }

    private Model lock(UUID id) {
        var list=find("WHERE id=? FOR UPDATE",id);
        check(!list.isEmpty(),"车型已变化，请刷新");
        return list.getFirst();
    }

    private void validate(String zh,String en,boolean both) {
        boolean z=!keys.name(zh).isEmpty(),e=!keys.name(en).isEmpty();
        require(both?z && e:z || e,"请填写车型名称，入字典时中英文均必填");
        require((zh==null || zh.length()<=160) && (en==null || en.length()<=160),"车型名称过长");
    }

    private String[] aliases(List<String> input) {
        return input==null?new String[0]:input.stream().map(keys::name).filter(a->!a.isEmpty()).distinct().sorted().toArray(String[]::new);
    }

    @TenantTransactional
    public Model create(Edit edit) {
        query.manage();
        FitmentWriteLock.acquire(db);
        validate(edit.nameZh(),edit.nameEn(),true);
        var id=db.queryForObject("""
            INSERT INTO md_vehicle_model(name_zh,name_en,aliases,created_by,updated_by)
            VALUES (?,?,?,?,?) RETURNING id
            """,UUID.class,edit.nameZh(),edit.nameEn(),aliases(edit.aliases()),actor(),actor());
        log(id,"CREATE_MODEL","");
        return lock(id);
    }

    List<Row> resolve(UUID product,List<Row> rows) {
        var ids=new TreeSet<UUID>(Comparator.comparing(UUID::toString));
        ids.addAll(db.queryForList("SELECT model_id FROM md_product_vehicle WHERE product_id=? AND model_id IS NOT NULL",UUID.class,product));
        var names=new HashSet<List<String>>();
        for (var r:rows) {
            require(r!=null && (!r.createModel() || r.modelId()==null),"车型为空或重复指定字典");

            validate(r.nameZh(),r.nameEn(),r.createModel());
            require(names.add(List.of(keys.name(r.nameZh()),keys.name(r.nameEn()))),"同一车型重复");
            if (r.modelId()!=null) ids.add(r.modelId());
        }
        var locked=new HashMap<UUID,Model>();
        ids.forEach(id->locked.put(id,lock(id)));
        var created=new HashMap<Row,Model>();
        rows.stream().filter(Row::createModel).sorted(Comparator.comparing(r->keys.name(r.nameZh())+"|"+keys.name(r.nameEn())))
            .forEach(r->created.put(r,create(new Edit(r.nameZh(),r.nameEn(),true,null,null))));
        return rows.stream().map(r->{
            var model=r.createModel()?created.get(r):locked.get(r.modelId());
            if (model==null) return r;
            check(model.enabled() || Boolean.TRUE.equals(db.queryForObject(
                "SELECT EXISTS(SELECT FROM md_product_vehicle WHERE id=? AND product_id=? AND model_id=?)",
                Boolean.class,r.id(),product,model.id())),"所选车型已停用");
            check(keys.name(model.nameZh()).equals(keys.name(r.nameZh())) &&
                keys.name(model.nameEn()).equals(keys.name(r.nameEn())),"车型名称不一致，请重新选择");
            return new Row(r.id(),model.id(),model.nameZh(),model.nameEn(),null,r.primary(),r.sortNo(),r.remark(),false);
        }).toList();
    }

    private List<Detail> affected(UUID source) {
        return db.queryForList("SELECT product_id FROM md_product_vehicle WHERE model_id=? ORDER BY product_id",UUID.class,source)
            .stream().map(id->query.load(id,true)).toList();
    }

    @TenantTransactional
    public Model edit(UUID id,Edit edit) {
        query.manage();
        FitmentWriteLock.acquire(db);
        Model old=lock(id);
        check(Objects.equals(edit.expectedVersion(),old.version()),"车型已更新");
        String zh=edit.nameZh()==null?old.nameZh():edit.nameZh();
        String en=edit.nameEn()==null?old.nameEn():edit.nameEn();
        validate(zh,en,true);
        boolean rename=!zh.equals(old.nameZh()) || !en.equals(old.nameEn());
        var products=rename?affected(id):List.<Detail>of();
        db.update("""
            UPDATE md_vehicle_model SET name_zh=?,name_en=?,enabled=coalesce(?,enabled),aliases=?,
            version=version+1,updated_at=now(),updated_by=? WHERE id=?
            """,zh,en,edit.enabled(),aliases(edit.aliases()==null?old.aliases():edit.aliases()),actor(),id);
        var target=lock(id);
        for (Detail d:products) rewrite(d,id,target,null);
        log(id,"UPDATE_MODEL",old.nameZh()+" / "+old.nameEn());
        return target;
    }

    private Row duplicate(Detail d,Model target) {
        return d.vehicles().stream().filter(r->target.id().equals(r.modelId()) ||
            keys.name(target.nameZh()).equals(keys.name(r.nameZh())) &&
            keys.name(target.nameEn()).equals(keys.name(r.nameEn()))).findFirst().orElse(null);
    }

    @TenantTransactional
    public Plan merge(Merge m,boolean apply) {
        query.manage();
        FitmentWriteLock.acquire(db);
        require(m.source()!=null && m.target()!=null && !m.source().equals(m.target()),"请选择不同车型");
        var pair=new HashMap<UUID,Model>();
        List.of(m.source(),m.target()).stream().sorted(Comparator.comparing(UUID::toString)).forEach(id->pair.put(id,lock(id)));
        Model source=pair.get(m.source()),target=pair.get(m.target());
        check(Objects.equals(source.version(),m.sourceVersion()) && Objects.equals(target.version(),m.targetVersion()) && target.enabled() && source.enabled(),"车型已更新或停用");
        var products=affected(source.id());
        int duplicates=0;
        var remarks=new ArrayList<String>();
        for (Detail d:products) {
            Row dup=duplicate(d,target);
            if (dup!=null) {
                duplicates++;
                remarks.add(d.code()+" 保留目标备注并追加源备注："+combined(dup,sourceRow(d,source.id())));
            }
        }
        var plan=new Plan(source,target,products,duplicates,remarks,digest(List.of(source,target,products)));
        if (!apply) return plan;
        check(plan.confirmation().equals(m.confirmation()),"合并预览已过期");
        for (Detail d:products) rewrite(d,source.id(),target,duplicate(d,target));
        var names=new ArrayList<>(target.aliases());
        names.addAll(source.aliases());
        names.add(source.nameZh());
        names.add(source.nameEn());
        db.update("UPDATE md_vehicle_model SET enabled=false,version=version+1,updated_by=?,updated_at=now() WHERE id=?",actor(),source.id());
        db.update("UPDATE md_vehicle_model SET aliases=?,version=version+1,updated_by=?,updated_at=now() WHERE id=?",aliases(names),actor(),target.id());
        log(source.id(),"MERGE_MODEL",target.id().toString());
        return plan;
    }

    private Row sourceRow(Detail d,UUID source) {
        return d.vehicles().stream().filter(r->source.equals(r.modelId())).findFirst().orElseThrow();
    }

    private String combined(Row a,Row b) {
        return java.util.stream.Stream.of(a.remark(),b.remark()).filter(s->s!=null && !s.isBlank()).distinct()
            .collect(java.util.stream.Collectors.joining(" / "));
    }

    private void rewrite(Detail d,UUID source,Model target,Row dup) {
        Row from=sourceRow(d,source);
        String note=from.remark();
        if (dup!=null) {
            note=combined(dup,from);
            check(note.length()<=500,"合并备注超过 500 字，请先整理");
            db.update("DELETE FROM md_product_vehicle WHERE id=?",from.id());
        }
        db.update("""
            UPDATE md_product_vehicle SET model_id=?,name_zh=?,name_en=?,remark=?,is_primary=is_primary OR ?,
            updated_at=now(),updated_by=?,version=version+1 WHERE id=?
            """,target.id(),target.nameZh(),target.nameEn(),note,from.primary(),actor(),dup==null?from.id():dup.id());
        db.update("UPDATE md_product SET version=version+1,updated_at=now(),updated_by=? WHERE id=?",actor(),d.id());
        ProductFitmentService.audit(logs,d,query.load(d.id(),false),source+" -> "+target.id());
    }

    private void log(UUID id,String action,String mapping) {
        logs.logCurrent(OperationLogCommand.success("MASTER_DATA",action,"VEHICLE_MODEL",id,id.toString(),
            Map.of(),OperationLogCommand.state(OperationLogCommand.StateField.MODEL_MAPPING,mapping)));
    }
}
