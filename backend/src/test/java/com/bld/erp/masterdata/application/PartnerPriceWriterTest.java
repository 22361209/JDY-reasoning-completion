package com.bld.erp.masterdata.application;

import com.bld.erp.shared.application.DocumentFxCalculator.Currency;

import java.math.BigDecimal;
import com.bld.erp.shared.application.DocumentFxCalculator;
import com.bld.erp.shared.application.DocumentFxCalculator.Amount;
import com.bld.erp.shared.application.TaxAmountCalculator;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.server.ResponseStatusException;
import static org.assertj.core.api.Assertions.*;

class PartnerPriceWriterTest {
    private PartnerPriceWriter.Price price(String amount, String rate, boolean confirm) {
        return new PartnerPriceWriter.Price(new BigDecimal(amount), true, new BigDecimal(rate),
            "首价", UUID.randomUUID(), null, confirm);
    }

    @ParameterizedTest
    @ValueSource(strings={"-1", "0", "0.0000001", "1000000000000"})
    void rejectInvalidOrUnconfirmedPrice(String value) {
        assertThatThrownBy(() -> PartnerPriceWriter.validate(price(value, "13", false)))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
    }

    @ParameterizedTest
    @ValueSource(strings={"-0.01", "100.0001", "1.12345"})
    void rejectInvalidRate(String rate) {
        assertThatThrownBy(() -> PartnerPriceWriter.validate(price("1", rate, false)))
            .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
    }

    @ParameterizedTest
    @ValueSource(strings={"1e2","1E-6","\"+10\"","\" 1\"","\"NaN\"","\"Infinity\""})
    void rejectNonDecimalTokens(String token) {
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        assertThatThrownBy(()->mapper.readValue("{\"unitPrice\":"+token+"}",PartnerPriceWriter.Price.class))
            .isInstanceOf(com.fasterxml.jackson.core.JsonProcessingException.class);
    }

    @ParameterizedTest
    @ValueSource(strings={"0.0000001","1.1234567","1000000000000"})
    void rejectOutOfRangeDelta(String delta) {
        var service=new PartnerAdjustment(null,"md_customer","CUSTOMER","test",UUID.randomUUID());
        var input=new PartnerAdjustment.Preview(java.util.List.of(UUID.randomUUID()),Currency.CNY,
            true,"FIXED",delta,"test",false);
        assertThatThrownBy(()->service.plan(input,false)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(400));
    }

