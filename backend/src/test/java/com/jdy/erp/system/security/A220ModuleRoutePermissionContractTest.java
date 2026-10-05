package com.jdy.erp.system.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.annotation.Annotation;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.jdy.erp.shared.application.DocumentAction;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.annotation.AnnotationUtils;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

/**
 * Independent endpoint expectations transcribed from the existing module routes and their
 * service effects under the A220 contract. Do not derive expected actions from annotations,
 * route suffixes, the document permission registry, or the set of write HTTP verbs.
 */
@SpringBootTest
@ActiveProfiles("test")
class A220ModuleRoutePermissionContractTest {
    private static final Set<String> MODULE_PACKAGES = Set.of(
        "com.jdy.erp.sales.api", "com.jdy.erp.purchase.api", "com.jdy.erp.inventory.api",
        "com.jdy.erp.production.api", "com.jdy.erp.outsourcing.api"
    );

    // method | complete path | fixed document type | action
    // Selectable/preview routes name the target document, not the source being queried.
    private static final String DOCUMENT_ROUTES = """
        GET /api/delivery-notices/{billNo} deliveryNotice READ
        POST /api/delivery-notices/draft deliveryNotice CREATE
        POST /api/delivery-notices/{billNo}/audit deliveryNotice AUDIT
        POST /api/delivery-notices/{billNo}/reverse deliveryNotice REVERSE
        DELETE /api/delivery-notices/{billNo} deliveryNotice DELETE
        GET /api/delivery-notices/selectable-lines salesOut CREATE
        GET /api/delivery-notices/{billNo}/stock deliveryNotice READ
        POST /api/sales-orders/draft salesOrder CREATE
        POST /api/sales-orders/{billNo}/audit salesOrder AUDIT
        POST /api/sales-orders/{billNo}/reverse salesOrder REVERSE
        DELETE /api/sales-orders/{billNo} salesOrder DELETE
        GET /api/sales-orders/{billNo} salesOrder READ
        GET /api/sales-orders/selectable-lines deliveryNotice CREATE
        GET /api/sales-orders/{billNo}/export salesOrder READ
        GET /api/sales-orders/{billNo}/print salesOrder READ
        GET /api/sales-outs/{billNo} salesOut READ
        POST /api/sales-outs/draft salesOut CREATE
        POST /api/sales-outs/{billNo}/audit salesOut AUDIT
        POST /api/sales-outs/{billNo}/reverse salesOut REVERSE
        POST /api/sales-outs/{billNo}/void salesOut DELETE
        DELETE /api/sales-outs/{billNo} salesOut DELETE
        POST /api/sales-outs/{billNo}/red-reverse salesOut REVERSE
        POST /api/sales-quotes/draft salesQuote CREATE
        POST /api/sales-quotes/{billNo}/audit salesQuote AUDIT
        POST /api/sales-quotes/{billNo}/reverse salesQuote REVERSE
        DELETE /api/sales-quotes/{billNo} salesQuote DELETE
        POST /api/sales-quotes/{billNo}/valid salesQuote AUDIT
        GET /api/sales-quotes/{billNo} salesQuote READ
        GET /api/sales-quotes/selectable-lines salesOrder CREATE
        POST /api/sales-returns/draft salesReturn CREATE
        GET /api/sales-returns/{billNo} salesReturn READ
        POST /api/sales-returns/{billNo}/audit salesReturn AUDIT
        POST /api/sales-returns/{billNo}/reverse salesReturn REVERSE
        DELETE /api/sales-returns/{billNo} salesReturn DELETE
        GET /api/purchase-ins/{billNo} purchaseIn READ
        POST /api/purchase-ins/draft purchaseIn CREATE
        POST /api/purchase-ins/{billNo}/audit purchaseIn AUDIT
        POST /api/purchase-ins/{billNo}/reverse purchaseIn REVERSE
        DELETE /api/purchase-ins/{billNo} purchaseIn DELETE
        POST /api/purchase-ins/{billNo}/void purchaseIn DELETE
        POST /api/purchase-ins/{billNo}/red-reverse purchaseIn REVERSE
        GET /api/purchase-orders/{billNo} purchaseOrder READ
        GET /api/purchase-orders/selectable-lines purchaseIn CREATE
        GET /api/purchase-orders/selectable-requisition-lines purchaseOrder CREATE
        POST /api/purchase-orders/draft purchaseOrder CREATE
        POST /api/purchase-orders/{billNo}/audit purchaseOrder AUDIT
        POST /api/purchase-orders/{billNo}/reverse purchaseOrder REVERSE
        GET /api/purchase-plans/{billNo} purchasePlan READ
        POST /api/purchase-plans/{billNo}/audit purchasePlan AUDIT
        POST /api/purchase-plans/{billNo}/reverse purchasePlan REVERSE
        POST /api/purchase-plans/{billNo}/push-down-order purchaseOrder CREATE
        DELETE /api/purchase-plans/{billNo} purchasePlan DELETE
        GET /api/purchase-requisitions/{billNo} purchaseRequisition READ
        POST /api/purchase-requisitions/draft purchaseRequisition CREATE
        POST /api/purchase-requisitions/{billNo}/audit purchaseRequisition AUDIT
        POST /api/purchase-requisitions/{billNo}/reverse purchaseRequisition REVERSE
        POST /api/purchase-requisitions/{billNo}/push-down purchasePlan CREATE
        GET /api/purchase-returns/{billNo} purchaseReturn READ
        GET /api/purchase-returns/selectable-lines purchaseReturn CREATE
        GET /api/purchase-returns/{billNo}/replenishment-preview purchaseReturn READ
        POST /api/purchase-returns/{billNo}/replenishment-review purchaseReturn AUDIT
        POST /api/purchase-returns/draft purchaseReturn CREATE
        POST /api/purchase-returns/{billNo}/audit purchaseReturn AUDIT
        POST /api/purchase-returns/{billNo}/reverse purchaseReturn REVERSE
        DELETE /api/purchase-returns/{billNo} purchaseReturn DELETE
        POST /api/purchase-returns/{billNo}/void purchaseReturn DELETE
        GET /api/other-stock-ins/{billNo} otherStockIn READ
        POST /api/other-stock-ins/draft otherStockIn CREATE
        POST /api/other-stock-ins/{billNo}/audit otherStockIn AUDIT
        POST /api/other-stock-ins/{billNo}/reverse otherStockIn REVERSE
        POST /api/other-stock-ins/{billNo}/void otherStockIn DELETE
        GET /api/other-stock-outs/{billNo} otherStockOut READ
        POST /api/other-stock-outs/draft otherStockOut CREATE
        POST /api/other-stock-outs/{billNo}/audit otherStockOut AUDIT
        POST /api/other-stock-outs/{billNo}/reverse otherStockOut REVERSE
        POST /api/other-stock-outs/{billNo}/void otherStockOut DELETE
        GET /api/stock-counts/book-quantity stockCount CREATE
        GET /api/stock-counts/{billNo} stockCount READ
        POST /api/stock-counts/draft stockCount CREATE
        POST /api/stock-counts/{billNo}/audit stockCount AUDIT
        POST /api/stock-counts/{billNo}/reverse stockCount REVERSE
        POST /api/stock-counts/{billNo}/recount-preview stockCount CREATE
        POST /api/stock-counts/{billNo}/recount stockCount CREATE
        POST /api/stock-counts/{billNo}/void stockCount DELETE
        GET /api/stock-count-gains/{billNo} stockCountGain READ
        POST /api/stock-count-gains/draft stockCountGain CREATE
        POST /api/stock-count-gains/{billNo}/audit stockCountGain AUDIT
        POST /api/stock-count-gains/{billNo}/reverse stockCountGain REVERSE
        POST /api/stock-count-gains/{billNo}/void stockCountGain DELETE
        GET /api/stock-count-losses/{billNo} stockCountLoss READ
        POST /api/stock-count-losses/draft stockCountLoss CREATE
        POST /api/stock-count-losses/{billNo}/audit stockCountLoss AUDIT
        POST /api/stock-count-losses/{billNo}/reverse stockCountLoss REVERSE
        POST /api/stock-count-losses/{billNo}/void stockCountLoss DELETE
        GET /api/stock-transfers/{billNo} stockTransfer READ
        POST /api/stock-transfers/draft stockTransfer CREATE
        POST /api/stock-transfers/{billNo}/audit stockTransfer AUDIT
        POST /api/stock-transfers/{billNo}/reverse stockTransfer REVERSE
        POST /api/stock-transfers/{billNo}/void stockTransfer DELETE
        GET /api/production/material-returns/preview materialReturn CREATE
        GET /api/production/material-returns/{billNo} materialReturn READ
        POST /api/production/material-returns/draft materialReturn CREATE
        POST /api/production/material-returns/{billNo}/audit materialReturn AUDIT
        POST /api/production/material-returns/{billNo}/reverse materialReturn REVERSE
        DELETE /api/production/material-returns/{billNo} materialReturn DELETE
        GET /api/production/material-scraps/{billNo} materialScrap READ
        GET /api/production/material-issues/{billNo}/material-scrap-preview materialScrap CREATE
        POST /api/production/material-issues/{billNo}/push-material-scrap materialScrap CREATE
        POST /api/production/material-scraps/draft materialScrap CREATE
        DELETE /api/production/material-scraps/{billNo} materialScrap DELETE
        POST /api/production/material-scraps/{billNo}/audit materialScrap AUDIT
        POST /api/production/material-scraps/{billNo}/reverse materialScrap REVERSE
        POST /api/production/material-scraps/{billNo}/stock-in materialScrap AUDIT
        POST /api/production/material-scraps/{billNo}/reverse-stock-in materialScrap REVERSE
        GET /api/production/material-issues/{billNo} materialIssue READ
        GET /api/production/product-ins/{billNo} productIn READ
        POST /api/production/tasks productionTask CREATE
        GET /api/production/tasks/{billNo} productionTask READ
        POST /api/production/tasks/{billNo}/audit productionTask AUDIT
        POST /api/production/tasks/{billNo}/reverse productionTask REVERSE
        POST /api/production/plans productionPlan CREATE
        GET /api/production/plans/{billNo} productionPlan READ
        POST /api/production/plans/{billNo}/audit productionPlan AUDIT
        POST /api/production/plans/{billNo}/reverse productionPlan REVERSE
        POST /api/production/plans/{billNo}/push-down productionPlan CREATE
        POST /api/production/plans/{billNo}/tasks productionTask CREATE
        GET /api/production/plans/{billNo}/kit-analysis productionPlan READ
        POST /api/production/tasks/{billNo}/issue materialIssue CREATE
        GET /api/production/tasks/{billNo}/material-issue-preview materialIssue CREATE
        POST /api/production/material-issues/draft materialIssue CREATE
        POST /api/production/material-issues/{billNo}/audit materialIssue AUDIT
        POST /api/production/material-issues/{billNo}/reverse materialIssue REVERSE
        POST /api/production/material-issues/{billNo}/red-reverse materialIssue REVERSE
        POST /api/production/material-issues/{billNo}/push-product-in productIn CREATE
        POST /api/production/product-ins/draft productIn CREATE
        POST /api/production/product-ins/{billNo}/audit productIn AUDIT
        POST /api/production/tasks/{billNo}/complete productIn CREATE
        POST /api/production/product-ins/{billNo}/reverse productIn REVERSE
        POST /api/production/product-ins/{billNo}/red-reverse productIn REVERSE
        """;

