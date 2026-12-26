package com.bld.erp.sales.catalog;

import com.bld.erp.system.tenant.*;
import com.bld.erp.system.security.*;
import com.bld.erp.shared.application.*;
import com.bld.erp.sales.catalogcore.*;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import com.bld.erp.masterdata.application.FitmentWriteLock;
import com.bld.erp.masterdata.application.ProductAttachmentValidator;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import java.io.*;
import com.bld.erp.masterdata.application.MasterDataFields;
import com.bld.erp.masterdata.application.PartnerPriceWriter.DecimalLiteral;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;

@Service
public class CatalogService {
    private final TenantJdbc db;
    private final OperationLogService logs;
    public CatalogService(TenantJdbc db,OperationLogService logs) { this.db=db; this.logs=logs; }

    public record Filter(String q,String number,String brand,String item,String model,String state,
                         Boolean visibleZh,Boolean visibleEn,Integer page,Integer size) {}
    public record Profile(Long expectedVersion,String brandSeries,String brandSeriesEn,String itemNameZh,
                          String itemNameEn,String productState,String productStateEn,
                          boolean catalogVisibleZh,boolean catalogVisibleEn) {}
    public record Packaging(Long expectedVersion,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal netWeightKg,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal grossWeightKg,Integer packQty,
                            String outerBoxSpec,String innerBagSpec,@JsonDeserialize(using=DecimalLiteral.Measurement.class) BigDecimal unitVolumeCbm) {}
    public record Price(Long expectedVersion,@JsonDeserialize(using=DecimalLiteral.class) BigDecimal standardCatalogPrice) {}
    public record Feedback(UUID productId,Long expectedVersion,String number,String kind) {}

    private static final String BASE="""
        FROM md_product p LEFT JOIN sales_catalog_profile c ON c.product_id=p.id
        LEFT JOIN LATERAL (
          SELECT string_agg(oe_no,chr(10) ORDER BY is_primary DESC,sort_no,id) FILTER (WHERE number_kind='OE') oe1,
                 string_agg(oe_no,chr(10) ORDER BY sort_no,id) FILTER (WHERE number_kind='BRAND') oe2
          FROM md_product_oe WHERE product_id=p.id
        ) o ON true
        """;

    List<Map<String,Object>> materials(boolean prices) {
        return db.queryForList("""
            SELECT p.id,p.code,p.enabled,p.version,p.unit,coalesce(c.version,0) revision,
              coalesce(c.brand_series,p.brand,'') brand,o.oe1,o.oe2
            """+(prices?",c.standard_catalog_price AS \"standardCatalogPrice\" ":" ")+BASE+" ORDER BY p.id");
    }

    public List<Map<String,Object>> list(Filter f,boolean prices) {
        int page=Objects.requireNonNullElse(f.page,1), size=Objects.requireNonNullElse(f.size,100);
        check(page>=1 && page<=100000 && size>=1 && size<=500,"分页无效");
        String sql="""
            SELECT p.id AS "productId", p.code AS bld,p.name,p.unit,p.spec,p.enabled,p.version,
              coalesce(c.version,0) AS "profileVersion",coalesce(c.brand_series,p.brand) AS "brandSeries",
              c.brand_series_en AS "brandSeriesEn",coalesce(c.item_name_zh,p.name) AS "itemNameZh",
              c.item_name_en AS "itemNameEn",c.product_state AS "productState",c.product_state_en AS "productStateEn",
              coalesce(c.catalog_visible_zh,true) AS "catalogVisibleZh",coalesce(c.catalog_visible_en,true) AS "catalogVisibleEn",
              o.oe1 AS "oeNo1",o.oe2 AS "oeNo2",v.zh AS "modelsZh",v.en AS "modelsEn",
              p.net_weight_kg::text AS "netWeightKg",p.gross_weight_kg::text AS "grossWeightKg",
              p.pack_qty AS "packQty",p.outer_box_spec AS "outerBoxSpec",p.inner_bag_spec AS "innerBagSpec",
              p.unit_volume_cbm::text AS "unitVolumeCbm",p.image_file_data IS NOT NULL AS "hasImage",count(*) over() AS total
            """+(prices?",c.standard_catalog_price AS \"standardCatalogPrice\" ":" ")
            +BASE+"""
            LEFT JOIN LATERAL (
              SELECT string_agg(name_zh,chr(10) ORDER BY sort_no,id) zh,
                     string_agg(name_en,chr(10) ORDER BY sort_no,id) en
              FROM md_product_vehicle WHERE product_id=p.id
            ) v ON true
            WHERE strpos(lower(concat_ws(' ',p.code,p.name,p.spec,p.brand,c.brand_series,c.brand_series_en,
                      c.item_name_zh,c.item_name_en,c.product_state,c.product_state_en,v.zh,v.en,o.oe1,o.oe2)),lower(?))>0
              AND strpos(oe_key_v1(concat_ws(' ',p.code,o.oe1,o.oe2)),oe_key_v1(?))>0
              AND strpos(lower(concat_ws(' ',p.brand,c.brand_series,c.brand_series_en)),lower(?))>0
              AND strpos(lower(concat_ws(' ',p.name,c.item_name_zh,c.item_name_en)),lower(?))>0
              AND strpos(lower(concat_ws(' ',v.zh,v.en)),lower(?))>0
              AND strpos(lower(concat_ws(' ',c.product_state,c.product_state_en)),lower(?))>0
              AND coalesce(c.catalog_visible_zh,true)=coalesce(?::boolean,c.catalog_visible_zh,true)
              AND coalesce(c.catalog_visible_en,true)=coalesce(?::boolean,c.catalog_visible_en,true)
            ORDER BY p.code,p.id LIMIT ? OFFSET ?
            """;
        return db.queryForList(sql,clean(f.q),clean(f.number),clean(f.brand),clean(f.item),clean(f.model),clean(f.state),
                f.visibleZh,f.visibleEn,size,(page-1)*size);
    }

