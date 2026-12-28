package com.bld.erp.sales.catalog;

import com.bld.erp.sales.catalogcore.CatalogExcelExporter;
import com.bld.erp.shared.application.OperationLogService;
import com.bld.erp.system.tenant.TenantJdbc;
import com.bld.erp.system.tenant.TenantTransactional;
import java.io.IOException;
import com.bld.erp.shared.application.CatalogWriteReceipts;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static com.bld.erp.sales.catalog.CatalogAccess.*;
import static org.springframework.http.HttpStatus.*;

@Service
public class ExportTemplates {
    private static final int MAX_TEMPLATES=50;
    static final String MANAGE_TEMPLATE="system.print_template.manage";
    public record Layout(UUID requestId, UUID id, JsonNode version, String name, String language, String heading, String logo,
                         String contact, List<String> columns, boolean includePrice, boolean includePackaging,
                         boolean primary, boolean enabled) {}
    public record Choice(UUID id,String name,String language,boolean primary) {}
    private final TenantJdbc db;
    private final OperationLogService logs;
    private final CatalogWriteReceipts receipts;
    public ExportTemplates(TenantJdbc db, OperationLogService logs, CatalogWriteReceipts receipts) {
        this.db=db; this.logs=logs; this.receipts=receipts;
    }

    private static final String SELECT="""
        SELECT *, ARRAY(SELECT jsonb_array_elements_text(columns_json)) AS ordered_columns
        FROM export_template WHERE business_type='PRODUCT_CATALOG'
        """;
    private static final RowMapper<Layout> ROW=(rs,i)->new Layout(null,rs.getObject("id",UUID.class),
        com.fasterxml.jackson.databind.node.LongNode.valueOf(rs.getLong("version")),rs.getString("name"),rs.getString("language"),rs.getString("heading"),
        rs.getString("logo"),rs.getString("contact"),List.of((String[])rs.getArray("ordered_columns").getArray()),
        rs.getBoolean("include_price"),rs.getBoolean("include_packaging"),rs.getBoolean("is_default"),rs.getBoolean("enabled"));

    public record Summary(UUID id,long version,String name,String language,String heading,
                          boolean includePrice,boolean includePackaging,boolean primary,boolean enabled) {}

    public List<Summary> list(int page,int size) {
        check(page>=1 && page<=100000 && size>=1 && size<=100,"分页无效");
        return db.query("""
            SELECT id,version,name,language,heading,include_price,include_packaging,is_default,enabled
            FROM export_template WHERE business_type='PRODUCT_CATALOG'
            ORDER BY enabled DESC, language, is_default DESC, name, id LIMIT ? OFFSET ?
            """,(rs,i)->new Summary(rs.getObject(1,UUID.class),rs.getLong(2),rs.getString(3),rs.getString(4),
                rs.getString(5),rs.getBoolean(6),rs.getBoolean(7),rs.getBoolean(8),rs.getBoolean(9)),size,(page-1)*size);
    }

    public Layout detail(UUID id) {
        var rows=db.query(SELECT+" AND id=?",ROW,id);
        if (rows.isEmpty()) throw new ResponseStatusException(NOT_FOUND,"模板不存在");
        return rows.getFirst();
    }

