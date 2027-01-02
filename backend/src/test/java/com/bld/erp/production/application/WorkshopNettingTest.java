package com.bld.erp.production.application;

import com.bld.erp.system.tenant.TenantJdbc;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorkshopNettingTest {
    private final LocalDate today=LocalDate.of(2027,1,2);

    @Test void issuedMaterialCapsSameBatchSupplyAndChildReleaseRegardlessOfCode() {
        for (var workshop:List.of("STMP-01","WELD-01","CY")) {
            var db=mock(TenantJdbc.class);
            var task=new HashMap<String,Object>(Map.of("id","child","product_id","part","warehouse_id","w",
                "unit","卷","workshop_id",workshop,"component",true,"plan_id","plan","batch_root","root",
                "plan_delivery_date",today,"task_qty",BigDecimal.TEN));
            task.putAll(Map.of("material","raw","active",true,"net",BigDecimal.valueOf(12),
                "required_qty",BigDecimal.valueOf(20),"completed_qty",BigDecimal.ONE,"discarded",BigDecimal.ONE));
            when(db.queryForList(anyString())).thenAnswer(call->{
                String sql=call.getArgument(0);
                if (sql.contains("WITH issued AS")) {
                    assertThat(sql).contains("d.id=t.workshop_id","d.code=t.department_code","d.enabled","d.audit_status='AUDITED'");
                    return List.of(task);
                }
                if (sql.contains("FROM md_warehouse ORDER BY")) return List.of(Map.of("id","w","usable",true,"code","W"));
                if (sql.contains("FROM md_product ORDER BY")) return List.of(Map.of("id","part","usable",true,"unit","卷","code","P"));
                return new ArrayList<>();
            });
            var supply=new ProductionSupplyQuery(db).load();
            var root=new HashMap<String,Object>(Map.of("id","line","plan_id","plan","batch_root","root",
                "kind","TASK","source_id","edge","product_id","part","warehouse_id","w","unit","卷",
                "need_date",today,"qty",BigDecimal.TEN));
            root.put("bom_revision",1);
            Map<String,Object> edge=Map.of("id","bom","edge","edge","revision",1,"material_id","part","child","sub","workshop_id",workshop);
            var demand=new ProductionDemandQuery.Demand(List.of(Map.of("id","sub","product_id","part","has_main",true)),
                List.of(root),List.of(edge),List.of());
            var preview=new ProductionNetting("account","plan",Map.of("line",BigDecimal.valueOf(8))).run(demand,supply,today);
            var row=(Map<?,?>)((List<?>)preview.get("rows")).getFirst();
            assertThat(row.get("adjustable")).isEqualTo(true);
            assertThat(new BigDecimal(row.get("wip").toString())).isEqualByComparingTo("4");
            assertThat(new BigDecimal(row.get("netGap").toString())).isEqualByComparingTo("6");
            assertThat(new BigDecimal(row.get("releaseQty").toString())).isEqualByComparingTo("8");
            root.put("batch_root","another");
            var other=new ProductionNetting("account","plan",Map.of()).run(demand,supply,today);
            var unshared=(Map<?,?>)((List<?>)other.get("rows")).getFirst();
            assertThat(new BigDecimal(unshared.get("netGap").toString())).isEqualByComparingTo("10");
        }
    }
}