    // Outsourcing keeps the existing production.document group without registering types.
    // Its fifteen effective writes are CREATE x5, AUDIT x5, REVERSE x5; sources need R+C.
    private static final String OUTSOURCING_ROUTES = """
        POST /api/outsourcing/work-orders/draft production.document.read,production.document.create
        POST /api/outsourcing/work-orders/{billNo}/audit production.document.read,production.document.audit
        GET /api/outsourcing/work-orders/{billNo} production.document.read
        POST /api/outsourcing/work-orders/{billNo}/reverse production.document.read,production.document.reverse
        GET /api/outsourcing/work-orders/sources production.document.read,production.document.create
        POST /api/outsourcing/work-orders/{billNo}/push-issue production.document.read,production.document.create
        POST /api/outsourcing/work-orders/{billNo}/push-receipt production.document.read,production.document.create
        POST /api/outsourcing/issues/{billNo}/audit production.document.read,production.document.audit
        GET /api/outsourcing/issues/{billNo} production.document.read
        POST /api/outsourcing/issues/{billNo}/reverse production.document.read,production.document.reverse
        POST /api/outsourcing/receipts/{billNo}/audit production.document.read,production.document.audit
        GET /api/outsourcing/receipts/{billNo} production.document.read
        POST /api/outsourcing/receipts/{billNo}/reverse production.document.read,production.document.reverse
        GET /api/outsourcing/receipts/sources production.document.read,production.document.create
        POST /api/outsourcing/receipts/{billNo}/push-return production.document.read,production.document.create
        POST /api/outsourcing/receipts/{billNo}/push-scrap production.document.read,production.document.create
        POST /api/outsourcing/returns/{billNo}/audit production.document.read,production.document.audit
        GET /api/outsourcing/returns/{billNo} production.document.read
        POST /api/outsourcing/returns/{billNo}/reverse production.document.read,production.document.reverse
        POST /api/outsourcing/scraps/{billNo}/audit production.document.read,production.document.audit
        GET /api/outsourcing/scraps/{billNo} production.document.read
        POST /api/outsourcing/scraps/{billNo}/reverse production.document.read,production.document.reverse
        """;

