package com.bld.erp.production.application;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.RoundingMode;

/** Exact BOM arithmetic. Frozen policy-1 task requirements are facts, never inputs to re-explosion. */
public final class BomQuantityPolicy {
    private BomQuantityPolicy() {}

    /** Whole sets needed to cover all unfinished output, including a fractional last set. */
    public static BigInteger remainingSets(BigDecimal task, BigDecimal processed) {
        return task.subtract(processed).setScale(0,RoundingMode.CEILING).toBigIntegerExact();
    }

    public static final class InvalidQuantity extends IllegalArgumentException {
        public InvalidQuantity(String message) { super(message); }
    }

    public record Fraction(BigInteger numerator, BigInteger denominator) {
        public Fraction {
            if (numerator == null || denominator == null) throw new InvalidQuantity("分子分母不能为空");
            if (denominator.signum() <= 0) throw new InvalidQuantity("分母必须为正");
            if (numerator.signum() < 0) throw new InvalidQuantity("用量、需求和损耗不能为负");
            var gcd = numerator.gcd(denominator);
            numerator = numerator.divide(gcd);
            denominator = denominator.divide(gcd);
        }

        public Fraction times(Fraction other) {
            var a = numerator.gcd(other.denominator);
            var b = denominator.gcd(other.numerator);
            return new Fraction(numerator.divide(a).multiply(other.numerator.divide(b)),
                denominator.divide(b).multiply(other.denominator.divide(a)));
        }

        public Fraction plus(Fraction other) {
            var gcd = denominator.gcd(other.denominator);
            var left = other.denominator.divide(gcd);
            return new Fraction(numerator.multiply(left).add(other.numerator.multiply(denominator.divide(gcd))),
                denominator.multiply(left));
        }

        /** Round up once per execution batch, including fractional last units. */
        public BigDecimal executable() {
            return new BigDecimal(numerator).divide(new BigDecimal(denominator), 4, RoundingMode.CEILING);
        }

        public BigDecimal quantity() {
            var value = display();
            if (value.precision() > 18 || value.signum() == 0 && numerator.signum() > 0)
                throw new InvalidQuantity("用量超出范围或四位小数圆整后为零");
            return value;
        }

        /** Display only. Execution boundaries use quantity() and validate storage range. */
        public BigDecimal display() {
            return new BigDecimal(numerator).divide(new BigDecimal(denominator), 4, RoundingMode.HALF_UP);
        }

        /** Reserved for S2b partial releases. Subtract cumulative rounded amounts, never rounded slices. */
        public BigDecimal incrementSince(Fraction previous) {
            // A partial release may accrue less than half a quantum. Carry the remainder
            // forward. The executable total is validated separately by quantity().
            var delta = display().subtract(previous.display());
            if (delta.precision() > 18) throw new InvalidQuantity("分批释放量超限");
            if (delta.signum() < 0 || numerator.multiply(previous.denominator)
                    .compareTo(previous.numerator.multiply(denominator)) < 0)
                throw new InvalidQuantity("累计释放量不能减少");
            return delta;
        }
    }

    public static Fraction of(BigDecimal value) {
        if (value == null || value.scale() < -38 || value.scale() > 38)
            throw new InvalidQuantity("用量缺失或精度超限");
        return new Fraction(value.unscaledValue().multiply(BigInteger.TEN.pow(Math.max(0, -value.scale()))),
            BigInteger.TEN.pow(Math.max(0, value.scale())));
    }

    /** A batch needs variable * quantity + fixed. Sum shared leaves before rounding or comparing stock. */
    public record Requirement(Fraction variable,Fraction fixed) {
        static Requirement fromUnit(Fraction qty,Fraction slope) {
            var constant=new Fraction(qty.numerator.multiply(slope.denominator).subtract(slope.numerator.multiply(qty.denominator)),
                qty.denominator.multiply(slope.denominator));
            return new Requirement(slope,constant);
        }
        Requirement plus(Requirement other) {
            return new Requirement(variable.plus(other.variable),fixed.plus(other.fixed));
        }
        public BigDecimal required(BigDecimal qty) {
            return variable.times(of(qty)).plus(fixed).executable();
        }
        public BigInteger capacity(BigDecimal available) {
            var stock=of(available.max(BigDecimal.ZERO));
            var free=stock.numerator().multiply(fixed.denominator()).subtract(fixed.numerator().multiply(stock.denominator()));
            return free.max(BigInteger.ZERO).multiply(variable.denominator())
                .divide(stock.denominator().multiply(fixed.denominator()).multiply(variable.numerator()));
        }
    }

    public record Usage(Fraction ratio, boolean approximate) {
        public Fraction required(Fraction parent, BigDecimal rate, BigDecimal fixed) {
            var multiplier = of(BigDecimal.ONE).plus(of(rate).times(PERCENT));
            var loss = of(fixed);
            if (parent.numerator.signum() == 0) return parent;
            return parent.times(ratio).times(multiplier).plus(loss);
        }
    }

    private static final Fraction PERCENT = new Fraction(BigInteger.ONE, BigInteger.valueOf(100));

    public static Usage usage(BigDecimal material, BigDecimal output, BigDecimal legacy,
                              BigDecimal numerator, BigDecimal denominator) {
        if ((numerator == null) != (denominator == null)) throw new InvalidQuantity("分子分母必须成对");
        Fraction explicit = null;
        if (numerator != null) {
            explicit = new Fraction(integer(numerator), integer(denominator));
        }
        var ratio = explicit;
        if (material != null) {
            var divisor = of(output);
            ratio = of(material).times(new Fraction(divisor.denominator, divisor.numerator));
            if (explicit != null && !ratio.equals(explicit)) throw new InvalidQuantity("分子分母与原始用量不一致");
        }
        boolean approximate = ratio == null;
        if (approximate) ratio = of(legacy);
        if (ratio.numerator.signum() <= 0 || ratio.numerator.toString().length() > 38
                || ratio.denominator.toString().length() > 38)
            throw new InvalidQuantity("单位用量须为正且分子分母不得超过38位");
        return new Usage(ratio, approximate);
    }

    private static BigInteger integer(BigDecimal value) {
        if (value.scale() < -38 || value.scale() > 38 || value.stripTrailingZeros().scale() > 0
                || value.precision() - value.scale() > 38)
            throw new InvalidQuantity("分子分母须为不超过38位的整数");
        return value.toBigIntegerExact();
    }

    /** Reserved for S2a-2 WIP supply. A fractional supported unit is never available. */
    public static BigInteger supported(BigDecimal issued, BigDecimal task, BigDecimal required) {
        var divisor = of(required);
        var value = of(issued).times(of(task)).times(new Fraction(divisor.denominator, divisor.numerator));
        return value.numerator.divide(value.denominator);
    }
}