    public List<Choice> choices(boolean prices) {
        return db.query("""
            SELECT id,name,language,is_default FROM export_template
            WHERE business_type='PRODUCT_CATALOG' AND enabled AND (? OR NOT include_price)
            ORDER BY language,is_default DESC,name,id LIMIT ?
            """,(rs,i)->new Choice(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),rs.getBoolean(4)),prices,MAX_TEMPLATES);
    }

    @TenantTransactional(readOnly=true)
    public Layout resolve(UUID id, boolean english, boolean prices) {
        var layouts=db.query(SELECT+" AND enabled AND language=? AND ((?::uuid IS NULL AND is_default) OR id=?)",
            ROW,english?"en":"zh",id,id);
        check(!layouts.isEmpty(),"所选语言的模板不存在或已停用，请重新选择");
        var layout=layouts.getFirst();
        if (layout.includePrice && !prices) throw new ResponseStatusException(FORBIDDEN,"无权导出目录价");
        return layout;
    }

    @TenantTransactional
    public UUID save(Layout value) {
        if (value.id!=null || value.version!=null && !value.version.isNull())
            check(value.version!=null && value.version.isIntegralNumber() && value.version.canConvertToLong()
                && value.version.longValue()>=0 && value.id!=null,"模板版本必须为非负整数，新增时请省略版本");
        return receipts.once(value.requestId,"CATALOG_TEMPLATE",value,UUID.class,()->persist(value));
    }

    private UUID persist(Layout value) {
        String language=required(value.language);
        check(Set.of("zh","en").contains(language),"请选择中文或英文");
        String name=required(value.name), heading=required(value.heading);
        check(name.length()<=80 && heading.length()<=160 && value.contact!=null && value.contact.length()<=240,"模板名、抬头或联系方式过长");
        check(!"en".equals(language) || (CatalogExcelExporter.englishText(heading).equals(heading)
            && CatalogExcelExporter.englishText(value.contact).equals(value.contact)), "英文模板的抬头和联系方式请使用英文");
        check(value.logo!=null && value.logo.length()<=350000,"Logo 不能超过 250 KB");
        if (!value.logo.isEmpty()) {
            try { CatalogExcelExporter.logo(value.logo); }
            catch (IOException | IllegalArgumentException e) { throw new ResponseStatusException(BAD_REQUEST,"请选择有效 PNG 或 JPEG Logo"); }
        }
        check(CatalogExcelExporter.valid(value.columns,value.includePrice,value.includePackaging),"列重复、缺失或不支持，请检查列和开关");
        check(!value.primary || value.enabled,"默认模板不能停用，请先指定其他默认模板");
        db.queryForList("SELECT pg_advisory_xact_lock(71010,437)");
        if (value.id==null) check(db.queryForObject("SELECT count(*) FROM export_template",Long.class)<MAX_TEMPLATES,
            "每个账套最多可保存 50 个导出模板，请编辑现有模板");
        UUID id=value.id==null?UUID.randomUUID():value.id;
        if (value.id!=null) {
            var rows=db.queryForList("""
                SELECT language, is_default FROM export_template
                WHERE business_type='PRODUCT_CATALOG' AND id=? AND version=? FOR UPDATE
                """,id,value.version.longValue());
            current(rows.size()==1);
            var before=rows.getFirst();
            check(!Boolean.TRUE.equals(before.get("is_default")) || value.primary && language.equals(before.get("language")),
                "请先指定同语言的其他默认模板");
        }
        if (value.primary) db.update("""
            UPDATE export_template SET is_default=false,version=version+1,updated_at=now()
            WHERE business_type='PRODUCT_CATALOG' AND language=? AND id<>? AND is_default
            """,language,id);
        String sql=value.id==null ? """
            INSERT INTO export_template(name,language,heading,logo,contact,columns_json,include_price,include_packaging,is_default,enabled,id)
            VALUES(?,?,?,?,?,to_jsonb(?::text[]),?,?,?,?,?)
            """ : """
            UPDATE export_template SET name=?,language=?,heading=?,logo=?,contact=?,columns_json=to_jsonb(?::text[]),
                include_price=?,include_packaging=?,is_default=?,enabled=?,version=version+1,updated_at=now()
            WHERE id=? AND business_type='PRODUCT_CATALOG'
            """;
        current(db.update(sql,name,language,heading,value.logo,value.contact,value.columns.toArray(String[]::new),
            value.includePrice,value.includePackaging,value.primary,value.enabled,id)==1);
        audit(logs,"CATALOG_TEMPLATE","export_template",id);
        return id;
    }
}
