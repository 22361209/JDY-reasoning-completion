package com.bld.erp.masterdata.costing;

import java.math.BigDecimal;
import java.util.*;
import static java.math.BigDecimal.*;
import static java.math.MathContext.DECIMAL128;
import static java.math.RoundingMode.HALF_UP;

/** All lengths in mm, density in g/cm³, mass in kg and prices in tax-inclusive CNY. */
public final class CostMath {
    private CostMath() {}
    private static final BigDecimal PI = new BigDecimal("3.141592653589793238462643383279502884");
    static final BigDecimal HUNDRED = valueOf(100);

    public enum Shape { ROUND_TUBE, RECT_TUBE, SHEET_STAMPING, MANUAL_FALLBACK }
    public enum Axis { STATE, OD, WALL_THICKNESS, SHEET_THICKNESS }
    public enum Basis { NOMINAL, UPPER }
    public enum Mode { PIECE, KG }

    static void check(boolean ok) {
        if (!ok) throw new IllegalArgumentException("请检查尺寸、公差、损耗或核价参数");
    }
    static String label(String s, int length) {
        check(s!=null && !s.isBlank() && s.equals(s.strip()) && s.length()<=length);
        return s;
    }
    static BigDecimal decimal(BigDecimal x, int integer, int scale) {
        check(x!=null && x.signum()>=0 && x.scale()<=scale && x.precision()-x.scale()<=integer);
        return x;
    }
    static BigDecimal mm(BigDecimal x) { return decimal(x==null?ZERO:x,10,6); }
    static BigDecimal positive(BigDecimal x) { check(x!=null && x.signum()>0); return x; }
    static BigDecimal kg(BigDecimal x) { return positive(decimal(x.setScale(9,HALF_UP),9,9)); }
    static BigDecimal money(BigDecimal x) { return x.setScale(6,HALF_UP); }
    static BigDecimal pct(BigDecimal x, BigDecimal base) {
        return base.signum()==0?null:x.multiply(HUNDRED).divide(base,2,HALF_UP);
    }
    public static BigDecimal perKg(BigDecimal price,String unit) {
        check("TON".equals(unit)||"KG".equals(unit));
        return decimal("TON".equals(unit)?decimal(price,14,6).movePointLeft(3):price,11,9);
    }
    public record Geometry(UUID gradeId, Shape shape, String stateCode, String sheetMode,
                           BigDecimal od, BigDecimal widthMm, BigDecimal heightMm, BigDecimal t,
                           BigDecimal lengthMm, BigDecimal pitchMm, Integer pieces, BigDecimal innerMm,
                           BigDecimal odPlus, BigDecimal odMinus, BigDecimal tPlus, BigDecimal tMinus,
                           BigDecimal widthPlus, BigDecimal widthMinus, BigDecimal heightPlus, BigDecimal heightMinus,
                           BigDecimal lengthPlus, BigDecimal lengthMinus, BigDecimal innerPlus, BigDecimal innerMinus,
                           BigDecimal kerfMm, BigDecimal lossPct, BigDecimal netKg, BigDecimal lockedKg) {
        public Geometry {
            check(shape!=null);
            if (stateCode!=null) label(stateCode,64);
            odPlus=mm(odPlus); odMinus=mm(odMinus); tPlus=mm(tPlus); tMinus=mm(tMinus);
            widthPlus=mm(widthPlus); widthMinus=mm(widthMinus); heightPlus=mm(heightPlus); heightMinus=mm(heightMinus);
            lengthPlus=mm(lengthPlus); lengthMinus=mm(lengthMinus); innerPlus=mm(innerPlus); innerMinus=mm(innerMinus);
            kerfMm=mm(kerfMm); lossPct=mm(lossPct);
            check(lossPct.compareTo(valueOf(50))<=0);
            dimension(od,odPlus,odMinus); dimension(innerMm,innerPlus,innerMinus);
            dimension(widthMm,widthPlus,widthMinus); dimension(heightMm,heightPlus,heightMinus);
            dimension(t,tPlus,tMinus); dimension(lengthMm,lengthPlus,lengthMinus); dimension(pitchMm,ZERO,ZERO);
            if (lockedKg!=null) positive(decimal(lockedKg,9,9));
            if (netKg!=null) positive(decimal(netKg,9,9));
            if (shape!=Shape.SHEET_STAMPING) check(sheetMode==null && pieces==null && pitchMm==null);
            if (shape!=Shape.ROUND_TUBE) check(od==null && innerMm==null);
            if (shape!=Shape.RECT_TUBE) check(heightMm==null);
            switch (shape) {
                case MANUAL_FALLBACK -> check(lockedKg!=null && widthMm==null && lengthMm==null && t==null
                    && kerfMm.add(lossPct).signum()==0);
                case SHEET_STAMPING -> {
                    check(t!=null && widthMm!=null && pieces!=null && pieces>0 &&
                        kerfMm.add(tMinus).add(widthPlus).add(widthMinus).add(lengthPlus).add(lengthMinus).signum()==0);
                    check("A".equals(sheetMode) && lengthMm!=null && pitchMm==null && lossPct.signum()==0
                        || "B".equals(sheetMode) && pitchMm!=null && lengthMm==null);
                }
                case ROUND_TUBE -> {
                    check(widthMm==null && lengthMm!=null && od!=null && netKg==null && (t==null)!=(innerMm==null));
                    var min=od.subtract(odMinus);
                    if (t==null) check(innerMm.add(innerPlus).compareTo(min)<0 &&
                        od.add(odPlus).subtract(innerMm.subtract(innerMinus)).compareTo(min)<0);
                    else check(t.add(tPlus).multiply(TWO).compareTo(min)<0);
                }
                case RECT_TUBE -> {
                    check(widthMm!=null && heightMm!=null && lengthMm!=null && netKg==null && t!=null);
                    check(t.add(tPlus).multiply(TWO).compareTo(widthMm.subtract(widthMinus).min(heightMm.subtract(heightMinus)))<0);
                }
            }
        }
        private static void dimension(BigDecimal x,BigDecimal plus,BigDecimal minus) {
            check(x==null ? plus.add(minus).signum()==0 : mm(x).compareTo(minus)>0);
        }
        BigDecimal wall() { return t!=null?t:od.subtract(innerMm).divide(TWO); }
        BigDecimal section(boolean upper) {
            var thick=upper?(t==null?od.add(odPlus).subtract(innerMm.subtract(innerMinus)).divide(TWO):t.add(tPlus)):wall();
            if (shape==Shape.ROUND_TUBE) return PI.multiply(thick).multiply((upper?od.add(odPlus):od).subtract(thick));
            var w=upper?widthMm.add(widthPlus):widthMm;
            var h=upper?heightMm.add(heightPlus):heightMm;
            var twice=thick.multiply(TWO);
            return w.multiply(h).subtract(w.subtract(twice).multiply(h.subtract(twice)));
        }
    }
    public record Weights(BigDecimal netWeightKg, BigDecimal upperToleranceWeightKg,
                          BigDecimal nominalGrossWeightKg, BigDecimal upperGrossWeightKg,
                          BigDecimal effectiveGrossWeightKg, BigDecimal utilizationPct, BigDecimal scrapKg) {}
    public static Weights weights(Geometry g, BigDecimal density, Basis basis) {
        check(g!=null && basis!=null);
        BigDecimal net=g.netKg, upper=null, nominalGross=null, upperGross=null;
        if (g.shape!=Shape.MANUAL_FALLBACK) {
            var factor=positive(decimal(density,2,6)).movePointLeft(6);
            var gross=factor.multiply(ONE.add(g.lossPct.movePointLeft(2)));
            if (g.shape==Shape.SHEET_STAMPING) {
                var area=g.widthMm.multiply(g.pitchMm==null?g.lengthMm:g.pitchMm).divide(valueOf(g.pieces),DECIMAL128);
                nominalGross=kg(area.multiply(g.t).multiply(gross));
                upperGross=kg(area.multiply(g.t.add(g.tPlus)).multiply(gross));
            } else {
                var a=g.section(false); var b=g.section(true); var l=g.lengthMm.add(g.lengthPlus);
                net=kg(a.multiply(g.lengthMm).multiply(factor));
                upper=kg(b.multiply(l).multiply(factor));
                nominalGross=kg(a.multiply(g.lengthMm.add(g.kerfMm)).multiply(gross));
                upperGross=kg(b.multiply(l.add(g.kerfMm)).multiply(gross));
            }
        }
        var effective=g.lockedKg!=null?kg(g.lockedKg):basis==Basis.UPPER?upperGross:nominalGross;
        if (g.netKg!=null) check(g.netKg.compareTo(effective)<=0);
        return new Weights(net,upper,nominalGross,upperGross,effective,
            g.netKg==null?null:pct(g.netKg,effective),g.netKg==null?null:effective.subtract(g.netKg));
    }
    public record Rule(UUID id, Shape shape, String stateCode, Axis axis, BigDecimal lo, BigDecimal hi,
                       BigDecimal extraKg, Boolean enabled) {
        public Rule {
            check(id!=null && shape!=null && shape!=Shape.MANUAL_FALLBACK && axis!=null && enabled!=null);
            label(stateCode,64); decimal(extraKg,11,9);
            if (axis==Axis.STATE) check(lo==null && hi==null);
            else {
                check(lo!=null && (hi==null || mm(hi).compareTo(lo)>0)); mm(lo);
                check(switch(axis) {
                    case OD -> shape==Shape.ROUND_TUBE;
                    case WALL_THICKNESS -> shape!=Shape.SHEET_STAMPING;
                    case SHEET_THICKNESS -> shape==Shape.SHEET_STAMPING;
                    default -> false;
                });
            }
        }
        boolean overlaps(Rule r) {
            return enabled && r.enabled && shape==r.shape && stateCode.equals(r.stateCode) && axis==r.axis &&
                (axis==Axis.STATE || (hi==null || hi.compareTo(r.lo)>0) && (r.hi==null || r.hi.compareTo(lo)>0));
        }
        boolean matches(Geometry g) {
            if (axis==Axis.STATE) return true;
            var x=axis==Axis.OD?g.od:g.wall();
            return x.compareTo(lo)>0 && (hi==null || x.compareTo(hi)<=0);
        }
    }
    public record Operation(String name,Mode mode,BigDecimal rate) {
        public Operation { label(name,120); check(mode!=null); decimal(rate,12,6); }
    }
    public record Pricing(Basis basis, BigDecimal targetTax, BigDecimal lockedPriceKg,
                          BigDecimal scrapPriceKg, List<Operation> operations) {
        public Pricing {
            check(basis!=null && decimal(targetTax,3,4).compareTo(HUNDRED)<=0);
            if (lockedPriceKg!=null) decimal(lockedPriceKg,11,9);
            scrapPriceKg=decimal(scrapPriceKg==null?ZERO:scrapPriceKg,11,9);
            check(operations!=null && operations.size()<=100 && operations.stream().noneMatch(Objects::isNull));
            operations=List.copyOf(operations);
        }
    }
    public record Quote(String status, Weights weights, BigDecimal rawPriceKg, BigDecimal scrapCredit,
                        BigDecimal materialCost, BigDecimal processingCost, BigDecimal includedPrice,
                        BigDecimal excludedPrice, List<UUID> matchedRules) {}
    static Quote existingQuote(Geometry g,BigDecimal density,Pricing p,BigDecimal base,List<Rule> rules) {
        try { return quote(g,density,p,base,rules); }
        catch (IllegalArgumentException invalid) {
            return new Quote("INVALID_EXISTING",null,null,null,null,null,null,null,List.of());
        }
    }
    static Quote validatePricing(Pricing pricing,Quote quote) {
        if (quote.rawPriceKg()!=null) check(pricing.scrapPriceKg().compareTo(quote.rawPriceKg())<=0);
        return quote;
    }
    public static Quote quote(Geometry g,BigDecimal density,Pricing p,BigDecimal base,List<Rule> rules) {
        check(p!=null);
        var w=weights(g,density,p.basis);
        var price=p.lockedPriceKg;
        var matched=new ArrayList<UUID>();
        if (price==null && base!=null) {
            price=base;
            for (var axis:Axis.values()) {
                boolean configured=false;
                Rule hit=null;
                for (var r:rules) {
                    if (!r.enabled || r.shape!=g.shape || r.axis!=axis) continue;
                    boolean state=r.stateCode.equals(g.stateCode);
                    if (axis!=Axis.STATE && !state) continue;
                    configured=true;
                    if (state && r.matches(g)) { check(hit==null); hit=r; }
                }
                if (!configured) continue;
                if (hit==null) { price=null; break; }
                price=price.add(hit.extraKg); matched.add(hit.id);
            }
            if (g.shape!=Shape.MANUAL_FALLBACK && matched.isEmpty() &&
                (g.stateCode!=null || rules.stream().anyMatch(r->r.enabled && r.shape==g.shape))) price=null;
        }
        BigDecimal fees=ZERO;
        for (var line:p.operations) fees=fees.add(line.mode==Mode.KG?line.rate.multiply(w.effectiveGrossWeightKg):line.rate);
        if (price==null) return new Quote("INCOMPLETE_PRICING",w,null,null,null,money(fees),null,null,List.of());
        var credit=w.scrapKg==null?ZERO:w.scrapKg.multiply(p.scrapPriceKg);
        var raw=price.multiply(w.effectiveGrossWeightKg).subtract(credit);
        check(raw.signum()>=0);
        var total=money(raw.add(fees));
        return new Quote("OK",w,price,money(credit),money(raw),money(fees),total,
            total.multiply(HUNDRED).divide(HUNDRED.add(p.targetTax),6,HALF_UP),List.copyOf(matched));
    }
}
