package com.jdy.erp.masterdata.application;

import java.math.BigDecimal;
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
        var input=new PartnerAdjustment.Preview(java.util.List.of(UUID.randomUUID()),PartnerPriceWriter.Currency.CNY,
            true,"FIXED",delta,"test",false);
        assertThatThrownBy(()->service.plan(input,false)).isInstanceOfSatisfying(ResponseStatusException.class,
            e->assertThat(e.getStatusCode().value()).isEqualTo(400));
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
}
