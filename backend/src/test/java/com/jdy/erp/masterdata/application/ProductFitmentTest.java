package com.jdy.erp.masterdata.application;

import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import static com.jdy.erp.masterdata.application.ProductFitmentQueryService.Row;
import static com.jdy.erp.masterdata.application.ProductFitmentService.*;
import static org.assertj.core.api.Assertions.*;

class ProductFitmentTest {
    private Row row(int n,boolean primary) {
        return new Row(new UUID(0,n),null,null,null,"OE"+n,primary,n,null,false);
    }

    @Test void primaryIsStableAndFallsBackAfterRemoval() {
        var old=List.of(row(1,false),row(2,true),row(3,false));
        assertThat(primary(prepare(List.of(row(3,false),row(2,false),row(1,false)),old)).id()).isEqualTo(row(2,true).id());
        assertThat(primary(prepare(List.of(row(3,false),row(1,false)),old)).id()).isEqualTo(row(1,true).id());
        assertThat(primary(prepare(List.of(),old))).isNull();
    }

    @Test void rejectForeignRowsRepeatedIdsAndMultiplePrimaries() {
        var old=List.of(row(1,true),row(2,false));
        for (var invalid:List.of(List.of(row(3,true)),List.of(row(1,true),row(1,false)),List.of(row(1,true),row(2,true)))) {
            assertThatThrownBy(()->prepare(invalid,old)).isInstanceOf(ResponseStatusException.class);
        }
    }
}