    // Deliberate non-A220 business permission exceptions: test-only adjustment retains its
    // application environment fence; opening/stock settings/BOM keep their dedicated codes.
    // The three surface-process handlers remain retired (410); they grant no live workflow.
    private static final String UNCHANGED_FIXED_ROUTES = """
        POST /api/inventory/adjustments system.account_set.manage
        GET /api/inventory/opening-stock inventory.opening_stock.manage
        PUT /api/inventory/opening-stock inventory.opening_stock.manage
        GET /api/inventory/stock-alert-settings inventory.stock.view
        PUT /api/inventory/stock-alert-settings inventory.stock_alert.manage
        DELETE /api/inventory/stock-alert-settings/{id} inventory.stock_alert.manage
        POST /api/production/boms master.data.manage
        GET /api/production/boms/{code} master.data.manage
        GET /api/production/boms/{code}/audit-preview master.data.manage
        POST /api/production/boms/{code}/audit master.data.manage
        POST /api/production/boms/{code}/reverse master.data.manage
        POST /api/production/boms/{code}/enable master.data.manage
        POST /api/production/boms/{code}/disable master.data.manage
        DELETE /api/production/boms/{code} master.data.manage
        POST /api/outsourcing/surface-processes/draft production.document.audit
        POST /api/outsourcing/surface-processes/{billNo}/audit production.document.audit
        POST /api/outsourcing/surface-processes/{billNo}/complete production.document.audit
        """;

