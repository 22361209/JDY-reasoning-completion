package com.bld.erp.masterdata.application;

import com.bld.erp.masterdata.application.MasterDataImportService.StoredRow;
import com.bld.erp.masterdata.application.MasterDataImportWorkbookService.RowError;
import com.bld.erp.shared.application.CsvSafety;
import org.springframework.web.server.ResponseStatusException;
import com.bld.erp.system.tenant.TenantJdbc;
import java.math.*;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

@Service
public record PartnerPriceImportService(TenantJdbc db) {
    public record Summary(int added,int changed,int unchanged,int errors,int metadataChanged,
                          boolean requiresHighImpactConfirm) {
        boolean effective() { return added+changed+metadataChanged>0; }
    }
    record Plan(List<StoredRow> rows,Summary summary) {}
    private static final List<String> KEYS=List.of("code","product","external","name","preferred","currency",
        "price","included","rate","reason");
    private static String side(String type) { return type.startsWith("customer")?"CUSTOMER":"SUPPLIER"; }

    private Map<String,String> input(StoredRow row) {
        var values=new LinkedHashMap<String,String>();
        for (var key : KEYS) {
            String value = row.payload().getOrDefault(key, "");
            values.put(key, switch (key) {
                case "code", "product" -> MasterCodePolicy.importInternal(value);
                case "reason" -> value; // Validate per row, not while streaming the file.
                // Preserve workbook trimming for external text too. Only externalKeys computes its matching key.
                default -> MasterCodePolicy.stripUnicodeWhitespace(value);
            });
        }
        for (String key:KEYS) {
            String raw=row.payload().get("_raw."+key);
            if (raw!=null && !row.valid()) values.put("_raw."+key,raw);
        }
        return values;
    }

    private static void tag(Map<String,String> p,String key,Object value) {
        p.put("_"+key,Objects.toString(value,""));
    }

    private static BigDecimal net(BigDecimal price,boolean included,BigDecimal rate) {
        return included?price.divide(BigDecimal.ONE.add(rate.movePointLeft(2)),PartnerPriceRules.SCALE,RoundingMode.HALF_UP):price;
    }

    private static void classify(Map<String,String> p,Map<String,Object> old) {
        var price=new BigDecimal(p.get("price"));
        var rate=new BigDecimal(p.get("rate"));
        boolean included=p.get("included").equals("是");
        var before=(BigDecimal)old.get("unit_price");
        boolean high=price.signum()==0;
        String kind="NEW";
        if (before!=null) {
            var tax=(BigDecimal)old.get("tax_rate");
            boolean inc=(Boolean)old.get("tax_included");
            boolean taxChange=inc!=included || tax.compareTo(rate)!=0;
            kind=taxChange || price.compareTo(before)!=0?"PRICE_CHANGE":"UNCHANGED";
            p.put("oldPrice",before.toPlainString());
            p.put("oldTax",(inc?"含税":"未税")+tax.toPlainString()+"%");
            if (taxChange) {
                p.put("netComparison",net(before,inc,tax).toPlainString()+" → "+net(price,included,rate).toPlainString());
                // Cross-multiply the tax divisors so rounding never decides the threshold.
                var base=before.multiply(included?BigDecimal.ONE.add(rate.movePointLeft(2)):BigDecimal.ONE);
                var next=price.multiply(inc?BigDecimal.ONE.add(tax.movePointLeft(2)):BigDecimal.ONE);
                var netDelta=next.subtract(base).movePointRight(2);
                p.put("netDeltaPercent",base.signum()==0?"不可比":netDelta.divide(base,2,RoundingMode.HALF_UP).toPlainString()+"%");
                high|=netDelta.abs().compareTo(base.multiply(BigDecimal.valueOf(20)))>=0;
            }
            var delta=price.subtract(before).movePointRight(2);
            p.put("deltaPercent",before.signum()==0?"不可比":delta.divide(before,4,RoundingMode.HALF_UP).toPlainString()+"%");
            high|=before.signum()==0 || delta.abs().compareTo(before.multiply(BigDecimal.valueOf(20)))>=0;
            tag(p,"priceVersion",old.get("version"));
            tag(p,"priceId",old.get("id"));
        }
        p.put("kind",kind);
        p.put("requiresHighImpactConfirm",String.valueOf(high && !kind.equals("UNCHANGED")));
    }

