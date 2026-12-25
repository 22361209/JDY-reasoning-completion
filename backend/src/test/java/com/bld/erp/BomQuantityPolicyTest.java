package com.bld.erp;

import java.math.BigDecimal;
import java.math.BigInteger;
import org.junit.jupiter.api.Test;
import static com.bld.erp.production.application.BomQuantityPolicy.*;
import static java.math.BigDecimal.*;
import static org.assertj.core.api.Assertions.*;

class BomQuantityPolicyTest {
    private static final BigDecimal THREE = valueOf(3);
    private static final Usage THIRD = usage(ONE, THREE, null, null, null);

    @Test void exactEdges() {
        assertThat(THIRD.required(of(THREE), ZERO, ZERO).quantity()).isEqualTo(new BigDecimal("1.0000"));
        assertThat(usage(new BigDecimal("0.3755"), ONE, null, null, null)
            .required(of(valueOf(2000)), ZERO, ZERO).quantity()).isEqualTo(new BigDecimal("751.0000"));
        assertThat(THIRD.required(of(ZERO), ZERO, TEN).quantity()).isZero();
        assertThat(THIRD.required(of(THREE), ZERO, TEN).quantity()).isEqualByComparingTo("11");
        var edge = usage(ONE, ONE, null, null, null).required(of(ONE), new BigDecimal("0.004"), ZERO);
        assertThat(edge.display()).isEqualByComparingTo("1.0000");
        assertThat(edge).isEqualTo(of(new BigDecimal("1.00004000")));
        assertThat(edge.times(of(valueOf(10000))).quantity()).isEqualByComparingTo("10000.4");
    }

    @Test void cumulative() {
        var a = THIRD.ratio();
        var b = a.plus(a);
        var c = b.plus(a);
        assertThat(b.incrementSince(a)).isEqualByComparingTo("0.3334");
        assertThat(a.quantity().add(b.incrementSince(a)).add(c.incrementSince(b))).isEqualByComparingTo("1");
        var tiny = of(new BigDecimal("0.00004"));
        assertThat(tiny.incrementSince(of(ZERO))).isZero();
        assertThat(tiny.plus(tiny).incrementSince(tiny)).isEqualByComparingTo("0.0001");
        assertThat(supported(valueOf(2), ONE, THREE)).isEqualTo(BigInteger.ZERO);
        assertThat(supported(THREE, TEN, valueOf(4))).isEqualTo(BigInteger.valueOf(7));
    }

    @Test void basis() {
        var old = usage(null, ONE, new BigDecimal("0.3333"), null, null);
        assertThat(old.approximate()).isTrue();
        assertThat(old.ratio()).isNotEqualTo(THIRD.ratio());
        assertThat(usage(valueOf(2), valueOf(6), null, ONE, THREE)).isEqualTo(THIRD);
        assertThat(of(new BigDecimal("1E+2"))).isEqualTo(of(valueOf(100)));
    }

    @Test void reject() {
        for (Runnable invalid : new Runnable[]{
            () -> new Fraction(null, BigInteger.ONE),
            () -> new Fraction(BigInteger.ONE, null),
            () -> usage(ONE, ZERO, null, null, null),
            () -> usage(null, null, null, ONE, ZERO),
            () -> usage(null, null, null, ONE, ONE.negate()),
            () -> usage(null, null, null, ONE, new BigDecimal("0.5")),
            () -> usage(null, null, null, TEN.pow(38), TEN.pow(38)),
            () -> usage(null, null, null, ONE, null),
            () -> usage(ONE, THREE, null, ONE, TEN),
            () -> usage(TEN.pow(38), ONE, null, null, null),
            () -> usage(ONE, TEN.pow(38), null, null, null),
            () -> of(ONE.negate()),
            () -> THIRD.required(of(ONE), ONE.negate(), ZERO),
            () -> THIRD.required(of(ONE), ZERO, ONE.negate()),
            () -> of(new BigDecimal("0.00001")).quantity(),
            () -> of(TEN.pow(14)).quantity(),
            () -> supported(ONE, ONE, ZERO)
        }) assertThatThrownBy(invalid::run).isInstanceOf(InvalidQuantity.class);
    }
}
