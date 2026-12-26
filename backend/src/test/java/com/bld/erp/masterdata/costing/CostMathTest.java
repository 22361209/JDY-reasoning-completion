package com.bld.erp.masterdata.costing;

import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static com.bld.erp.masterdata.costing.CostMath.*;

class CostMathTest {
    private static final BigDecimal STEEL=new BigDecimal("7.85");
    private Geometry geometry(String json) { return CostJson.read(json,Geometry.class); }

    @Test void tubes() {
        var tube="""
            {"shape":"ROUND_TUBE","od":20,"t":2,"lengthMm":100,"kerfMm":2,"lossPct":10,"lengthPlus":2}
            """;
        var w=weights(geometry(tube),STEEL,Basis.UPPER);
        assertThat(w.netWeightKg()).isEqualByComparingTo("0.088781408");
        assertThat(w.upperGrossWeightKg()).isEqualByComparingTo("0.101565931");
        assertThat(w.effectiveGrossWeightKg()).isEqualTo(w.upperGrossWeightKg());
        assertThat(weights(geometry(tube.replace("\"t\":2","\"innerMm\":16")),STEEL,Basis.UPPER)).isEqualTo(w);
        assertThatThrownBy(()->geometry(tube.replace("\"t\":2","\"t\":9,\"odMinus\":2"))).isInstanceOf(IllegalArgumentException.class);
        var rect=geometry("""
            {"shape":"RECT_TUBE","widthMm":20,"heightMm":30,"t":2,"lengthMm":100,"tPlus":1}
            """);
        assertThatThrownBy(()->geometry(tube.replace("\"t\":2","\"innerMm\":20"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->geometry("""
            {"shape":"RECT_TUBE","widthMm":20,"heightMm":30,"t":9,"lengthMm":100,"tPlus":1}
            """)).isInstanceOf(IllegalArgumentException.class);
        var square=weights(rect,STEEL,Basis.NOMINAL);
        assertThat(square.nominalGrossWeightKg()).isEqualByComparingTo("0.14444");
        assertThat(square.upperToleranceWeightKg()).isEqualByComparingTo("0.20724");
    }
    @Test void sheetAndScrap() {
        var sheet=geometry("""
            {"shape":"SHEET_STAMPING","sheetMode":"A","t":1,"widthMm":1000,"lengthMm":1000,"pieces":100,"netKg":0.05}
            """);
        var a=weights(sheet,STEEL,Basis.NOMINAL);
        assertThat(a.scrapKg()).isEqualByComparingTo("0.0285");
        assertThat(a.utilizationPct()).isEqualByComparingTo("63.69");
        var strip=geometry("""
            {"shape":"SHEET_STAMPING","sheetMode":"B","t":1,"widthMm":200,"pitchMm":100,"pieces":2,"lossPct":10,"tPlus":0.1}
            """);
        assertThat(weights(strip,STEEL,Basis.UPPER).effectiveGrossWeightKg()).isEqualByComparingTo("0.094985");
        var p=new Pricing(Basis.NOMINAL,BigDecimal.TEN,null,BigDecimal.ONE,List.of());
        assertThat(quote(sheet,STEEL,p,BigDecimal.TWO,List.of()).materialCost()).isEqualByComparingTo("0.128500");
        var high=new Pricing(Basis.NOMINAL,BigDecimal.ZERO,null,new BigDecimal("3"),List.of());
        var positiveRaw=quote(sheet,STEEL,high,BigDecimal.TWO,List.of());
        assertThatThrownBy(()->validatePricing(high,positiveRaw)).isInstanceOf(IllegalArgumentException.class);
        assertThat(existingQuote(sheet,STEEL,high,BigDecimal.ZERO,List.of()).includedPrice()).isNull();
        assertThat(quote(sheet,STEEL,high,BigDecimal.TEN,List.of()).includedPrice()).isPositive();
        assertThatThrownBy(()->quote(sheet,STEEL,p,BigDecimal.ZERO,List.of())).isInstanceOf(IllegalArgumentException.class);
    }
    @Test void lockedAndFees() {
        var g=geometry("{\"shape\":\"MANUAL_FALLBACK\",\"lockedKg\":2}");
        var price=perKg(new BigDecimal("4250"),"TON");
        assertThat(price).isEqualByComparingTo("4.25");
        var p=new Pricing(Basis.NOMINAL,BigDecimal.TEN,price,null,List.of(
            new Operation("切",Mode.PIECE,new BigDecimal("0.5")),new Operation("冲",Mode.KG,new BigDecimal("0.25"))));
        assertThatThrownBy(()->geometry("{\"shape\":\"MANUAL_FALLBACK\",\"lockedKg\":2,\"lockedKg\":3}"))
            .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->CostJson.read("\""+ "钢".repeat(22000)+"\"",String.class)).isInstanceOf(IllegalArgumentException.class);
        assertThat(CostJson.read("\""+ "x".repeat(65534)+"\"",String.class)).hasSize(65534);
        var line=p.operations().getFirst();
        assertThatThrownBy(()->new Pricing(Basis.NOMINAL,BigDecimal.ZERO,price,null,Collections.nCopies(101,line)))
            .isInstanceOf(IllegalArgumentException.class);
        var quote=quote(g,null,p,null,List.of());
        assertThat(quote.includedPrice()).isEqualByComparingTo("9.500000");
        assertThat(quote.excludedPrice()).isEqualByComparingTo("8.636364");
        for (var invalid:List.of("1e2","1e1000000","Infinity","NaN","-1","0","0.0000000001"))
            assertThatThrownBy(()->geometry("{\"shape\":\"MANUAL_FALLBACK\",\"lockedKg\":"+invalid+"}"))
                .isInstanceOf(IllegalArgumentException.class);
    }
    @Test void intervalAndMissing() {
        var a=new Rule(UUID.randomUUID(),Shape.ROUND_TUBE,"退火",Axis.OD,BigDecimal.ZERO,new BigDecimal("80"),BigDecimal.ONE,true);
        var b=new Rule(UUID.randomUUID(),Shape.ROUND_TUBE,"退火",Axis.OD,new BigDecimal("80"),new BigDecimal("120"),BigDecimal.TWO,true);
        var state=new Rule(UUID.randomUUID(),Shape.ROUND_TUBE,"退火",Axis.STATE,null,null,new BigDecimal("0.45"),true);
        assertThat(a.overlaps(b)).isFalse();
        var p=new Pricing(Basis.NOMINAL,BigDecimal.ZERO,null,null,List.of());
        for (String od:List.of("80","80.000001","120","120.000001")) {
            var g=geometry("""
                {"shape":"ROUND_TUBE","stateCode":"退火","od":%s,"t":1,"lengthMm":100}
                """.formatted(od));
            var q=quote(g,STEEL,p,BigDecimal.TEN,List.of(a,b,state));
            if (od.equals("120.000001")) {
                assertThat(q.status()).isEqualTo("INCOMPLETE_PRICING");
                assertThat(q.includedPrice()).isNull();
            } else assertThat(q.rawPriceKg()).isEqualByComparingTo(od.equals("80")?"11.45":"12.45");
        }
    }
}
