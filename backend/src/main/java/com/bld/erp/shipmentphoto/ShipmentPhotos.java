package com.bld.erp.shipmentphoto;

import java.io.IOException;
import java.time.Clock;
import java.time.Instant;
import java.util.*;

import static com.bld.erp.shipmentphoto.PhotoStoragePort.*;

/** One shipment aggregate. Actor, channel and customer classification come from trusted services. */
public final class ShipmentPhotos {
    public enum Layer { ITEM, LOAD }
    public enum Stage { ORDER, PICKING, PACKING, BEFORE_SHIPMENT }
    public enum Channel { MOBILE, DESK }
    public enum Status { MISSING, PENDING_REVIEW, REJECTED, APPROVED }
    public enum Decision { BLOCKED, ALLOWED }
    public enum Shot {
        PRODUCT_FRONT("产品正面"), PRODUCT_BACK("产品背面"), LASER_OVERVIEW("激光打标后整体"),
        LASER_CLOSEUP("激光蚀刻内容特写"), INNER_BAG("装内袋"), CARTON_PACKED("装纸箱"),
        CARTON_LABEL("外箱标贴特写"), PALLET_FULL("整托盘"),
        CONTAINER_EMPTY_SEAL("空柜内部干燥与密封无漏光检查"), CONTAINER_LOADED("装柜过程与满柜"),
        CONTAINER_DOOR_CLOSED("关门"), CONTAINER_SEAL_LOCK("集装箱封条与柜锁特写");

        final String label;
        Shot(String label) { this.label = label; }
    }

    public record Line(String lineBatch, String partNo, String product) {
        public Line { required(lineBatch); required(partNo); required(product); }
    }
    public record Order(Scope scope, String orderNo, String customer, boolean isNewCustomer,
                        List<Line> lines, List<String> containers, String customerInstructions,
                        String orderInstructions, List<String> extraItem, List<String> extraLoad) {
        public Order {
            required(scope.tenantId()); required(scope.shipmentId()); required(orderNo); required(customer);
            lines = List.copyOf(lines);
            if (lines.isEmpty()) throw new IllegalArgumentException("缺少出货明细");
            containers = containers.isEmpty() ? List.of("整票") : List.copyOf(containers);
            extraItem = List.copyOf(extraItem);
            extraLoad = List.copyOf(extraLoad);
        }
    }
    public record Command(String requestId, long expectedVersion, String actor, Channel channel) {
        public Command { required(requestId); required(actor); Objects.requireNonNull(channel); }
    }
    public record Key(Layer layer, String target, String code) {}
    public record Revision(int number, ObjectKey object, String filename, String extension,
                           String photographer, Instant takenAt, Status status,
                           String reviewer, Instant reviewedAt, String reason) {}
    public record Slot(Key key, String label, int sequence, Line line, List<Revision> history) {
        public Slot { history = List.copyOf(history); }
        public Revision current() { return history.isEmpty() ? null : history.getLast(); }
        public Status status() { return history.isEmpty() ? Status.MISSING : current().status(); }
    }
    public record Change(boolean enabled, String actor, Stage stage, Instant at, String reason) {}
    public record Gate(Decision decision, List<Slot> missing, List<Slot> pending, List<Slot> rejected) {}
    public record Receipt(long version) {}
    private record Request(Command command, Object payload, Receipt receipt) {}
    private record Switch(boolean enabled, Stage stage, String reason) {}
    private record Review(Key key, boolean approve, String reason) {}
    private record Upload(Key key, String filename, ObjectKey object) {}

    private final Order order;
    private final PhotoStoragePort storage;
    private final Clock clock;
    private final Map<Key, Slot> slots = new LinkedHashMap<>();
    private final Map<String, Request> requests = new HashMap<>();
    private final List<Change> changes = new ArrayList<>();
    private boolean enabled = true;
    private long version;

    public ShipmentPhotos(Order order, PhotoStoragePort storage, Clock clock) {
        this.order = Objects.requireNonNull(order);
        this.storage = Objects.requireNonNull(storage);
        this.clock = Objects.requireNonNull(clock);
        for (Line line : order.lines())
            add(Layer.ITEM, line.lineBatch(), line, EnumSet.range(Shot.PRODUCT_FRONT, Shot.CARTON_LABEL), order.extraItem());
        for (String container : order.containers())
            add(Layer.LOAD, required(container), null, EnumSet.range(Shot.PALLET_FULL, Shot.CONTAINER_SEAL_LOCK), order.extraLoad());
    }

    private void add(Layer layer, String target, Line line, Set<Shot> shots, List<String> extras) {
        int index = 0;
        for (Shot shot : shots) insert(new Key(layer, target, shot.name()), shot.label, ++index, line);
        for (String extra : extras)
            insert(new Key(layer, target, "CUSTOM_" + (++index)), required(extra), index, line);
    }

    private void insert(Key key, String label, int sequence, Line line) {
        if (slots.size() >= 2000 || slots.putIfAbsent(key, new Slot(key, label, sequence, line, List.of())) != null)
            throw new IllegalArgumentException("行批次或柜号重复，或必拍项超限");
    }

    public Order order() { return order; }
    public synchronized long version() { return version; }
    public synchronized boolean enabled() { return enabled; }
    public synchronized List<Change> changes() { return List.copyOf(changes); }
    public synchronized List<Slot> slots() { return List.copyOf(slots.values()); }

