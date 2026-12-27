package com.bld.erp;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ControlArmKitHttpTest extends HttpSecurityFixture {
    private static final String API="/api/sales/kits/";
    private final ObjectMapper json=new ObjectMapper();
    private final UUID kit=UUID.randomUUID();
    private JdbcTemplate raw;
    private String warehouse;
    private List<String> product;
    private List<String> supplier;

    private ObjectNode command(long version,Object data) {
        var body=json.createObjectNode().put("expectedVersion",version).put("requestId",UUID.randomUUID().toString());
        body.set("data",json.valueToTree(data));
        return body;
    }

    private ObjectNode fixture() throws Exception {
        var account=NativeFixture.create(lifecycle,platform,owner,"KIT"+UUID.randomUUID().toString().substring(0,8));
        id=account.get("id").toString();
        raw=new JdbcTemplate(new DriverManagerDataSource(NativeFixture.tenantUrl(account.get("databaseName").toString()),
            System.getenv("BLD_MAINTENANCE_DB_USERNAME"),System.getenv("BLD_MAINTENANCE_DB_PASSWORD")));
        raw.update("UPDATE tenant_runtime_state SET initialized=true");
        platform.update("UPDATE sys_account_set SET initialized=true WHERE id=?::uuid",id);
        session=loginAccount(account.get("code").toString());
        raw.update("UPDATE md_product SET enabled=true,is_inventory=true,audit_status='AUDITED'");
        raw.update("UPDATE md_supplier SET enabled=true,audit_status='AUDITED'");
        warehouse=raw.queryForObject("SELECT id::text FROM md_warehouse WHERE enabled AND audit_status='AUDITED' ORDER BY code LIMIT 1",String.class);
        product=raw.queryForList("SELECT id::text FROM md_product ORDER BY code LIMIT 3",String.class);
        supplier=raw.queryForList("SELECT id::text FROM md_supplier ORDER BY code LIMIT 2",String.class);
        raw.update("""
            INSERT INTO inv_stock_balance(product_id,warehouse_id,qty_available,qty_on_hand)
            SELECT id,?::uuid,5,5 FROM md_product ON CONFLICT(product_id,warehouse_id)
            DO UPDATE SET qty_available=5,qty_on_hand=5,qty_reserved=0
            """,warehouse);
        var parts=new ArrayList<Object>();
        for(int i=0;i<3;i++) {
            var offers=new ArrayList<Object>();
            if(i<2) for(int j=0;j<2;j++) offers.add(Map.of("id",supplier.get(j),"price",j==0?"1.25":"2.10","days",3,"preferred",i==j));
            parts.add(Map.of("id",product.get(i),"source",i==2?"carton":"purchased","position","位置"+i,
                "perKit",i==0?"2":"1","offers",offers));
        }
        return command(0,Map.of("id",kit,"code","KIT330","name","控制臂","customerCode","C330","published",true,"parts",parts));
    }

    private JsonNode send(String path,ObjectNode body,int expected) throws Exception {
        return purchasePost(API+path,body.toString(),expected);
    }

    private int pack(ObjectNode body) throws Exception {
        return mvc.perform(post(API+"pack").session(session).header(HEADER,id).contentType("application/json")
            .content(body.toString())).andReturn().getResponse().getStatus();
    }

    @Test void inventoryRevokedBeforeKitDispatch() throws Exception {
        send("save",fixture(),200);
        var counted=Map.of(product.get(0),"2",product.get(1),"1",product.get(2),"1");
        var pack=command(1,Map.of("id",kit,"warehouse",warehouse,"boxes",1,"standalonePieces","0","checked",List.of(counted)));
        var balances=raw.queryForList("SELECT * FROM inv_stock_balance ORDER BY product_id,warehouse_id");
        var movements=raw.queryForList("SELECT * FROM inv_stock_txn ORDER BY id");
        raw.update("UPDATE md_product SET is_inventory=false WHERE id=?::uuid",product.getLast());
        send("pack",pack,409);
        assertThat(raw.queryForList("SELECT * FROM inv_stock_balance ORDER BY product_id,warehouse_id")).isEqualTo(balances);
        assertThat(raw.queryForList("SELECT * FROM inv_stock_txn ORDER BY id")).isEqualTo(movements);
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_kit_dispatch",Integer.class)).isZero();
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_kit_dispatch_line",Integer.class)).isZero();
        send("pack",pack,409);
    }

    @Test void splitAndConcurrentPacking() throws Exception {
        var body=fixture();
        var saved=send("save",body,200);
        assertThat(saved.get("piecesWithoutPackaging").asText()).isEqualTo("3");
        assertThat(send("save",body,200)).isEqualTo(saved);
        send("save",body.deepCopy().put("expectedVersion",1),409);
        var stock=Map.of(product.get(0),"5",product.get(1),"5",product.get(2),"5");
        var split=command(1,Map.of("id",kit,"warehouse",warehouse,"boxes",6,"standalonePieces","4","choices",Map.of(),"stock",stock));
        var stale=split.deepCopy();
        ((ObjectNode)stale.at("/data/stock")).put(product.getFirst(),"4");
        send("split",stale,409);
        var result=send("split",split,200);
        assertThat(result.path("groups").size()).isEqualTo(2);
        assertThat(result.path("pricedSubtotal").asText()).isEqualTo("10.85");
        assertThat(result.path("piecesWithoutPackaging").asText()).isEqualTo("22");
        mvc.perform(get(API+kit+"/last-split?warehouse="+warehouse).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        var counted=Map.of(product.get(0),"2",product.get(1),"1",product.get(2),"1");
        var pack=command(2,Map.of("id",kit,"warehouse",warehouse,"boxes",2,"standalonePieces","0","checked",List.of(counted,counted)));
        var bad=pack.deepCopy().put("requestId",UUID.randomUUID().toString());
        ((ObjectNode)bad.at("/data/checked/1")).put(product.get(2),"0");
        send("pack",bad,400);
        var other=pack.deepCopy().put("requestId",UUID.randomUUID().toString());
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->pack(pack));
            var b=pool.submit(()->pack(other));
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(200,409);
            var winner=a.get()==200?pack:other;
            send("pack",winner,200);
            send("pack",winner.put("expectedVersion",3),409);
        }
        assertThat(raw.queryForObject("""
            SELECT count(*) FROM sales_kit_dispatch_line l JOIN inv_stock_txn t
             ON t.source_bill_line_id=l.id AND t.source_bill_id=l.dispatch_id AND t.product_id=l.product_id
             JOIN inv_stock_balance b ON b.product_id=l.product_id AND b.warehouse_id=t.warehouse_id
             WHERE t.source_bill_type='KIT_DISPATCH' AND t.qty_delta=-l.qty AND b.qty_available=5-l.qty AND b.qty_on_hand=b.qty_available
            """,Integer.class)).isEqualTo(3);
        assertThat(raw.queryForObject("SELECT sum(qty) FROM sales_kit_dispatch_line",Integer.class)).isEqualTo(8);
        // The competing dispatch already consumed four units. Use the live version to isolate stock from CAS.
        var balances=raw.queryForList("SELECT * FROM inv_stock_balance ORDER BY product_id,warehouse_id");
        var movements=raw.queryForList("SELECT * FROM inv_stock_txn ORDER BY id");
        send("pack",bad.put("requestId",UUID.randomUUID().toString()).put("expectedVersion",3),400);
        var shortage=send("pack",other.put("requestId",UUID.randomUUID().toString()).put("expectedVersion",3),409);
        assertThat(shortage.path("message").asText()).isEqualTo("可用库存不足，请刷新核对");
        assertThat(raw.queryForList("SELECT * FROM inv_stock_balance ORDER BY product_id,warehouse_id")).isEqualTo(balances);
        assertThat(raw.queryForList("SELECT * FROM inv_stock_txn ORDER BY id")).isEqualTo(movements);
        assertThat(raw.queryForObject("SELECT version FROM sales_kit WHERE id=?",Long.class,kit)).isEqualTo(3L);
        assertThat(raw.queryForObject("SELECT count(*) FROM sales_kit_dispatch",Integer.class)).isOne();
    }

    @Test void grantsAndTenantIsolation() throws Exception {
        var first=id;
        var recipe=fixture();
        var quick=command(0,Map.of("type","supplier","code","SUP330","name","试验供应商"));
        try {
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='master.product.write'");
            send("create",command(0,Map.of("type","product","code","BLOCK391","name","禁止")),403);
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code='master.product.write'");
            send("create",command(0,Map.of("type","unknown")),400);
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code='master.data.manage'");
            send("create",quick,403);
            platform.update("UPDATE sys_permission_catalog SET enabled=false WHERE permission_code IN ('sales.kit.manage','sales.kit.pack')");
            send("save",recipe,403);
            send("pack",recipe,403);
        } finally {
            platform.update("UPDATE sys_permission_catalog SET enabled=true WHERE permission_code IN ('sales.kit.manage','sales.kit.pack','master.data.manage','master.product.write')");
        }
        assertThat(send("create",quick,200)).isEqualTo(send("create",quick,200));
        assertThat(raw.queryForObject("SELECT audit_status FROM md_supplier WHERE code='SUP330'",String.class)).isEqualTo("DRAFT");
        var refs=json.readTree(mvc.perform(get(API+"references").session(session).header(HEADER,id))
            .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        for(String key:List.of("names","units")) {
            assertThat(refs.at("/"+key+"/0/code").asText()).isNotBlank();
            assertThat(refs.at("/"+key+"/0/name").asText()).isNotBlank();
        }
        var productDraft=command(0,Map.of("type","product","code","K330-P",
            "name",refs.at("/names/0/name").asText(),"unit",refs.at("/units/0/name").asText(),
            "categoryId",refs.at("/categories/0/id").asText()));
        var created=send("create",productDraft,200);
        assertThat(raw.queryForObject("SELECT audit_status FROM md_product WHERE code='K330-P'",String.class)).isEqualTo("DRAFT");
        var data=(ObjectNode)recipe.get("data");
        ((ObjectNode)data.at("/parts/0")).put("id",created.get("id").asText());
        data.put("published",false);
        send("save",recipe,200);
        mvc.perform(get(API+kit+"?warehouse="+warehouse).session(session).header(HEADER,id))
            .andExpect(status().isOk()).andExpect(jsonPath("$.parts[0].enabled").value(true))
            .andExpect(jsonPath("$.parts[0].audited").value(false));
        send("save",command(1,data),200);
        send("save",command(2,data.put("published",true)),409);
        raw.update("UPDATE md_product SET audit_status='AUDITED' WHERE code='K330-P'");
        send("save",command(2,data),200);
        raw.update("UPDATE md_product SET audit_status='DRAFT' WHERE code='K330-P'");
        var shipment=command(3,Map.of("id",kit,"warehouse",warehouse,"boxes",1,"standalonePieces","0"));
        send("split",shipment,409);
        send("pack",shipment,409);
        session=loginAccount("FIRST");
        id=first;
        mvc.perform(get(API+kit+"?warehouse="+warehouse).session(session).header(HEADER,id)).andExpect(status().isNotFound());
    }
}
