package com.bld.erp.masterdata.costing;

import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.util.*;
import static com.bld.erp.masterdata.costing.CostMath.*;
import static org.springframework.http.HttpStatus.*;
import org.springframework.web.server.ResponseStatusException;

/** Explicit engineering projection. Never fetch prices when serving geometry. */
final class CostCards {
    private final TenantJdbc db;
    CostCards(TenantJdbc db) { this.db=db; }

    record Card(UUID productId,String code,String name,String spec,String unit,String purchaseUnit,
                String gradeName,BigDecimal density,Geometry geometry,Basis basis,long version,Weights weights,boolean needsRepair) {}
    record Product(UUID productId,String code,String name,String unit,String spec) {}
    List<Product> products(String search,int page) {
        check(page>0);
        return db.query("""
            SELECT id,code,name,unit,spec FROM md_product WHERE enabled AND audit_status='AUDITED'
              AND strpos(lower(concat_ws(' ',code,name,spec)),lower(?))>0 ORDER BY code,id LIMIT 50 OFFSET ?
            """,(rs,i)->new Product(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),
                rs.getString(4),rs.getString(5)),search,(page-1L)*50);
    }
    List<Card> find(UUID product, UUID grade, String search, int limit, long offset) {
        return query(product,grade,search,limit,offset,false);
    }
    List<Card> findRawByGrade(UUID grade) { return query(null,grade,"",Integer.MAX_VALUE,0,true); }
    Card findRawByProduct(UUID product) { return query(product,null,"",1,0,true).stream().findFirst().orElse(null); }
    private List<Card> query(UUID product,UUID grade,String search,int limit,long offset,boolean raw) {
        return query(product,grade,search,limit,offset,raw,null);
    }
    List<Card> selected(List<String> codes,int page) {
        return query(null,null,"",codes==null?100:codes.size(),(page-1L)*100,false,
            codes==null?null:codes.toArray(String[]::new));
    }
    private List<Card> query(UUID product,UUID grade,String search,int limit,long offset,boolean raw,String[] codes) {
        return db.query("""
            SELECT p.id AS product_id,p.code,p.name,p.spec,p.unit,p.purchase_unit,g.name AS grade_name,g.density,
            c.basis,c.version, c.grade_id, c.shape, c.state_code, c.sheet_mode, c.od, c.width_mm, c.height_mm, c.t, c.length_mm,
            c.pitch_mm, c.pieces, c.inner_mm, c.od_plus, c.od_minus, c.t_plus, c.t_minus, c.width_plus,
            c.width_minus, c.height_plus, c.height_minus, c.length_plus, c.length_minus, c.inner_plus,
            c.inner_minus, c.kerf_mm, c.loss_pct, c.net_kg, c.locked_kg
            FROM md_cost_card c JOIN md_product p ON p.id=c.product_id
            LEFT JOIN md_cost_grade g ON g.id=c.grade_id
            WHERE (? OR (p.enabled AND p.audit_status='AUDITED')) AND (?::uuid IS NULL OR c.product_id=?)
              AND (?::uuid IS NULL OR c.grade_id=?) AND strpos(lower(concat_ws(' ',p.code,p.name,p.spec)),lower(?))>0
            AND (?::text[] IS NULL OR p.code=ANY(?::text[]))
            ORDER BY p.code,p.id LIMIT ? OFFSET ?
            """,(rs,i)->{
            var geometry=new Geometry(
            rs.getObject("grade_id",UUID.class), Shape.valueOf(rs.getString("shape")), rs.getString("state_code"),
            rs.getString("sheet_mode"), rs.getBigDecimal("od"), rs.getBigDecimal("width_mm"),
            rs.getBigDecimal("height_mm"), rs.getBigDecimal("t"), rs.getBigDecimal("length_mm"),
            rs.getBigDecimal("pitch_mm"), rs.getObject("pieces",Integer.class), rs.getBigDecimal("inner_mm"),
            rs.getBigDecimal("od_plus"), rs.getBigDecimal("od_minus"), rs.getBigDecimal("t_plus"),
            rs.getBigDecimal("t_minus"), rs.getBigDecimal("width_plus"), rs.getBigDecimal("width_minus"),
            rs.getBigDecimal("height_plus"), rs.getBigDecimal("height_minus"), rs.getBigDecimal("length_plus"),
            rs.getBigDecimal("length_minus"), rs.getBigDecimal("inner_plus"), rs.getBigDecimal("inner_minus"),
            rs.getBigDecimal("kerf_mm"), rs.getBigDecimal("loss_pct"), rs.getBigDecimal("net_kg"),
            rs.getBigDecimal("locked_kg"));
            var basis=Basis.valueOf(rs.getString("basis"));
            var density=rs.getBigDecimal("density");
            Weights calculated=null;
            if (!raw) {
                try { calculated=weights(geometry,density,basis); }
                catch (IllegalArgumentException invalidWeight) {
                    // Keep geometry and version available for repair without presenting a guessed weight.
                }
            }
            return new Card(rs.getObject("product_id",UUID.class),rs.getString("code"),rs.getString("name"),
                rs.getString("spec"),rs.getString("unit"),rs.getString("purchase_unit"),rs.getString("grade_name"),
                density,geometry,basis,rs.getLong("version"),calculated,!raw && calculated==null);
        },raw,product,product,grade,grade,search,codes,codes,limit,offset);
    }
    Card require(UUID product) {
        return find(product,null,"",1,0).stream().findFirst().orElseThrow(
            ()->new ResponseStatusException(NOT_FOUND,"没有启用的物料核价卡"));
    }
    String impactDigest(UUID gradeId,boolean confirm,String expected) {
        // Card writes already hold the tenant revision lock. Also stabilize master status until commit.
        if (confirm) db.queryForList("""
            SELECT p.id FROM md_cost_card c JOIN md_product p ON p.id=c.product_id
            WHERE c.grade_id=? ORDER BY p.id FOR SHARE OF p
            """,UUID.class,gradeId);
        String digest=db.queryForObject("""
            SELECT encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(
                c.id,c.version,p.enabled,p.audit_status) ORDER BY c.id)::text,'[]'),'UTF8')),'hex')
            FROM md_cost_card c JOIN md_product p ON p.id=c.product_id WHERE c.grade_id=?
            """,String.class,gradeId);
        if (confirm && !digest.equals(expected))
            throw new ResponseStatusException(CONFLICT,"影响物料已变化，请重新预览");
        return digest;
    }
    void geometry(UUID product,Geometry g,UUID actor) {
        db.update("""
            INSERT INTO md_cost_card(product_id,updated_by,basis,target_tax,
            grade_id, shape, state_code, sheet_mode, od, width_mm, height_mm, t, length_mm, pitch_mm, pieces,
            inner_mm, od_plus, od_minus, t_plus, t_minus, width_plus, width_minus, height_plus, height_minus,
            length_plus, length_minus, inner_plus, inner_minus, kerf_mm, loss_pct, net_kg, locked_kg)
            VALUES (?,?,'NOMINAL',13,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(product_id) DO UPDATE SET updated_by=excluded.updated_by,updated_at=now(),
            grade_id=excluded.grade_id, shape=excluded.shape, state_code=excluded.state_code,
            sheet_mode=excluded.sheet_mode, od=excluded.od, width_mm=excluded.width_mm,
            height_mm=excluded.height_mm, t=excluded.t, length_mm=excluded.length_mm, pitch_mm=excluded.pitch_mm,
            pieces=excluded.pieces, inner_mm=excluded.inner_mm, od_plus=excluded.od_plus,
            od_minus=excluded.od_minus, t_plus=excluded.t_plus, t_minus=excluded.t_minus,
            width_plus=excluded.width_plus, width_minus=excluded.width_minus, height_plus=excluded.height_plus,
            height_minus=excluded.height_minus, length_plus=excluded.length_plus,
            length_minus=excluded.length_minus, inner_plus=excluded.inner_plus, inner_minus=excluded.inner_minus,
            kerf_mm=excluded.kerf_mm, loss_pct=excluded.loss_pct, net_kg=excluded.net_kg,
            locked_kg=excluded.locked_kg
            """,product,actor,
            g.gradeId(), g.shape().name(), g.stateCode(), g.sheetMode(), g.od(), g.widthMm(), g.heightMm(), g.t(),
            g.lengthMm(), g.pitchMm(), g.pieces(), g.innerMm(), g.odPlus(), g.odMinus(), g.tPlus(), g.tMinus(),
            g.widthPlus(), g.widthMinus(), g.heightPlus(), g.heightMinus(), g.lengthPlus(), g.lengthMinus(),
            g.innerPlus(), g.innerMinus(), g.kerfMm(), g.lossPct(), g.netKg(), g.lockedKg());
    }
    Pricing pricing(UUID product) { return prices(new UUID[]{product},null).get(product); }
    Map<UUID,Pricing> pricesForGrade(UUID grade) { return prices(null,grade); }
    Map<UUID,Pricing> prices(UUID[] product,UUID grade) {
        Map<UUID,List<Operation>> lines=new HashMap<>();
        db.query("""
            SELECT c.product_id,o.name,o.mode,o.rate FROM md_cost_operation o JOIN md_cost_card c ON c.id=o.card_id
            WHERE c.product_id=ANY(?::uuid[]) OR c.grade_id=? ORDER BY c.product_id,o.line_no
            """,(org.springframework.jdbc.core.RowCallbackHandler)rs->{
                lines.computeIfAbsent(rs.getObject(1,UUID.class),k->new ArrayList<>()).add(
                    new Operation(rs.getString(2),Mode.valueOf(rs.getString(3)),rs.getBigDecimal(4)));
            },product,grade);
        Map<UUID,Pricing> result=new HashMap<>();
        db.query("""
            SELECT product_id,basis,target_tax,locked_price_kg,scrap_price_kg FROM md_cost_card WHERE product_id=ANY(?::uuid[]) OR grade_id=?
            """,(org.springframework.jdbc.core.RowCallbackHandler)rs->{
                var id=rs.getObject(1,UUID.class);
                result.put(id,new Pricing(Basis.valueOf(rs.getString(2)),rs.getBigDecimal(3),rs.getBigDecimal(4),
                    rs.getBigDecimal(5),lines.getOrDefault(id,List.of())));
            },product,grade);
        return result;
    }
    void pricing(UUID product,Pricing p,UUID actor) {
        var id=db.queryForObject("""
            UPDATE md_cost_card SET basis=?,target_tax=?,locked_price_kg=?,scrap_price_kg=?,updated_by=?,updated_at=now()
            WHERE product_id=? RETURNING id
            """,UUID.class,p.basis().name(),p.targetTax(),p.lockedPriceKg(),p.scrapPriceKg(),actor,product);
        db.update("DELETE FROM md_cost_operation WHERE card_id=?",id);
        var batch=new ArrayList<Object[]>();
        for (var op:p.operations()) batch.add(new Object[]{id,batch.size()+1,op.name(),op.mode().name(),op.rate()});
        if (!batch.isEmpty()) db.batchUpdate("""
            INSERT INTO md_cost_operation(card_id,line_no,name,mode,rate) VALUES (?,?,?,?,?)
            """,batch);
    }
}
