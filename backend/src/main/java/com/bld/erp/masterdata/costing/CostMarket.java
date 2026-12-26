package com.bld.erp.masterdata.costing;

import com.bld.erp.system.tenant.TenantJdbc;
import java.util.*;
import java.math.BigDecimal;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;
import static com.bld.erp.masterdata.costing.CostMath.*;

final class CostMarket {
    private final TenantJdbc db;
    CostMarket(TenantJdbc db) { this.db=db; }

    record Grade(UUID id,String code,String name,BigDecimal density,long version) {}
    record Rates(BigDecimal baseKg,List<Rule> rules) {
        Rates change(Change c) {
            check((c.rule()==null)!=(c.price()==null));
            if (c.rule()==null) return new Rates(perKg(c.price(),c.unit()),rules);
            check(c.unit()==null);
            var next=new ArrayList<Rule>();
            for (Rule old:rules) {
                if (old.id().equals(c.rule().id())) continue;
                if (old.overlaps(c.rule())) throw new ResponseStatusException(CONFLICT,"同一牌号、形态、状态和尺寸轴的加价区间重叠");
                next.add(old);
            }
            next.add(c.rule());
            return new Rates(baseKg,List.copyOf(next));
        }
    }
    record Change(UUID requestId,UUID gradeId,Long expectedRevision,BigDecimal price,String unit,Rule rule,String reason,String expectedImpactDigest) {
        Change { check(requestId!=null && gradeId!=null && expectedRevision!=null); label(reason,500); }
    }
    record Impact(UUID productId,String code,String name,String spec,boolean locked,Quote before,Quote after,
                  BigDecimal difference,BigDecimal percent) {}
    record Preview(long revision,String impactDigest, Rates before,Rates after,List<Impact> impacts) {}
    void verifyRuleOwner(Change change) {
        if (change.rule()!=null && Boolean.TRUE.equals(db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM md_cost_rule WHERE id=? AND grade_id<>?)
            """,Boolean.class,change.rule().id(),change.gradeId())))
            throw new ResponseStatusException(CONFLICT,"规则与牌号不一致");
    }
    List<Grade> grades(UUID id) {
        return db.query("""
            SELECT id,code,name,density,version FROM md_cost_grade WHERE enabled AND (?::uuid IS NULL OR id=?) ORDER BY code
            """,(rs,i)->new Grade(rs.getObject(1,UUID.class),rs.getString(2),rs.getString(3),
            rs.getBigDecimal(4),rs.getLong(5)),id,id);
    }
    Grade grade(UUID id) {
        check(id!=null);
        return grades(id).stream().findFirst().orElseThrow(()->new ResponseStatusException(NOT_FOUND,"牌号不存在"));
    }
    Rates rates(UUID id) {
        if (id==null) return new Rates(null,List.of());
        var base=db.queryForObject("SELECT base_kg FROM md_cost_grade WHERE id=? AND enabled",BigDecimal.class,id);
        var rules=db.query("""
            SELECT id,shape,state_code,axis,lo,hi,extra_kg,enabled FROM md_cost_rule WHERE grade_id=?
            ORDER BY shape,state_code,axis,lo,id
            """,(rs,i)->new Rule(rs.getObject(1,UUID.class),Shape.valueOf(rs.getString(2)),rs.getString(3),
                Axis.valueOf(rs.getString(4)),rs.getBigDecimal(5),rs.getBigDecimal(6),rs.getBigDecimal(7),rs.getBoolean(8)),id);
        return new Rates(base,rules);
    }
    void apply(Change c, Rates next,UUID actor) {
        var r=c.rule();
        if (r==null) {
            db.update("UPDATE md_cost_grade SET base_kg=?,updated_by=?,updated_at=now(),version=version+1 WHERE id=?",
                next.baseKg(),actor,c.gradeId());
            return;
        }
        int count=db.update("""
            INSERT INTO md_cost_rule(id,grade_id,shape,state_code,axis,lo,hi,extra_kg,enabled,updated_by)
            VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
              shape=excluded.shape,state_code=excluded.state_code,axis=excluded.axis,lo=excluded.lo,hi=excluded.hi,
              extra_kg=excluded.extra_kg,enabled=excluded.enabled,updated_by=excluded.updated_by,
              updated_at=now(),version=md_cost_rule.version+1
            WHERE md_cost_rule.grade_id=excluded.grade_id
            """,r.id(),c.gradeId(),r.shape().name(),r.stateCode(),r.axis().name(),r.lo(),r.hi(),r.extraKg(),r.enabled(),actor);
        if (count!=1) throw new ResponseStatusException(CONFLICT,"规则与牌号不一致");
    }
}
