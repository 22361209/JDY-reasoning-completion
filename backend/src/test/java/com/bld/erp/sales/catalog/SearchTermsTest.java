package com.bld.erp.sales.catalog;

import com.bld.erp.production.application.MaterialScrapReportQuerySpec;
import com.bld.erp.reports.application.ReportQueryParser;
import com.bld.erp.reports.application.ReportQueryPlanner;
import com.bld.erp.shared.application.SearchTerms;
import com.bld.erp.system.application.list.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcOperations;
import org.springframework.web.server.ResponseStatusException;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class SearchTermsTest {
    private final ListQuerySupport support = new ListQuerySupport(new ObjectMapper());

    @Test
    void phrasesAreLiteralAndBounded() {
        assertEquals(List.of("TOYOTA  CAMRY","球头,A"), SearchTerms.parse(
            List.of("  TOYOTA  CAMRY ", "toyota  camry", "", " 球头,A ")));
        assertThrows(ResponseStatusException.class, () -> SearchTerms.parse(List.of("x".repeat(101))));
        assertThrows(ResponseStatusException.class, () -> SearchTerms.parse(List.of("1","2","3","4","5","6","7","8","9")));
        assertEquals(8, SearchTerms.parse(List.of("1","2","3","4","5","6","7","8","8")).size());
        assertArrayEquals(new String[]{"LOWER ARM"}, SearchTerms.whole(List.of(" "), " LOWER ARM "));
        assertEquals("%a\\%\\_\\\\b%", SearchTerms.containsPattern("a%_\\b"));
    }

    @Test
    void listAndExportUseAllPhrasesAcrossFields() {
        var request = new ListQueryRequest("product-master-list","ignored","",1,20,"header","","asc",
            "","","","","","","current","","","",false,"PLAN",List.of("toyota camry","ARM%_\\"));
        var terms = support.searchTokens(request.exportPage(3));
        assertEquals(List.of("toyota camry","ARM%_\\"), terms);
        assertEquals(List.of("A","B","C"), support.keywordTokens("A B　C"));
        assertTrue(support.matchesKeywordTokens(Map.of("spec","TOYOTA CAMRY","name","lower arm%_\\"),List.of(),terms));
        assertFalse(support.matchesKeywordTokens(Map.of("spec","Toyota OTHER Camry","name","arm%_\\"),List.of(),terms));
        for (var fields : List.of(List.of("code","name"), List.<String>of())) {
            var jdbc = mock(JdbcOperations.class);
            when(jdbc.queryForList(anyString(),any(Object[].class))).thenReturn(List.of(Map.of("__bld_total",0)));
            var contract = new ListQueryContract(request.listKey(),"header",fields,"","","","",true);
            ListSqlQuery.query(jdbc,new ListSqlQuery.Source("SELECT 1 AS id ORDER BY id",List.of(),false),request,contract,support);
            var sql = ArgumentCaptor.forClass(String.class);
            var args = ArgumentCaptor.forClass(Object[].class);
            verify(jdbc).queryForList(sql.capture(),args.capture());
            assertTrue(sql.getValue().contains("strpos(lower("));
            assertTrue(sql.getValue().contains(" AND "));
            assertFalse(sql.getValue().contains("toyota"));
            assertTrue(List.of(args.getValue()).containsAll(terms));
        }
    }

    @Test
    void reportsPlanLiteralOrGroupsWithAndAndPreserveEcho() {
        var spec = new MaterialScrapReportQuerySpec().materialScrapSummaryReportQuerySpec();
        var parser = new ReportQueryParser();
        var input = new java.util.HashMap<>(Map.of("dateFrom",List.of("2026-12-01"),
            "dateTo",List.of("2026-12-30"), "keyword",List.of("old value")));
        assertEquals(List.of("old","value"), parser.parse(spec,input).keywordTerms());
        input.put("terms",List.of("LOWER ARM","lower arm","a!%_\\"));
        var query = parser.parse(spec,input);
        assertEquals(List.of("LOWER ARM","a!%_\\"),query.keywordTerms());
        assertEquals(query.keywordTerms(),query.echo().get("terms"));
        var plan = new ReportQueryPlanner().plan(spec,query);
        assertTrue(plan.factPredicateSql().contains(" ILIKE ? ESCAPE '!'"));
        assertTrue(plan.factPredicateSql().contains(") AND ("));
        assertTrue(plan.factPredicateParameters().containsAll(List.of("%LOWER ARM%","%a!!!%!_\\%")));
        input.put("page",List.of("1","2"));
        assertThrows(ResponseStatusException.class, () -> parser.parse(spec,input));
    }

    @Test
    void catalogAppliesAllTermsBeforePagingAndCursorExport() {
        var filter = new CatalogService.Filter("old",null,null,null,null,null,null,null,1,20,null)
            .withTerms(List.of("TOYOTA CAMRY","toyota camry","48-068"));
        var args = CatalogService.parameters(filter);
        assertArrayEquals(new String[]{"TOYOTA CAMRY","48-068"}, (String[])args.getFirst());
        for (boolean paged : List.of(true,false)) {
            var sql = CatalogService.query(false,paged,!paged);
            assertTrue(sql.contains("NOT EXISTS (\n    SELECT FROM unnest(?::text[])"));
            assertTrue(sql.contains("lower(term)"));
            assertTrue(sql.contains("oe_key_v1(term)"));
            assertTrue(sql.contains("vehicle_key_v1(term)"));
            assertEquals(args.size() + (paged ? 0 : 2), sql.chars().filter(ch -> ch=='?').count());
        }
    }
}
