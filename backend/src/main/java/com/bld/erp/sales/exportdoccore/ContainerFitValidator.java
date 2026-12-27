package com.bld.erp.sales.exportdoccore;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;

import static com.bld.erp.sales.exportdoccore.PalletPlanningEngine.*;
import static java.math.BigDecimal.valueOf;

public final class ContainerFitValidator {
    private ContainerFitValidator() {}

    public enum Container {
        GP20(589,235,239,228,28,21500), GP40(1203,235,239,228,58,26500),
        HQ40(1203,235,269,258,68,26500), LCL(0,0,0,0,0,0);

        public final int length, width, height, door, volume, weight;
        Container(int length, int width, int height, int door, int volume, int weight) {
            this.length = length;
            this.width = width;
            this.height = height;
            this.door = door;
            this.volume = volume;
            this.weight = weight;
        }
    }

    public enum Severity { ORANGE, RED }
    public record Warning(Severity severity, int pallet, String message) {}
    public record Result(List<Warning> warnings, Optional<BigDecimal> volumePercent, Optional<BigDecimal> weightPercent) {
        public boolean blocked() { return warnings.stream().anyMatch(w -> w.severity == Severity.RED); }
    }

    private static Optional<BigDecimal> percent(BigDecimal actual, int max) {
        return max == 0 ? Optional.empty() : Optional.of(actual.movePointRight(2).divide(valueOf(max), 2, RoundingMode.HALF_UP));
    }

    public static Result check(Plan plan, Container type) {
        List<Warning> warnings = new ArrayList<>();
        for (Pallet pallet : plan.pallets()) {
            Size s = pallet.size();
            int n = pallet.number();
            if (s.length().max(s.width()).compareTo(valueOf(115)) > 0)
                warnings.add(new Warning(Severity.ORANGE, n, "长或宽超过 115 cm，请复核双列并排"));
            if (type == Container.LCL) continue;
            if (s.length().compareTo(valueOf(type.length)) > 0 || s.width().compareTo(valueOf(type.width)) > 0
                    || s.height().compareTo(valueOf(type.height)) > 0)
                warnings.add(new Warning(Severity.RED, n, "超过集装箱内径"));
            if (s.height().compareTo(valueOf(type.door)) > 0)
                warnings.add(new Warning(Severity.RED, n, "超过柜门高度"));
            if (s.height().multiply(valueOf(2)).compareTo(valueOf(type.height)) > 0)
                warnings.add(new Warning(Severity.RED, n, "超过双层叠放高度"));
        }
        if (type != Container.LCL) {
            if (plan.cbm().compareTo(valueOf(type.volume)) > 0) warnings.add(new Warning(Severity.RED, 0, "整柜体积超限"));
            if (plan.gross().compareTo(valueOf(type.weight)) > 0) warnings.add(new Warning(Severity.RED, 0, "整柜毛重超限"));
        }
        return new Result(List.copyOf(warnings), percent(plan.cbm(), type.volume), percent(plan.gross(), type.weight));
    }
}