    @Test void customerAndSupplierReasonsAreValidatedAfterBinding() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        String edge = "\u200b\u0085\ufeff\u00a0\u0085\u200b";
        String interior = "调\u200b价";
        for (String raw : java.util.List.of("", "\u200b", "\ufeff", edge, edge + interior + edge,
                "字".repeat(1000), "字".repeat(1001), edge + "😀".repeat(500) + edge, "😀".repeat(500) + "x")) {
            var json = mapper.writeValueAsString(java.util.Map.of("prices", java.util.Map.of("USD",
                java.util.Map.of("unitPrice","999999999999.999999","taxRate","100.0000","taxIncluded",true,
                    "reason",raw,"requestId",UUID.randomUUID()))));
            var customer = mapper.readValue(json, CustomerMaterialPriceService.Create.class);
            var supplier = mapper.readValue(json, SupplierMaterialPriceService.Create.class);
            for (var price : java.util.List.of(customer.prices().get(Currency.USD), supplier.prices().get(Currency.USD))) {
                assertThat(price.reason()).isEqualTo(raw);
                String expected = raw.replace(edge, "");
                if (expected.length() > 1000) {
                    assertThatThrownBy(() -> PartnerPriceWriter.validate(price))
                        .isInstanceOfSatisfying(com.bld.erp.shared.application.OperationReason.TooLong.class,
                            e -> assertThat(e.getReason()).isEqualTo("原因不能超过1000字"));
                } else if (expected.isEmpty() || raw.equals("\u200b") || raw.equals("\ufeff")) {
                    assertThatThrownBy(() -> PartnerPriceWriter.validate(price))
                        .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(400));
                } else assertThat(PartnerPriceWriter.validate(price)).isEqualTo(expected);
            }
        }
        for (String code : new String[]{null, "", "cny", " CNY ", "XXX"}) {
            assertThatThrownBy(() -> PartnerPriceRules.currency(code)).isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test void unicodeBoundaries() {
        assertThat(MasterCodePolicy.importInternal(null)).isEmpty();
        assertThat(MasterCodePolicy.invalidImportCode(null)).isTrue();
        String inside = "A" + " ".repeat(32765) + "B";
        assertThat(MasterCodePolicy.importInternal(inside)).isEqualTo(inside);
        assertThat(MasterCodePolicy.importInternal("\u0085\u00a0\u3000a-1\u2003\t")).isEqualTo("a-1");
        for (String reason : new String[]{null, "\u200c", "\u200d"}) {
            assertThatThrownBy(() -> PartnerPriceRules.requiredReason(reason))
                .isInstanceOfSatisfying(ResponseStatusException.class,
                    e -> assertThat(e.getReason()).isEqualTo("调价原因不能为空"));
        }
    }

    @Test void acceptBoundaries() {
        PartnerPriceWriter.validate(price("0","0",true));
        PartnerPriceWriter.validate(price("999999999999.999999","100.0000",false));
    }
    @ParameterizedTest
    @ValueSource(strings={"1e2","1E-6","\"+10\"","\" 1\"","\"NaN\"","\"Infinity\"","0","\"-0.00\""})
    void rejectInvalidDeltaToken(String token) {
        var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
        assertThatThrownBy(()->mapper.readValue("{\"delta\":"+token+"}",PartnerAdjustment.Preview.class))
            .isInstanceOf(com.fasterxml.jackson.core.JsonProcessingException.class);
    }

    @Test
    void pricesAreCalculatedFromTheEnteredBasis() {
        var tax = new TaxAmountCalculator();
        var p = new BigDecimal("1.234567");
        var net = tax.calculate(BigDecimal.TEN, p, null, false);
        assertThat(net.unitPrice()).isEqualTo(p);
        assertThat(net.taxInclusiveUnitPrice()).isEqualByComparingTo("1.395061");
        assertThat(net.priceTaxTotal()).isEqualByComparingTo("13.96");
        var gross = tax.calculate(BigDecimal.TEN, p, null, true);
        assertThat(gross.originalUnitPrice()).isEqualTo(p);
        assertThat(gross.unitPrice()).isEqualByComparingTo("1.092537");
        assertThat(gross.amount()).isEqualByComparingTo("10.93");
        assertThat(gross.taxAmount()).isEqualByComparingTo("1.42");
    }

    @Test
    void baseAmountsAndRefundsReconcile() {
        var cent = new Amount(new BigDecimal("0.01"), new BigDecimal("0.01"));
        var result = DocumentFxCalculator.allocate(java.util.List.of(cent, cent, cent), new BigDecimal("7.4"));
        assertThat(result.lines()).extracting(a -> a.gross().toPlainString()).containsExactly("0.07","0.07","0.08");
        var total = new Amount(new BigDecimal("1.00"), new BigDecimal("1.13"));
        var paid = total.subtract(total);
        for (int n=0; n<3; n++) {
            paid = paid.add(total.refund(BigDecimal.valueOf(3), BigDecimal.valueOf(n), BigDecimal.ONE, paid));
        }
        assertThat(paid).isEqualTo(total);
        assertThat(total.add(total.negate()).gross()).isZero();
        assertThatThrownBy(() -> total.refund(BigDecimal.ONE, BigDecimal.ONE, BigDecimal.ONE, total))
            .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void onlyCnyHasAnImplicitRate() {
        assertThat(DocumentFxCalculator.rate(Currency.CNY, null)).isEqualTo(new BigDecimal("1.000000"));
        assertThatThrownBy(() -> DocumentFxCalculator.rate(Currency.CNY, BigDecimal.TEN))
            .isInstanceOf(ResponseStatusException.class);
        for (var code : Currency.values()) {
            if (code != Currency.CNY) assertThatThrownBy(() -> DocumentFxCalculator.rate(code, null))
                .isInstanceOf(ResponseStatusException.class);
        }
    }

    @Test void smallTaxAndYenResiduals() {
        var amounts = new TaxAmountCalculator().calculate(new BigDecimal("100"),new BigDecimal("0.0098"),BigDecimal.ONE,false);
        var total = new Amount(amounts.amount(),amounts.priceTaxTotal());
        var sum = new Amount(BigDecimal.ZERO,BigDecimal.ZERO);
        var previous = BigDecimal.ZERO;
        for (int part : new int[]{34,17,49}) {
            var qty = BigDecimal.valueOf(part);
            var refund = total.refund(BigDecimal.valueOf(100),previous,qty,sum);
            assertThat(refund.tax()).isNotNegative();
            assertThat(refund.net()).isNotNegative();
            sum = sum.add(refund);
            previous = previous.add(qty);
        }
        assertThat(sum).isEqualTo(total);
        var taxed = new Amount(new BigDecimal("0.09"),new BigDecimal("0.10"));
        var plain = new Amount(taxed.gross(),taxed.gross());
        for (var lines:java.util.List.of(java.util.List.of(taxed,taxed),java.util.Collections.nCopies(5,plain))) {
            var allocation = DocumentFxCalculator.allocate(lines,new BigDecimal("0.05"));
            assertThat(allocation.lines().stream().reduce(Amount::add).orElseThrow()).isEqualTo(allocation.header());
            assertThat(allocation.lines()).allMatch(a -> a.tax().signum()>=0 && a.net().signum()>=0);
        }
    }
}
