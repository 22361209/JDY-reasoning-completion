package com.bld.erp.masterdata.application;

import java.util.*;
import java.util.stream.Collectors;
import com.bld.erp.masterdata.application.MasterDataImportService.StoredRow;
import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.RowError;
import com.bld.erp.system.tenant.TenantJdbc;
import org.springframework.stereotype.Service;

@Service
public record FitmentImportService(TenantJdbc db, FitmentNormalizer normalizer) {
    record Item(UUID id, UUID model, String zh, String en, String oe, String z, String e, String key,
                boolean primary, int sort, String remark) {
        String label() { return oe.isEmpty() ? (zh+" "+en).strip() : oe; }
        Item main() { return new Item(id,model,zh,en,oe,z,e,key,true,sort,remark); }
        boolean matches(Item other) {
            if (!key.isEmpty()) return key.equals(other.key);
            return (z.equals(other.z) && e.equals(other.e))
                || (!z.isEmpty() && z.equals(other.z) && (e.isEmpty() || other.e.isEmpty()))
                || (!e.isEmpty() && e.equals(other.e) && (z.isEmpty() || other.z.isEmpty()));
        }
        Item fill(Item other) {
            boolean translate = (zh.isEmpty() && !other.zh.isEmpty()) || (en.isEmpty() && !other.en.isEmpty());
            return new Item(id,translate ? other.model : model,zh.isEmpty()?other.zh:zh,en.isEmpty()?other.en:en,
                oe,z.isEmpty()?other.z:z,e.isEmpty()?other.e:e,key,primary,sort,remark.isBlank()?other.remark:remark);
        }
    }
    record Group(UUID id,String code,long version,List<Item> before,List<Item> after) {}
    public record Diff(String code,List<String> added,List<String> changed,List<String> removed,String oldMain,String newMain) {}
    public record Summary(String mode,List<Diff> differences,List<String> warnings,List<String> collisions,boolean duplicate) {}
    record Plan(String type,Map<UUID,Long> dictionary,List<Group> groups,Summary summary) {}
    record Result(List<StoredRow> rows,Plan plan) {}
    record Model(UUID id,String zh,String en,String z,String e,List<String> aliases) {}
    private static String main(List<Item> items) {
        return items.stream().filter(Item::primary).map(Item::label).findFirst().orElse("无");
    }
    private static StoredRow fail(StoredRow row,String field,String reason) {
        return row.withError(new RowError(row.rowNo(),field,"INVALID_VALUE",reason,row.payload().get(field)));
    }