    private static boolean cleanLength(String s,int max) { return s==null || s.length()<=max; }
    private static String clean(String s) { return Objects.toString(s,"").strip(); }

    public byte[] picture(UUID product) {
        var rows=db.queryForList("SELECT image_file_names,image_file_data FROM md_product WHERE id=?",product);
        byte[] data=rows.isEmpty()?null:picture(rows.getFirst());
        if (data==null) throw new ResponseStatusException(NOT_FOUND,"产品图片不存在");
        return data;
    }

    private byte[] picture(Map<String,Object> row) {
        return ProductAttachmentValidator.catalogImage((String)row.get("image_file_names"),(String)row.get("image_file_data"));
    }

    @TenantTransactional(readOnly=true,isolation=org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public List<CatalogExcelExporter.Product> export(Filter f,boolean english) {
        Filter visible=new Filter(f.q,f.number,f.brand,f.item,f.model,f.state,
            english?f.visibleZh:Boolean.TRUE,english?Boolean.TRUE:f.visibleEn,f.page,Objects.requireNonNullElse(f.size,500));
        var products=new ArrayList<CatalogExcelExporter.Product>();
        var rows=list(visible,false);
        if (rows.isEmpty()) return products;
        check(f.size!=null || f.page!=null || (long)rows.getFirst().get("total")<=500,"目录过大，请分页导出");
        UUID[] ids=rows.stream().map(r->(UUID)r.get("productId")).toArray(UUID[]::new);
        long size=db.queryForObject("SELECT coalesce(sum(octet_length(image_file_data)),0) FROM md_product WHERE id=ANY(?::uuid[])",
            Long.class,(Object)ids);
        check(size<=48L*1024*1024,"图片过多，请分页导出");
        var images=new HashMap<UUID,byte[]>();
        db.queryForList("SELECT id,image_file_names,image_file_data FROM md_product WHERE id=ANY(?::uuid[]) AND image_file_data IS NOT NULL",
            (Object)ids).forEach(row->images.put((UUID)row.get("id"),picture(row)));
        for (var r:rows) {
            String suffix=english?"En":"Zh";
            var image=images.get(r.get("productId"));
            products.add(new CatalogExcelExporter.Product((String)r.get("bld"),
                Objects.toString(r.get(english?"brandSeriesEn":"brandSeries"),(String)r.get("brandSeries")),
                Objects.toString(r.get("itemName"+suffix),(String)r.get("name")),
                (String)r.get("models"+suffix),(String)r.get("oeNo1"),(String)r.get("oeNo2"),image));
        }
        return products;
    }

    private void lock(UUID id,Long version) {
        check(id!=null && version!=null && version>=0,"请选择物料及版本");
        current(!db.queryForList("SELECT id FROM md_product WHERE id=? FOR UPDATE",id).isEmpty());
    }

    @TenantTransactional
    public long profile(UUID id,Profile p) {
        check(cleanLength(p.brandSeries,120) && cleanLength(p.brandSeriesEn,120)
            && cleanLength(p.itemNameZh,200) && cleanLength(p.itemNameEn,200)
            && cleanLength(p.productState,80) && cleanLength(p.productStateEn,80),"品牌、品名或状态过长");
        lock(id,p.expectedVersion);
        int count=db.update("""
            INSERT INTO sales_catalog_profile(product_id,brand_series,brand_series_en,item_name_zh,item_name_en,
                 product_state,product_state_en,catalog_visible_zh,catalog_visible_en)
            SELECT ?,?,?,?,?,?,?,?,? WHERE ?=0 OR EXISTS(SELECT FROM sales_catalog_profile WHERE product_id=?)
            ON CONFLICT(product_id) DO UPDATE SET brand_series=excluded.brand_series,brand_series_en=excluded.brand_series_en,
                 item_name_zh=excluded.item_name_zh,item_name_en=excluded.item_name_en,product_state=excluded.product_state,
                 product_state_en=excluded.product_state_en,catalog_visible_zh=excluded.catalog_visible_zh,
                 catalog_visible_en=excluded.catalog_visible_en,version=sales_catalog_profile.version+1,updated_at=now()
            WHERE sales_catalog_profile.version=?
            """,id,p.brandSeries,p.brandSeriesEn,p.itemNameZh,p.itemNameEn,p.productState,p.productStateEn,
                p.catalogVisibleZh,p.catalogVisibleEn,p.expectedVersion,id,p.expectedVersion);
        current(count==1);
        audit(logs,"CATALOG_PROFILE","sales_catalog_profile",id);
        return p.expectedVersion+1;
    }

    @TenantTransactional
    public long price(UUID id,Price price) {
        lock(id,price.expectedVersion);
        var n=price.standardCatalogPrice;
        check(n==null || n.signum()>=0 && n.scale()<=6 && (long)n.precision()-n.scale()<=12,"含税单价无效");
        current(db.update("""
            INSERT INTO sales_catalog_profile(product_id,standard_catalog_price)
            SELECT ?,? WHERE ?=0 OR EXISTS(SELECT FROM sales_catalog_profile WHERE product_id=?)
            ON CONFLICT(product_id) DO UPDATE SET standard_catalog_price=excluded.standard_catalog_price,
              version=sales_catalog_profile.version+1,updated_at=now() WHERE sales_catalog_profile.version=?
            """,id,n,price.expectedVersion,id,price.expectedVersion)==1);
        audit(logs,"CATALOG_PRICE","sales_catalog_profile",id);
        return price.expectedVersion+1;
    }

    @TenantTransactional
    public long packaging(UUID id,Packaging p,UUID actor) {
        MasterDataFields.validateWeights(p.netWeightKg,p.grossWeightKg);
        check(cleanLength(p.outerBoxSpec,60) && cleanLength(p.innerBagSpec,60),"包装规格不能超过 60 字符");
        var volume=p.unitVolumeCbm;
        check(volume==null || volume.signum()>=0 && volume.scale()<=8 && (long)volume.precision()-volume.scale()<=10,"体积无效");
        check(p.expectedVersion!=null && (p.packQty==null || p.packQty>0),"版本或装箱数无效");
        current(db.update("""
            UPDATE md_product SET net_weight_kg=?,gross_weight_kg=?,pack_qty=?,outer_box_spec=?,inner_bag_spec=?,
              unit_volume_cbm=?,updated_by=?,updated_at=now(),version=version+1 WHERE id=? AND version=?
            """,p.netWeightKg,p.grossWeightKg,p.packQty,p.outerBoxSpec,p.innerBagSpec,p.unitVolumeCbm,actor,id,p.expectedVersion)==1);
        audit(logs,"CATALOG_PACKAGING","md_product",id);
        return p.expectedVersion+1;
    }

    @TenantTransactional
    public long feedback(Feedback f,UUID actor) {
        FitmentWriteLock.acquire(db);
        lock(f.productId,f.expectedVersion);
        String number=required(f.number);
        check(number.length()<=120 && CatalogMatchEngine.split(number).size()==1 && ("BRAND".equals(f.kind)||"OE".equals(f.kind)),
            "请选择单个 OE 或品牌号");
        if ("BRAND".equals(f.kind)) number=CatalogMatchEngine.stripBrand(number).strip();
        var engine=InquiryService.engine(materials(false));
        check(!CatalogMatchEngine.normalize(number).isBlank(),"号码无效");
        current(engine.match(number).status()==CatalogMatchEngine.Status.UNMATCHED);
        current(db.queryForList("SELECT id FROM md_product_oe WHERE oe_no_norm=oe_key_v1(?) LIMIT 1",number).isEmpty());
        var product=db.queryForList("SELECT oe_no IS NULL FROM md_product WHERE id=? AND enabled",Boolean.class,f.productId);
        current(!product.isEmpty());
        boolean primary="OE".equals(f.kind) && product.getFirst();
        current(db.update("""
            UPDATE md_product SET version=version+1,updated_at=now(),updated_by=?,oe_no=coalesce(oe_no,?)
            WHERE id=? AND version=?
            """,actor,primary?number:null,f.productId,f.expectedVersion)==1);
        db.update("""
            INSERT INTO md_product_oe(product_id,oe_no,number_kind,created_by,updated_by,is_primary)
            VALUES(?,?,?,?,?,?)
            """,f.productId,number,f.kind,actor,actor,primary);
        audit(logs,"INQUIRY_FEEDBACK","md_product",f.productId);
        return f.expectedVersion+1;
    }
}
