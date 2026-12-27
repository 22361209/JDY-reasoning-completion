package com.bld.erp.production.weldingsopcore;

import java.util.List;
import java.util.Set;
import java.util.UUID;

/** Pure decisions. The caller supplies the locked current version and authoritative BOM. */
public final class WeldingSopPolicy {
    private WeldingSopPolicy() {}

    public enum Status { DRAFT, PUBLISHED, OBSOLETE }
    public enum Requirement { NO_SPATTER, GRIND_FLUSH, FULL_WELD, NO_SLAG_IN_BORE, OTHER }
    public enum Category { TUBE_NO_BEAD, NO_MISSING_OR_COLD_WELD, WELD_BEAD_SEQUENCE, SURFACE_CHECK }

    public record Marker(String childCode, double x, double y) {
        public Marker {
            childCode = required(childCode);
            point(x, y);
        }
    }
    public record FixturePhoto(UUID photoId, List<Marker> markers) {
        public FixturePhoto {
            check(photoId != null, "缺少装夹图");
            markers = List.copyOf(markers);
        }
    }
    public record Step(int order, String title, String keyPoints, UUID photoId, String hint) {
        public Step {
            title = required(title);
            keyPoints = required(keyPoints);
        }
    }
    public record Surface(int bubble, double x, double y, String location, Requirement type, String detail) {
        public Surface {
            point(x, y);
            location = required(location);
            check(type != null, "缺少表面要求类型");
            if (type == Requirement.OTHER) detail = required(detail);
        }
    }
    public record Inspection(int order, String name, Category category, String method, Integer surfaceBubble) {
        public Inspection {
            name = required(name);
            method = required(method);
            check(category != null, "缺少检验类别");
        }
    }
    public record Content(String fixtureCode, List<FixturePhoto> fixturePhotos, List<Step> steps,
                          UUID finishedPhotoId, List<Surface> surfaceRequirements, List<Inspection> inspectionItems,
                          String changeReason) {
        public Content {
            fixtureCode = required(fixtureCode);
            fixturePhotos = List.copyOf(fixturePhotos);
            steps = List.copyOf(steps);
            surfaceRequirements = List.copyOf(surfaceRequirements);
            inspectionItems = List.copyOf(inspectionItems);
            check(fixturePhotos.size() + steps.stream().filter(s -> s.photoId() != null).count()
                + (finishedPhotoId == null ? 0 : 1) <= 6, "每版最多六张照片");
            check(surfaceRequirements.isEmpty() || finishedPhotoId != null, "缺少成品图");
            check(inspectionItems.size() <= 100, "检验项超过一百条");
            for (int i = 0; i < steps.size(); i++) sequence(steps.get(i).order(), i);
            for (int i = 0; i < surfaceRequirements.size(); i++) sequence(surfaceRequirements.get(i).bubble(), i);
            for (int i = 0; i < inspectionItems.size(); i++) {
                var item = inspectionItems.get(i);
                sequence(item.order(), i);
                var ref = item.surfaceBubble();
                check(ref == null || (ref > 0 && ref <= surfaceRequirements.size()), "未找到成品图气泡");
            }
        }

        private void checkBom(Set<String> children) {
            for (var photo : fixturePhotos)
                for (var marker : photo.markers())
                    check(children.contains(marker.childCode()), "装夹图标点未匹配当前子件");
        }
    }

    public record ChecklistItem(String id, int order, int bubble, String kind, int samples, String name,
                                Category category, String method, Integer surfaceBubble) {}
    public record Publication(Version current, Version obsolete) {}

    /** Rehydrate a locked current edition. Its BOM may have changed since publication. */
    public static Version current(UUID productId, int edition, Content content) {
        check(productId != null && edition > 0 && content != null, "现行版无效");
        return new Version(productId, edition, Status.PUBLISHED, content);
    }

    public static Version draft(UUID productId, Content content, Set<String> children) {
        check(productId != null, "缺少母件");
        content.checkBom(children);
        return new Version(productId, 1, Status.DRAFT, content);
    }

    public static final class Version {
        private final UUID productId;
        private final int version;
        private final Status status;
        private final Content content;

        private Version(UUID productId, int version, Status status, Content content) {
            this.productId = productId;
            this.version = version;
            this.status = status;
            this.content = content;
        }

        public UUID productId() { return productId; }
        public int version() { return version; }
        public Status status() { return status; }
        public Content content() { return content; }

        public Version edit(Content replacement, Set<String> children) {
            require(Status.DRAFT);
            replacement.checkBom(children);
            return new Version(productId, version, status, replacement);
        }

        public Version cloneDraft() {
            require(Status.PUBLISHED);
            return new Version(productId, Math.incrementExact(version), Status.DRAFT,
                new Content(content.fixtureCode(), content.fixturePhotos(), content.steps(), content.finishedPhotoId(),
                    content.surfaceRequirements(), content.inspectionItems(), ""));
        }

        public Publication publish(Version current, Set<String> children) {
            require(Status.DRAFT);
            check(current == null ? version == 1 :
                current.status == Status.PUBLISHED && productId.equals(current.productId)
                    && version == current.version + 1, "现行版本已变化，请刷新");
            content.checkBom(children);
            check(!content.steps().isEmpty(), "请填写焊接步骤");
            check(!content.inspectionItems().isEmpty(), "请填写焊后检验项");
            if (version > 1) required(content.changeReason());
            return new Publication(new Version(productId, version, Status.PUBLISHED, content),
                current == null ? null : new Version(productId, current.version, Status.OBSOLETE, current.content));
        }

        public List<ChecklistItem> toInspectionChecklist() {
            require(Status.PUBLISHED);
            return content.inspectionItems().stream().map(i ->
                new ChecklistItem("weld-" + version + "-" + i.order(), i.order(), i.order(), "QUALITATIVE",
                    1, i.name(), i.category(), i.method(), i.surfaceBubble())).toList();
        }

        private void require(Status expected) {
            if (status != expected) throw new IllegalStateException("当前状态不允许此操作");
        }
    }

    private static String required(String value) {
        check(value != null && !value.replace('\u00a0', ' ').isBlank(), "必填项不能为空");
        return value.replace('\u00a0', ' ').strip();
    }
    private static void point(double x, double y) {
        check(x >= 0 && x <= 1 && y >= 0 && y <= 1, "标点超出照片范围");
    }
    private static void sequence(int order, int index) {
        check(order == index + 1, "序号必须从一开始连续且不重复");
    }
    private static void check(boolean valid, String message) {
        if (!valid) throw new IllegalArgumentException(message);
    }
}