    private Map<String,Map<String,Object>> masters(String table,List<Map<String,String>> data,String field,String lock) {
        var codes=data.stream().map(p->p.get(field)).distinct().toList();
        return db.queryForList("SELECT id,code,version,enabled,audit_status FROM "+table+" WHERE code IN ("+
            String.join(",",Collections.nCopies(codes.size(),"?"))+") ORDER BY id"+lock,codes.toArray()).stream()
            .collect(Collectors.toMap(r->r.get("code").toString(),r->r));
    }

    private static void error(List<RowError> errors,int no,String field,String message,Map<String,String> p) {
        errors.add(new RowError(no,field,"PRICE_IMPORT",message,p.get(field)));
    }

    Plan plan(String type,List<StoredRow> rows,boolean locking) {
        var data=rows.stream().map(this::input).toList();
        String side=side(type), lock=locking?" FOR UPDATE":"";
        var partners=masters("md_"+side.toLowerCase(Locale.ROOT),data,"code",lock);
        var products=masters("md_product",data,"product",lock);
        var mappings=new HashMap<List<String>,Map<String,Object>>();
        var groups=new HashMap<List<String>,List<String>>();
        var defaults=new HashMap<List<String>,String>();
        var prices=new HashMap<List<String>,Map<String,Object>>();
        if (!partners.isEmpty()) {
            var ids=partners.values().stream().map(r->r.get("id")).toList();
            var params=new ArrayList<Object>(ids);
            params.add(side);
            var condition="partner_id IN ("+String.join(",",Collections.nCopies(ids.size(),"?"))+") AND partner_type=?";
            for (var m:db.queryForList("SELECT * FROM md_product_partner_code WHERE "+condition+" ORDER BY id"+lock,params.toArray())) {
                String owner=m.get("partner_id").toString(), norm=m.get("partner_code_norm").toString();
                var group=List.of(owner,m.get("product_id").toString());
                groups.computeIfAbsent(group,k->new ArrayList<>()).add(m.get("id")+":"+m.get("version")+":"+m.get("is_default")+":"+m.get("enabled"));
                if (Boolean.TRUE.equals(m.get("is_default"))) defaults.put(group,norm);
                mappings.merge(List.of(owner,norm),m,(a,b)->Boolean.TRUE.equals(a.get("enabled"))?a:b);
            }
            for (var price:db.queryForList("SELECT * FROM md_product_partner_price WHERE mapping_id IN "+
                    "(SELECT id FROM md_product_partner_code WHERE "+condition+") ORDER BY mapping_id,currency_code"+lock,params.toArray()))
                prices.put(List.of(price.get("mapping_id").toString(),price.get("currency_code").toString()),price);
        }
        var norms = MasterCodePolicy.externalKeys(db, data.stream().map(p -> p.get("external")).toList());
        var currencies=new HashMap<List<String>,Integer>();
        var metadata=new HashMap<List<String>,Set<List<String>>>();
        var preferred=new HashMap<List<String>,Set<String>>();
        var unset=new HashSet<List<String>>();
        for (int i=0;i<data.size();i++) {
            var p=data.get(i);
            String code=p.get("code"), norm=norms.get(i);
            tag(p,"norm",norm);
            currencies.merge(List.of(code,norm,p.get("currency")),1,Integer::sum);
            metadata.computeIfAbsent(List.of(code,norm),k->new HashSet<>()).add(List.of(p.get("product"),p.get("name"),p.get("preferred")));
            if ("是".equals(p.get("preferred"))) preferred.computeIfAbsent(List.of(code,p.get("product")),k->new HashSet<>()).add(norm);
            else unset.add(List.of(code,p.get("product"),norm));
        }
        var snapshots=new HashMap<List<String>,String>();
        var output=new ArrayList<StoredRow>();
        int added=0,changed=0,same=0,invalid=0;
        boolean high=false;
        var edits=new HashSet<List<String>>();
        for (int i=0;i<data.size();i++) {
            var p=data.get(i);
            int no=rows.get(i).rowNo();
            var errors=new ArrayList<>(rows.get(i).errors());
            String code=p.get("code"), product=p.get("product"), norm=norms.get(i), currency=p.get("currency");
            for (String key:List.of("code","product","external")) {
                if (MasterCodePolicy.invalidImportCode(p.get(key)))
                    error(errors,no,key,"编码不能为空或科学计数法",p);
            }
            for (String key:List.of("preferred","included"))
                if (!Set.of("是","否").contains(p.get(key))) error(errors,no,key,"请填是或否",p);
            try { PartnerPriceRules.currency(currency); }
            catch (IllegalArgumentException e) { error(errors,no,"currency","不支持的币种",p); }
            if (!PartnerPriceRules.priceLiteral(p.get("price")) || !PartnerPriceRules.validPrice(new BigDecimal(p.get("price"))))
                error(errors,no,"price","单价须为非负数，整数最多12位、小数最多6位",p);
            if (!PartnerPriceRules.rateLiteral(p.get("rate")) || !PartnerPriceRules.validRate(new BigDecimal(p.get("rate"))))
                error(errors,no,"rate","税率须为0至100，最多4位小数",p);
            if (errors.stream().noneMatch(e -> "reason".equals(e.field())
                    && ("REQUIRED".equals(e.code()) || "CELL_ERROR".equals(e.code())))) {
                try {
                    p.put("reason", PartnerPriceRules.requiredReason(p.get("reason")));
                } catch (ResponseStatusException invalidReason) {
                    p.put("_raw.reason", rows.get(i).payload().getOrDefault("_raw.reason", p.get("reason")));
                    error(errors,no,"reason",invalidReason.getReason(),p);
                }
            }
            if (currencies.get(List.of(code,norm,currency))>1) error(errors,no,"currency","同一对照币种重复",p);
            if (metadata.get(List.of(code,norm)).size()>1) error(errors,no,"external","同一编码的物料、名称或默认设置冲突",p);
            if (preferred.getOrDefault(List.of(code,product),Set.of()).size()>1 && "是".equals(p.get("preferred")))
                error(errors,no,"preferred","同一物料存在多个默认编码",p);
            for (String key:List.of("code","product")) {
                var master=(key.equals("code")?partners:products).get(p.get(key));
                if (master==null || !Boolean.TRUE.equals(master.get("enabled")) || !"AUDITED".equals(master.get("audit_status")))
                    error(errors,no,key,(key.equals("code")?"往来方":"物料")+"不存在、未审核或已停用",p);
                else {
                    tag(p,key,master.get("id"));
                    tag(p,key+"Version",master.get("version"));
                }
            }
            if (errors.isEmpty()) {
                var group=List.of(p.get("_code"),p.get("_product"));
                tag(p,"group",snapshots.computeIfAbsent(group,g->FitmentNormalizer.digest(groups.getOrDefault(g,List.of()))));
                var current=defaults.get(group);
                boolean wanted="是".equals(p.get("preferred"));
                if (wanted && current!=null && !norm.equals(current) && !unset.contains(List.of(code,product,current)))
                    error(errors,no,"preferred","已有默认编码，请在文件中明确取消原默认",p);
                var mapping=mappings.get(List.of(p.get("_code"),norm));
                if (mapping!=null && (!mapping.get("product_id").toString().equals(p.get("_product")) || !Boolean.TRUE.equals(mapping.get("enabled"))))
                    error(errors,no,"external",(side.equals("CUSTOMER")?"客户料号":"供应商料号")+"已绑定其他物料或已停用",p);
                if (mapping!=null && errors.isEmpty()) {
                    tag(p,"mapping",mapping.get("id"));
                    tag(p,"version",mapping.get("version"));
                    p.put("oldName",Objects.toString(mapping.get("partner_product_name"),""));
                    p.put("oldPreferred",Boolean.TRUE.equals(mapping.get("is_default"))?"是":"否");
                    if (!p.get("oldName").equals(p.get("name")) || !p.get("oldPreferred").equals(p.get("preferred")))
                        p.put("metadataChanged","true");
                }
                if (errors.isEmpty()) classify(p,prices.getOrDefault(List.of(p.getOrDefault("_mapping",""),currency),Map.of()));
            }
            if (!errors.isEmpty()) { p.put("kind","ERROR"); invalid++; }
            else {
                if (p.containsKey("metadataChanged")) edits.add(List.of(code,norm));
                high|=Boolean.parseBoolean(p.get("requiresHighImpactConfirm"));
                switch (p.get("kind")) {
                    case "NEW" -> added++;
                    case "PRICE_CHANGE" -> changed++;
                    default -> same++;
                }
            }
            output.add(new StoredRow(no,p,errors));
        }
        return new Plan(output,new Summary(added,changed,same,invalid,edits.size(),high));
    }