    Result plan(String type,String mode,List<StoredRow> input,boolean commit,boolean duplicate) {
        FitmentNormalizer.require(Set.of("MERGE","ADD","REPLACE").contains(mode),"请选择导入模式");
        boolean vehicle=type.equals("productVehicle");
        if (commit) FitmentWriteLock.acquire(db);
        var rows=new ArrayList<>(input);
        var normalized=normalizer.importKeys(input.stream().map(StoredRow::payload).toList());
        String[] codes=normalized.stream().map(n->n.get("code").toString()).distinct().toArray(String[]::new);
        var products=db.queryForList("""
            SELECT id,code,upper(btrim(code)) AS k,version,enabled,audit_status FROM md_product
            WHERE upper(btrim(code))=ANY(?::text[]) ORDER BY id
            """+(commit ? " FOR UPDATE" : ""),(Object)codes);
        var byCode=products.stream().collect(Collectors.groupingBy(p->p.get("k")));
        var ids=products.stream().map(p->p.get("id")).toArray(UUID[]::new);
        var previous=new HashMap<UUID,List<Item>>();
        var brands=new HashMap<UUID,Set<String>>();
        String sql=vehicle ? "SELECT *,'' oe_no,'' oe_no_norm FROM md_product_vehicle" :
            "SELECT *,null::uuid model_id,'' name_zh,'' name_en,'' zh_key,'' en_key FROM md_product_oe";
        db.query(sql+" WHERE product_id=ANY(?::uuid[]) ORDER BY sort_no,id",r->{
            if (!vehicle && "BRAND".equals(r.getString("number_kind"))) {
                brands.computeIfAbsent(r.getObject("product_id",UUID.class),k->new HashSet<>()).add(r.getString("oe_no_norm"));
                return;
            }
            previous.computeIfAbsent(r.getObject("product_id",UUID.class),k->new ArrayList<>()).add(
                new Item(r.getObject("id",UUID.class),r.getObject("model_id",UUID.class),
                    Objects.toString(r.getString("name_zh"),""),Objects.toString(r.getString("name_en"),""),
                    r.getString("oe_no"),r.getString("zh_key"),r.getString("en_key"),r.getString("oe_no_norm"),
                    r.getBoolean("is_primary"),r.getInt("sort_no"),Objects.toString(r.getString("remark"),"")));
        },(Object)ids);
        var dictionary=new TreeMap<UUID,Long>();
        var index=new HashMap<String,Set<Model>>();
        if (vehicle) {
            var terms=normalized.stream().flatMap(n->java.util.stream.Stream.of(n.get("z"),n.get("e")))
                .filter(v->!"".equals(v)).distinct().toArray(String[]::new);
            db.query("""
                SELECT * FROM md_vehicle_model WHERE enabled AND
                (zh_key=ANY(?::text[]) OR en_key=ANY(?::text[]) OR aliases && ?::text[])
                """,r->{
                var model=new Model(r.getObject("id",UUID.class),r.getString("name_zh"),r.getString("name_en"),
                    r.getString("zh_key"),r.getString("en_key"),List.of((String[])r.getArray("aliases").getArray()));
                dictionary.put(model.id,r.getLong("version"));
                var names=new ArrayList<>(model.aliases);
                Collections.addAll(names,model.z,model.e);
                for (var name:names) index.computeIfAbsent(name,k->new HashSet<>()).add(model);
            },terms,terms,terms);
        }
        var warnings=new ArrayList<String>();
        var collisions=new ArrayList<String>();
        var sources=new TreeMap<String,Set<String>>();
        var originals=new HashMap<String,String>();
        var batches=new LinkedHashMap<String,List<Integer>>();
        for (int i=0;i<input.size();i++) {
            if (!rows.get(i).valid()) continue;
            String code=normalized.get(i).get("code").toString();
            var found=byCode.getOrDefault(code,List.of());
            if (found.size()!=1) rows.set(i,fail(rows.get(i),"code","物料编码不存在或匹配多个物料"));
            else if (!Boolean.TRUE.equals(found.getFirst().get("enabled")) ||
                    !Set.of("DRAFT","AUDITED","APPROVED").contains(found.getFirst().get("audit_status")))
                rows.set(i,fail(rows.get(i),"code","物料已停用或状态不允许维护"));
            else batches.computeIfAbsent(code,k->new ArrayList<>()).add(i);
        }
        var groups=new ArrayList<Group>();
        var differences=new ArrayList<Diff>();
        for (var batch:batches.entrySet()) {
            var p=byCode.get(batch.getKey()).getFirst();
            var id=(UUID)p.get("id");
            String code=p.get("code").toString();
            var before=previous.getOrDefault(id,List.of());
            var next=new ArrayList<Item>();
            if (!mode.equals("REPLACE")) next.addAll(before);
            var seen=new ArrayList<Item>();
            var added=new ArrayList<String>();
            var changed=new ArrayList<String>();
            boolean requested=false;
            for (int i:batch.getValue()) {
                var row=rows.get(i);
                var data=row.payload();
                var n=normalized.get(i);
                String z=n.get("z").toString(),e=n.get("e").toString(),key=n.get("oe").toString();
                String zh=data.getOrDefault("nameZh",""),en=data.getOrDefault("nameEn",""),oe=data.getOrDefault("oeNo","");
                UUID model=null;
                if (vehicle) {
                    if (z.isEmpty() && e.isEmpty()) {
                        rows.set(i,fail(row,"nameZh","中英文车型至少填一项"));
                        continue;
                    }
                    var matches=new HashSet<>(index.getOrDefault(z,Set.of()));
                    matches.addAll(index.getOrDefault(e,Set.of()));
                    var m=matches.size()==1?matches.iterator().next():null;
                    if (m!=null && (z.isEmpty() || z.equals(m.z) || m.aliases.contains(z))
                            && (e.isEmpty() || e.equals(m.e) || m.aliases.contains(e))) {
                        model=m.id;
                        zh=m.zh; en=m.en; z=m.z; e=m.e;
                    } else warnings.add("第 "+row.rowNo()+" 行 "+code+(matches.isEmpty()?" 新车型，未入字典":" 字典有歧义或双语冲突，保留原文"));
                } else {
                    if (key.isEmpty()) {
                        rows.set(i,fail(row,"oeNo","请输入有效 OE 号"));
                        continue;
                    }
                    if (brands.getOrDefault(id,Set.of()).contains(key)) {
                        rows.set(i,fail(row,"oeNo","该号码已是本物料的品牌号，不能重复导入为 OE 号"));
                        continue;
                    }
                    sources.computeIfAbsent(key,k->new TreeSet<>()).add(code);
                    originals.putIfAbsent(key,oe);
                }
                boolean primary="是".equals(data.get("primary"));
                var item=new Item(null,model,zh,en,oe,z,e,key,primary,Integer.parseInt(data.getOrDefault("sortNo","0")),data.getOrDefault("remark",""));
                var matches=next.stream().filter(item::matches).toList();
                String field=vehicle?"nameZh":"oeNo";
                if (primary && requested) rows.set(i,fail(row,"primary","同一物料只能指定一个主条"));
                else if (seen.stream().anyMatch(item::matches)) rows.set(i,fail(row,field,"同一物料存在重复明细"));
                else if (matches.size()>1) rows.set(i,fail(row,field,"匹配多条明细，请补全双语车型"));
                else if (!matches.isEmpty() && mode.equals("ADD")) rows.set(i,fail(row,field,"明细已存在，请核对新增内容"));
                else if (primary && next.stream().anyMatch(Item::primary) && (matches.isEmpty() || !matches.getFirst().primary))
                    rows.set(i,fail(row,"primary","已有主条，请在适配页手动更换"));
                else if (matches.isEmpty()) {
                    next.add(item);
                    added.add(item.label());
                } else {
                    var old=matches.getFirst();
                    var filled=old.fill(item);
                    next.set(next.indexOf(old),filled);
                    if (!old.equals(filled)) changed.add(old.label()+" → "+filled.label()+
                        (old.remark.equals(filled.remark)?"":"（补备注）"));
                }
                seen.add(item);
                requested|=primary;
            }
            if (next.isEmpty()) continue;
            if (next.stream().noneMatch(Item::primary)) {
                var winner=next.stream().min(Comparator.comparingInt(Item::sort)).orElseThrow();
                next.set(next.indexOf(winner),winner.main());
            }
            groups.add(new Group(id,code,((Number)p.get("version")).longValue(),before,next));
            differences.add(new Diff(code,added,changed,mode.equals("REPLACE")?before.stream().map(Item::label).toList():List.of(),
                main(before),main(next)));
        }
        if (!sources.isEmpty()) {
            db.query("""
                SELECT o.oe_no_norm,p.code FROM md_product_oe o JOIN md_product p ON p.id=o.product_id
                WHERE o.oe_no_norm=ANY(?::text[])
                """,r->{sources.get(r.getString(1)).add(r.getString(2));},(Object)sources.keySet().toArray(String[]::new));
            sources.forEach((key,set)->{
                if (set.size()>1) collisions.add(originals.get(key)+" 涉及物料 "+String.join("、",set));
            });
        }
        return new Result(rows,new Plan(type,dictionary,groups,new Summary(mode,differences,warnings,collisions,duplicate)));
    }

