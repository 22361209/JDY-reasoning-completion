package com.bld.erp.sales.exportdoc;

import com.bld.erp.sales.exportdoccore.*;
import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import static com.bld.erp.sales.exportdoccore.ExportPaymentGuard.*;
import static com.bld.erp.sales.exportdoccore.PalletPlanningEngine.*;

final class ExportCalculation {
    private ExportCalculation() {}

    static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST,message);
    }

    static String text(JsonNode obj, String field) {
        JsonNode node = obj.path(field);
        if (!node.isTextual() || node.textValue().isBlank() || node.textValue().length()>512
                || !node.textValue().equals(node.textValue().strip())) throw bad("请补齐单证资料并去除首尾空格");
        return node.textValue();
    }

    static UUID id(JsonNode data, String key) {
        String value = text(data,key);
        if (value.length()!=36) throw bad("单据标识无效");
        return UUID.fromString(value);
    }

    static long version(JsonNode data,String key) {
        String value = text(data,key);
        if (!value.matches("0|[1-9][0-9]{0,17}")) throw bad("版本无效");
        return Long.parseLong(value);
    }

    private static BigDecimal number(JsonNode data,String key) {
        String value=text(data,key);
        if (!value.matches("[0-9]{1,9}(\\.[0-9]{1,8})?")) throw bad("请使用正数，最多八位小数");
        return new BigDecimal(value);
    }

    private static Size size(JsonNode row) {
        return new Size(number(row,"length"),number(row,"width"),number(row,"height"));
    }

    private static void excelNumber(BigDecimal number) {
        if (number.stripTrailingZeros().precision()>15) throw bad("数值超出 Excel 的 15 位有效数字，请核对");
    }

    static Seller seller(JsonNode data) {
        String owner=text(data,"owner");
        if (!Set.of("AGENT","SELF_USD").contains(owner) || data.size()!=5) throw bad("请核对收款主体与账户");
        return new Seller(owner,text(data,"title"),new Bank(new AccountRef(owner,text(data,"number")),
            "USD",text(data,"name"),text(data,"number"),text(data,"swift")));
    }

    static CiPlWorkbookExporter.Document calculate(JsonNode snapshot) {
        JsonNode data=snapshot.path("data"), branch=snapshot.path("branch");
        Seller selected=seller(data.path("bank"));
        List<Line> lines=new ArrayList<>();
        for (JsonNode row:snapshot.path("lines")) {
            Seller original=seller(row.path("bank"));
            try { verifyLocked(original,selected); }
            catch (IllegalArgumentException e) { throw bad(e.getMessage()); }
            Order order=new Order(text(row,"orderId"),text(row,"customer"),"USD",original.bank().account(),null);
            if (!order.customerId().equals(text(branch,"customer"))) throw bad("客户与抬头不一致");
            Spec spec=new Spec(row.path("pack").asInt(),size(row.path("box")),number(row,"unitNet"),number(row,"unitGross"));
            lines.add(new Line(text(row,"id"),order,row.path("code").asText(""),row.path("name").asText(""),row.path("customerCode").asText(""),
                row.path("customerName").asText(""),"",row.path("qty").asInt(),number(row,"price"),spec));
        }
        verify(lines.stream().map(Line::order).toList(),selected,null);
        if (!data.path("mix").isBoolean()) throw bad("请指定混箱方式");
        boolean mix=data.path("mix").booleanValue();
        BigDecimal limit=BigDecimal.valueOf(1500);
        Plan plan;
        switch(text(data,"mode")) {
            case "dynamic" -> plan=dynamic(lines,new Deck(BigDecimal.valueOf(110),number(data,"width"),
                BigDecimal.valueOf(15),BigDecimal.valueOf(12),limit,Math.toIntExact(version(data,"maxBoxes"))),mix);
            case "actual" -> {
                var boxes=cartons(lines,mix);
                var loads=new ArrayList<Load>();
                int start=0;
                JsonNode measurements=data.path("measurements");
                if (!measurements.isArray() || measurements.size()>200) throw bad("实测托数无效");
                for (JsonNode m:measurements) {
                    int count=Math.toIntExact(version(m,"count"));
                    if (count<1 || count>boxes.size()-start) throw bad("实装箱数与来源不符");
                    loads.add(new Load(boxes.subList(start,start+count),new Measurement(size(m),number(m,"gross"))));
                    start+=count;
                }
                if (start!=boxes.size()) throw bad("实装箱数与来源不符");
                plan=measured(lines,loads,limit);
            }
            default -> throw bad("装箱模式无效");
        }
        var container=switch(text(data,"container")) {
            case "20GP" -> ContainerFitValidator.Container.GP20;
            case "40GP" -> ContainerFitValidator.Container.GP40;
            case "40HQ" -> ContainerFitValidator.Container.HQ40;
            case "LCL" -> ContainerFitValidator.Container.LCL;
            default -> throw bad("柜型无效");
        };
        var fit=ContainerFitValidator.check(plan,container);
        if (fit.blocked()) throw bad(fit.warnings().stream().filter(w->w.severity()==ContainerFitValidator.Severity.RED)
            .findFirst().orElseThrow().message());
        // A locked snapshot must be representable by Excel without silently losing precision.
        for (Pallet pallet:plan.pallets()) {
            excelNumber(pallet.size().cbm());
            excelNumber(pallet.gross());
        }
        for (Line line:lines) {
            excelNumber(line.price().multiply(BigDecimal.valueOf(line.quantity())));
            excelNumber(line.spec().unitNet().multiply(BigDecimal.valueOf(line.quantity())));
        }
        var buyer=new CiPlWorkbookExporter.Buyer(text(branch,"customer"),text(branch,"id"),text(branch,"name"),text(branch,"address"));
        return new CiPlWorkbookExporter.Document(text(snapshot,"number"),selected,buyer,plan,container);
    }
}
