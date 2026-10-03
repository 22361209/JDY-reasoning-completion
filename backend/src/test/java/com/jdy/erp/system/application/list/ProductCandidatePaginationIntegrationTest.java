package com.jdy.erp.system.application.list;

import static org.assertj.core.api.Assertions.assertThat;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@Transactional
class ProductCandidatePaginationIntegrationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired StubListSeedRowsProvider provider;
    private final ObjectMapper mapper = new ObjectMapper();
    private final ListQuerySupport support = new ListQuerySupport(mapper);
    private final ListQueryContractRegistry registry = new ListQueryContractRegistry();

    @Test
    void capabilityCandidatesFilterBeforeCountAndPaginationBeyondThreeHundredRows() throws Exception {
        var prefix = "A210-CANDIDATE-";
            jdbc.update("""
                INSERT INTO md_product(code,name,unit,unit_id,product_category_id,
                    enabled,audit_status,is_purchase,is_sale,is_inventory,is_produce)
                SELECT ? || lpad(n::text,4,'0'), 'A210同名物料', '件',
                    (SELECT id FROM md_unit WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1),
                    (SELECT id FROM md_product_category WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1),
                    n % 4 <> 0, CASE WHEN n % 4 = 1 THEN 'DRAFT' ELSE 'AUDITED' END,
                    TRUE, n % 4 <> 2, TRUE, TRUE
                FROM generate_series(1,420) n
                """, prefix);
            var filters = mapper.writeValueAsString(Map.of(
                "status", Map.of("operator", "等于", "value", "启用"),
                "auditStatus", Map.of("operator", "等于", "value", "已审核"),
                "isSale", Map.of("operator", "等于", "value", "是"),
                "isInventory", Map.of("operator", "等于", "value", "是")));
            var actual = new ArrayList<String>();
            for (int page = 1; page <= 6; page++) {
                var result = query(request("product-master-list", "header", prefix, "code", "asc", filters, "", "", page, 20, false));
                assertThat(result.total()).isEqualTo(105);
                assertThat(result.rows()).hasSize(page == 6 ? 5 : 20);
                for (var row : result.rows()) {
                    assertThat(row.get("status")).isEqualTo("启用");
                    assertThat(row.get("auditStatus")).isEqualTo("已审核");
                    assertThat(row.get("isSale")).isEqualTo("是");
                    assertThat(row.get("isInventory")).isEqualTo("是");
                    actual.add(String.valueOf(row.get("code")));
                }
            }
            assertThat(actual).doesNotHaveDuplicates().hasSize(105).contains(prefix + "0319", prefix + "0419");
            var exact = query(request("product-master-list", "header", prefix + "0419", "code", "asc", filters, "", "", 1, 20, false));
            assertThat(exact.total()).isOne();
            assertThat(exact.rows().getFirst().get("code")).isEqualTo(prefix + "0419");
            var broad = query(request("product-master-list", "header", "A210同名物料", "code", "asc", filters, "", "", 1, 20, false));
            assertThat(broad.total()).isEqualTo(105);
            assertThat(broad.rows()).hasSize(20);
    }

    private ListQueryResult query(ListQueryRequest request) {
        return provider.queryPage(request, registry.contractFor(request.listKey(), request.view()), support);
    }
    private ListQueryRequest request(String key, String view, String keyword, String sort, String direction,
                                     String filters, String from, String to, int page, int size, boolean export) {
        return new ListQueryRequest(key,keyword,"",page,size,view,sort,direction,filters,"","","","","","current",from,to,export);
    }
}