    void apply(Plan plan,UUID actor) {
        boolean vehicle=plan.type.equals("productVehicle");
        String table=vehicle?"md_product_vehicle":"md_product_oe";
        for (Group g:plan.groups) {
            if (g.before.equals(g.after)) continue;
            if (plan.summary.mode.equals("REPLACE")) db.update("DELETE FROM "+table+" WHERE product_id=?"+(vehicle?"":" AND number_kind='OE'"),g.id);
            for (Item r:g.after) {
                if (r.id!=null && g.before.contains(r)) continue;
                if (r.id!=null) {
                    String update="UPDATE "+table+" SET version=version+1,updated_by=?,updated_at=now(),remark=nullif(btrim(?),''),is_primary=?";
                    if (vehicle) db.update(update+",model_id=?,name_zh=nullif(btrim(?),''),name_en=nullif(btrim(?),'') WHERE id=?",actor,r.remark,r.primary,r.model,r.zh,r.en,r.id);
                    else db.update(update+" WHERE id=?",actor,r.remark,r.primary,r.id);
                } else {
                    String insert="INSERT INTO "+table+"(product_id,is_primary,sort_no,remark,created_by,updated_by,";
                    if (vehicle) db.update(insert+"model_id,name_zh,name_en) VALUES (?,?,?,nullif(btrim(?),''),?,?,?,nullif(btrim(?),''),nullif(btrim(?),''))",g.id,r.primary,r.sort,r.remark,actor,actor,r.model,r.zh,r.en);
                    else db.update(insert+"oe_no) VALUES (?,?,?,nullif(btrim(?),''),?,?,?)",g.id,r.primary,r.sort,r.remark,actor,actor,r.oe);
                }
            }
            FitmentNormalizer.check(db.update("""
                UPDATE md_product SET version=version+1,updated_by=?,updated_at=now(),
                oe_no=(SELECT oe_no FROM md_product_oe WHERE product_id=? AND number_kind='OE' AND is_primary)
                WHERE id=? AND version=?
                """,actor,g.id,g.id,g.version)==1,"物料已更新");
        }
    }
}
