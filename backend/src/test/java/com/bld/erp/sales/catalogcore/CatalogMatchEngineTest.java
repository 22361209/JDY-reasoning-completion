package com.bld.erp.sales.catalogcore;

import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.util.*;
import static com.bld.erp.sales.catalogcore.CatalogMatchEngine.*;
import static com.bld.erp.sales.catalogcore.CatalogMatchEngine.Rule.*;
import static com.bld.erp.sales.catalogcore.CatalogMatchEngine.Status.*;
import static com.bld.erp.sales.catalogcore.InquiryPricingMath.*;
import static com.bld.erp.sales.catalogcore.InquiryPricingMath.Mode.*;
import static org.junit.jupiter.api.Assertions.*;

class CatalogMatchEngineTest {
    private static Material product(String bld, String oe) {
        return new Material(bld,bld,"",oe,"",true);
    }

    @Test void normalizationAndBrandNumbers() {
        assertEquals("ABEKMHOPCTYX",normalize("Аве-КМН орстух"));
        assertEquals("00123",normalize("00123.00"));
        assertEquals(List.of("12 34","X","Y","Z","A"),split("12 34, X；Y\nZ/A"));
        var engine = new CatalogMatchEngine(List.of(
                new Material("1","B1","", "АВ 1234","Moog: RK123;Mevotech：MS44",true)));
        var matches = engine.matchCell("AB 12-34;K123,CK123/RK123\nCMS44,GS44,MS44");
        assertEquals(7,matches.size());
        matches.forEach(m -> assertEquals(95,m.score()));
        assertEquals(UNMATCHED,engine.match("123").status());
    }

    @Test void blockedBeforeBldBeforeExactAndConflicts() {
        var engine = new CatalogMatchEngine(List.of(
                new Material("off","OFF1","","DORMANT","",false),product("K8053LA","SHARED,OFF1,K8053LB,BLD9"),
                product("BLD9","Z77"),
                product("K8053LB","SHARED"),product("B-1","OTHER1"), product("B1","OTHER2")));
        assertEquals(DISABLED_BLOCKED,engine.match("OFF 1").status());
        assertEquals(UNMATCHED,engine.match("DORMANT").status());
        assertEquals(92,engine.match("BLD9").score());
        assertEquals("BLD9",engine.match("BLD9").selected().orElseThrow().id());
        assertEquals(BLD,engine.match("K8053LB").rule());
        for (String code : List.of("B1","SHARED","K8053LB")) {
            var hit = engine.match(code);
            assertEquals(CONFLICT,hit.status());
            assertTrue(hit.selected().isEmpty());
            assertEquals(80,hit.score());
            assertEquals(2,hit.candidates().size());
        }
        assertEquals(2,engine.variantGroups().get("K8053L").size());
        assertEquals("K8053RA-1",opposite("K8053LA-1").orElseThrow());
        assertEquals("K8053L",opposite("K8053R").orElseThrow());
        assertTrue(opposite("ALTERNATOR").isEmpty());
    }

    @Test void expandEnabledFamilyEvenWhenOnlyOneMemberCarriesTheReference() {
        var engine = new CatalogMatchEngine(List.of(
                new Material("a","K41LA","PSA","12345X,3520AB,XYZ0","Moog:RK456",true),
                product("K41LE","other"),product("K41RA","right"),
                new Material("off","K41LC","","","",false)));
        for (String input : List.of("12345X","3520.AB","XYZO","K456","12345","12345Z","K41LA")) {
            var match = engine.match(input);
            assertEquals(CONFLICT,match.status(),input);
            assertEquals(80,match.score());
            assertTrue(match.selected().isEmpty());
            assertEquals(List.of("K41LA","K41LE"),match.candidates().stream().map(Material::bld).toList());
        }
        assertEquals(DISABLED_BLOCKED,engine.match("K41LC").status());
    }

    @Test void dottedLiteralAndAllPsaCandidatesAreUnionedOnce() {
        var engine = new CatalogMatchEngine(List.of(
                new Material("1","X1","PSA","3520.AB,3520AB,3521.CD","",true),
                new Material("2","X2","PEUGEOT","3521CD,3521EF","",true),
                product("X3","3521.EF")));
        assertEquals(97, engine.match("3520.AB").score());
        for (String code : List.of("3521.CD","3521CD","3521.EF","3521EF")) {
            assertEquals(CONFLICT,engine.match(code).status(),code);
            assertEquals(2,engine.match(code).candidates().size());
            assertEquals(80,engine.match(code).score());
        }
    }

    @Test void dottedPsaIsNotAPlainCompetitorNumber() {
        var engine = new CatalogMatchEngine(List.of(
                new Material("1","FR","标致","3520.AB,3521CD,3520.00","",true),
                product("DE","3520AB,3521EF")));
        assertEquals(80,engine.match("3520AB").score());
        assertEquals("FR",engine.match("3520．AB").selected().orElseThrow().bld());
        assertEquals(97,engine.match("3521.CD").score());
        assertEquals(97,engine.match("352000").score());
        assertEquals(UNMATCHED,engine.match("3521.EF").status());
        assertEquals(95,engine.match("3521EF").score());
    }

    @Test void toleranceNeverOverridesStrongerEvidence() {
        var engine = new CatalogMatchEngine(List.of(product("X","12345B,1O01,AAA00,77777B,88888X,1234B"),
                product("Y","1001,77777BB,88888Y,A0BO,34567BC,00001A"),
                product("Z","AOBO,34567D,00001B,AAAOO9,CO77")));
        assertEquals(EXACT,engine.match("1001").rule());
        assertEquals(88,engine.match("AAAOO").score());
        assertEquals(88,engine.match("C077").score());
        assertEquals(80,engine.match("A0B0").score());
        assertEquals(88,engine.match("AAA0O").score());
        assertEquals(80,engine.match("1OO1").score());
        assertEquals(80,engine.match("77777").score());
        assertEquals(96,engine.match("34567B").score());
        assertEquals(UNMATCHED,engine.match("1234").status());
        assertEquals(CONFLICT,engine.match("77777BZ").status());
        assertEquals(89,engine.match("12345Z").score());
        assertEquals(CONFLICT,engine.match("88888Z").status());
        assertEquals(CONFLICT,engine.match("00001").status());
    }

    @Test void singleRoundingAndPublicFields() {
        var price = new BigDecimal("10.45");
        var rate = new BigDecimal("7.1");
        assertEquals(new BigDecimal("10"),quote(TAX_EXCLUDED,price,null,"CNY").amount());
        assertEquals(new BigDecimal("1.34"),quote(USD,price,rate,"CNY").amount());
        assertEquals(new Quote(TAX_INCLUDED,price,"CNY"),quote(TAX_INCLUDED,price,null,"CNY"));
        assertNull(quote(UNPRICED,null,null,"CNY").amount());
        for (Mode mode : List.of(USD,TAX_EXCLUDED,UNPRICED))
            assertNull(quote(mode,price,rate,"CNY").taxIncludedNote());
        assertThrows(IllegalArgumentException.class,() -> quote(USD,price,BigDecimal.ZERO,null));
        assertThrows(IllegalArgumentException.class,() -> quote(TAX_INCLUDED,price.negate(),null,null));
    }
}
