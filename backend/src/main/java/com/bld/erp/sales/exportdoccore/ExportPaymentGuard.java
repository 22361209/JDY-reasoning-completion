package com.bld.erp.sales.exportdoccore;

import java.util.List;

/** Inputs are authorized snapshots. Persistence of the decision belongs to the issuing transaction. */
public final class ExportPaymentGuard {
    private ExportPaymentGuard() {}

    static void require(boolean valid, String message) {
        if (!valid) throw new IllegalArgumentException(message);
    }

    static void checkText(String... values) {
        for (String value : values)
            require(value != null && value.length() <= 512 && !value.isBlank(), "缺少必要信息或文本超过 512 字符");
    }

    public record AccountRef(String ownerId, String accountId) {
        public AccountRef { checkText(ownerId, accountId); }
    }

    public record Order(String id, String customerId, String currency, AccountRef original, AccountRef deposit) {
        public Order {
            checkText(id, customerId, currency);
            require(original != null, "缺少原订单收款信息");
        }
    }

    public record Bank(AccountRef account, String currency, String bankName, String number, String swift) {
        public Bank {
            require(account != null, "缺少银行账户");
            checkText(currency, bankName, number, swift);
        }
    }

    public record Seller(String id, String title, Bank bank) {
        public Seller {
            checkText(id, title);
            require(bank != null && id.equals(bank.account.ownerId), "银行账户与卖方主体不符");
        }
    }

    public record Confirmation(boolean confirmed, String reason) {}
    public record Decision(List<Order> changedOrders, Seller selected, String reason) {}

    /** Issued CI and order bindings cannot use the simulation override. */
    public static void verifyLocked(Seller original, Seller selected) {
        require(original != null && original.equals(selected), "来源订单收款主体或银行账户不一致，禁止混开");
    }

    public static Decision verify(List<Order> orders, Seller seller, Confirmation confirmation) {
        require(orders != null && !orders.isEmpty() && orders.size() <= 500 && seller != null, "请核对订单数量及卖方");
        orders = List.copyOf(orders);
        Order first = orders.getFirst();
        var identities = new java.util.HashMap<String, Order>();
        for (Order order : orders) {
            require(identities.computeIfAbsent(order.id, k -> order).equals(order), "原订单快照冲突");
            AccountRef effective = order.deposit == null ? order.original : order.deposit;
            AccountRef initial = first.deposit == null ? first.original : first.deposit;
            require(order.original.ownerId.equals(first.original.ownerId) && effective.ownerId.equals(initial.ownerId),
                    "禁止跨收款主体拼柜");
            require(order.currency.equals(seller.bank.currency), "订单与收款账户币种必须一致");
            require(order.customerId.equals(first.customerId), "禁止跨客户开单");
        }
        var account = seller.bank.account;
        var changed = orders.stream().distinct().filter(o -> !account.equals(o.original)
                || o.deposit != null && !account.equals(o.deposit)).toList();
        if (changed.isEmpty()) return new Decision(changed, seller, "");
        require(confirmation != null && confirmation.confirmed, "收款信息偏离原单或定金，请二次确认");
        checkText(confirmation.reason);
        return new Decision(changed, seller, confirmation.reason.strip());
    }
}