    // Existing narrow price lookups remain authenticated recording aids, not whole documents.
    private static final Set<String> RECORDING_LOOKUPS = Set.of(
        "GET /api/sales-prices/unit-price", "GET /api/sales-prices/unit-price-sources"
    );

    @Autowired
    @Qualifier("requestMappingHandlerMapping")
    private RequestMappingHandlerMapping handlerMapping;

    @Test
    void everyRegisteredModuleRouteMatchesTheIndependentActionMatrix() {
        var expected = expectedRoutes();
        var actual = new LinkedHashMap<String, HandlerMethod>();
        handlerMapping.getHandlerMethods().forEach((mapping, handler) -> {
            if (!MODULE_PACKAGES.contains(handler.getBeanType().getPackageName())) {
                return;
            }
            assertThat(mapping.getMethodsCondition().getMethods())
                .as("Module handlers must declare their HTTP methods: %s", handler).isNotEmpty();
            for (var method : mapping.getMethodsCondition().getMethods()) {
                for (var path : mapping.getPatternValues()) {
                    var route = method + " " + path;
                    assertThat(actual.put(route, handler)).as("Duplicate route: %s", route).isNull();
                }
            }
        });

        assertThat(expected).hasSize(180);
        assertThat(actual.keySet()).containsExactlyInAnyOrderElementsOf(expected.keySet());
        expected.forEach((route, expectation) -> {
            var handler = actual.get(route);
            var document = find(handler, RequireDocumentPermission.class);
            var fixed = find(handler, RequirePermission.class);
            assertThat(find(handler, WriteAccess.class)).as(route).isNull();
            if (expectation.type() != null) {
                assertThat(document).as(route).isNotNull();
                assertThat(document.type()).as(route + " fixed target").isEqualTo(expectation.type());
                assertThat(document.action()).as(route + " action").isEqualTo(expectation.action());
                assertThat(fixed).as(route + " must not also inherit old audit").isNull();
            } else if (!expectation.permissions().isEmpty()) {
                assertThat(document).as(route).isNull();
                assertThat(fixed).as(route).isNotNull();
                assertThat(fixed.value()).as(route + " ALL permissions")
                    .containsExactlyElementsOf(expectation.permissions());
            } else {
                assertThat(document).as(route + " existing recording lookup").isNull();
                assertThat(fixed).as(route + " existing recording lookup").isNull();
            }
        });
    }

    private Map<String, Expectation> expectedRoutes() {
        var expected = new LinkedHashMap<String, Expectation>();
        DOCUMENT_ROUTES.lines().filter(line -> !line.isBlank()).forEach(line -> {
            var parts = line.trim().split("\\s+");
            add(expected, parts[0] + " " + parts[1],
                new Expectation(parts[2], DocumentAction.valueOf(parts[3]), List.of()));
        });
        (OUTSOURCING_ROUTES + UNCHANGED_FIXED_ROUTES).lines().filter(line -> !line.isBlank()).forEach(line -> {
            var parts = line.trim().split("\\s+");
            add(expected, parts[0] + " " + parts[1],
                new Expectation(null, null, List.of(parts[2].split(","))));
        });
        RECORDING_LOOKUPS.forEach(route -> add(expected, route, new Expectation(null, null, List.of())));
        return expected;
    }

    private void add(Map<String, Expectation> expected, String route, Expectation value) {
        assertThat(expected.put(route, value)).as("Duplicate expectation: %s", route).isNull();
    }

    private <A extends Annotation> A find(HandlerMethod handler, Class<A> type) {
        var annotation = AnnotationUtils.findAnnotation(handler.getMethod(), type);
        return annotation == null ? AnnotationUtils.findAnnotation(handler.getBeanType(), type) : annotation;
    }

    private record Expectation(String type, DocumentAction action, List<String> permissions) {
    }
}