    void apply(String type,Plan plan,UUID batch,UUID actor,String username) {
        var ids=new HashMap<List<String>,UUID>();
        for (var row:plan.rows().stream().sorted(Comparator.comparing(r->r.payload().get("preferred").equals("是"))).toList()) {
            var p=row.payload();
            var key=List.of(p.get("_code"),p.get("_norm"));
            boolean preferred="是".equals(p.get("preferred"));
            UUID id=ids.get(key);
            if (id==null) {
                if (p.containsKey("_mapping")) {
                    id=UUID.fromString(p.get("_mapping"));
                    if (p.containsKey("metadataChanged"))
                        db.update("UPDATE md_product_partner_code SET partner_product_name=?,is_default=?,updated_by=?,updated_at=now(),version=version+1 WHERE id=?",
                            p.get("name"),preferred,actor,id);
                } else {
                    String owner=type.startsWith("customer")?"customer_id":"supplier_id";
                    id=db.queryForObject("INSERT INTO md_product_partner_code(partner_type,"+owner+
                        ",product_id,partner_product_code,partner_product_name,is_default,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?) RETURNING id",
                        UUID.class,side(type),UUID.fromString(p.get("_code")),UUID.fromString(p.get("_product")),p.get("external"),p.get("name"),preferred,actor,actor);
                }
                ids.put(key,id);
            }
            if ("UNCHANGED".equals(p.get("kind"))) continue;
            var price=new BigDecimal(p.get("price"));
            PartnerPriceWriter.put(db,id,PartnerPriceRules.currency(p.get("currency")),new PartnerPriceWriter.Price(price,
                "是".equals(p.get("included")),new BigDecimal(p.get("rate")),p.get("reason"),UUID.randomUUID(),
                p.containsKey("_priceVersion")?Long.valueOf(p.get("_priceVersion")):null,price.signum()==0),actor,username,batch);
        }
    }