    public synchronized Gate gate() {
        if (!enabled) return new Gate(Decision.ALLOWED, List.of(), List.of(), List.of());
        var missing = matching(Status.MISSING);
        var pending = matching(Status.PENDING_REVIEW);
        var rejected = matching(Status.REJECTED);
        return new Gate(missing.isEmpty() && pending.isEmpty() && rejected.isEmpty()
                ? Decision.ALLOWED : Decision.BLOCKED, missing, pending, rejected);
    }

    private List<Slot> matching(Status status) {
        return slots.values().stream().filter(s -> s.status() == status).toList();
    }

    public synchronized Receipt setRequired(Command cmd, boolean on, Stage stage, String reason) {
        if (!on && order.isNewCustomer()) throw new IllegalArgumentException("新客户必须拍货照，任何环节均不可关闭");
        var action = new Switch(on, Objects.requireNonNull(stage), on ? reason : required(reason));
        Receipt replay = replay(cmd, action);
        if (replay != null) return replay;
        if (enabled == on) throw new IllegalStateException("拍照要求未变化");
        changes.add(new Change(on, cmd.actor(), stage, clock.instant(), on ? "" : action.reason()));
        enabled = on;
        return commit(cmd, action);
    }

    public synchronized Receipt upload(Command cmd, Key key, String filename, byte[] bytes) throws IOException {
        var image = PhotoFile.validate(filename, bytes);
        var object = new ObjectKey(order.scope(), image.digest());
        var action = new Upload(key, filename, object);
        Receipt replay = replay(cmd, action);
        if (replay != null) return replay;
        Slot slot = active(key);
        if (slot.status() != Status.MISSING && slot.status() != Status.REJECTED)
            throw new IllegalStateException("仅可上传未拍或驳回项");
        var history = new ArrayList<>(slot.history());
        history.add(new Revision(history.size() + 1, object, image.name(), image.extension(),
                cmd.actor(), clock.instant(), Status.PENDING_REVIEW, null, null, ""));
        storage.putIfAbsent(object, image.bytes());
        return replace(cmd, action, slot, history);
    }

    public synchronized Receipt review(Command cmd, Key key, boolean approve, String reason) {
        if (cmd.channel() != Channel.DESK) throw new IllegalArgumentException("请在电脑端审核");
        var action = new Review(key, approve, approve ? reason : required(reason));
        Receipt replay = replay(cmd, action);
        if (replay != null) return replay;
        Slot slot = active(key);
        if (slot.status() != Status.PENDING_REVIEW) throw new IllegalStateException("仅可审核待审项");
        var history = new ArrayList<>(slot.history());
        Revision old = history.removeLast();
        history.add(new Revision(old.number(), old.object(), old.filename(), old.extension(), old.photographer(),
                old.takenAt(), approve ? Status.APPROVED : Status.REJECTED, cmd.actor(), clock.instant(), approve ? "" : action.reason()));
        return replace(cmd, action, slot, history);
    }

    private Slot active(Key key) {
        if (!enabled || !slots.containsKey(key)) throw new IllegalStateException("拍照已关闭或槽位不存在");
        return slots.get(key);
    }

    private Receipt replace(Command cmd, Object action, Slot slot, List<Revision> history) {
        slots.put(slot.key(), new Slot(slot.key(), slot.label(), slot.sequence(), slot.line(), history));
        return commit(cmd, action);
    }

    private Receipt replay(Command cmd, Object payload) {
        Request previous = requests.get(cmd.requestId());
        if (previous != null) {
            if (previous.command().equals(cmd) && previous.payload().equals(payload)) return previous.receipt();
            throw new IllegalArgumentException("请求编号已用于不同操作");
        }
        if (cmd.expectedVersion() != version) throw new IllegalStateException("出货单已更新，请刷新后重试");
        return null;
    }

    private Receipt commit(Command cmd, Object payload) {
        Receipt receipt = new Receipt(++version);
        requests.put(cmd.requestId(), new Request(cmd, payload, receipt));
        return receipt;
    }

    // Only the aggregate can mint a fully approved, immutable export snapshot.
    public static final class Approved {
        public final Order order;
        public final long version;
        public final List<Slot> slots;
        private Approved(ShipmentPhotos source) {
            order = source.order;
            version = source.version;
            slots = source.slots();
        }
    }

    // Rebuild a sealed export view from the repeatable-read task snapshot.
    Approved approvedSnapshot(long storedVersion, Map<Key, Revision> photos, Set<Key> waived) {
        if (order.isNewCustomer() && !waived.isEmpty()) throw new IllegalStateException("新客户必须拍货照");
        for (Key key : waived) slots.remove(key);
        slots.replaceAll((key, slot) -> new Slot(key,slot.label(),slot.sequence(),slot.line(),
                photos.containsKey(key) ? List.of(photos.get(key)) : List.of()));
        version = storedVersion;
        return approved();
    }

    public synchronized Approved approved() {
        if (slots.isEmpty() || matching(Status.APPROVED).size() != slots.size()) throw new IllegalStateException("货照未全部通过，不可导出");
        return new Approved(this);
    }

    private static String required(String text) {
        if (text == null || text.isBlank() || text.length() > 240 || text.codePoints().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("必填内容或原因缺失、过长或包含控制字符");
        return text;
    }
}