    private static String csv(String value,boolean code) {
        if (value==null || value.isEmpty()) return "\"\"";
        String prefix=code || CsvSafety.startsFormula(value) || !value.isEmpty() && Character.isISOControl(value.charAt(0))?"'":"";
        int max=32767-prefix.length();
        if (value.length()>max) value=value.substring(0,Character.isHighSurrogate(value.charAt(max-1))?max-1:max);
        return "\""+prefix+value.replace("\"","\"\"")+"\"";
    }

    byte[] receipt(String title,Plan plan,MasterDataImportService.JobStatus status) {
        String state=switch (status) {
            case CONFIRMED -> "已导入";
            case INVALID -> "预检未通过";
            case STALE -> "资料已变化，整批未写入，请重新预检";
            case FAILED -> "导入失败";
            default -> "待确认";
        };
        var out=new StringBuilder("\ufeff"+title+"编码,物料编码,"+title+"料号,"+title+"品名,是否默认,币种,单价,是否含税,税率,调价原因,行号,批次状态,结果,错误\r\n");
        for (var row:plan.rows()) {
            for (int i=0;i<KEYS.size();i++) out.append(csv(row.payload().getOrDefault("_raw."+KEYS.get(i),row.payload().get(KEYS.get(i))),i<3)).append(',');
            String result=switch (row.payload().get("kind")) {
                case "NEW" -> "新增";
                case "PRICE_CHANGE" -> "调价";
                case "UNCHANGED" -> row.payload().containsKey("metadataChanged")?"仅资料变更":"未变更";
                default -> "错误";
            };
            out.append(row.rowNo()).append(',').append(state).append(',').append(result).append(',')
                .append(csv(row.errors().stream().map(RowError::message).collect(Collectors.joining("，")),false)).append("\r\n");
        }
        return out.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }
}
