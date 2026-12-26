package com.bld.erp.sales.catalogcore;

import java.util.*;
import java.util.regex.Pattern;

/** One immutable, caller-scoped catalog snapshot. All joins and deduplication use product id. */
public final class CatalogMatchEngine {
    public record Material(String id, String bld, String brand, String oeNo1, String oeNo2, boolean enabled) {
        public Material {
            if (id == null || id.isBlank() || normalize(bld).isEmpty()) throw new IllegalArgumentException("无效物料");
        }
    }
    public enum Status { MATCHED, CONFLICT, DISABLED_BLOCKED, UNMATCHED }
    public enum Rule { BLD, PSA, EXACT, ZERO_O, PREFIX, SUFFIX, NONE }
    public record Match(String input, Status status, Rule rule, int score, List<Material> candidates) {
        public Optional<Material> selected() {
            return status == Status.MATCHED ? Optional.of(candidates.getFirst()) : Optional.empty();
        }
    }

    private static final Pattern PSA = Pattern.compile("352[01][A-Z0-9]{2}");
    private static final Pattern DOT = Pattern.compile("352[01]\\s*[.．]\\s*[^\\s.．]{2}");
    private static final Pattern PSA_BRAND = Pattern.compile("PEUGEOT|CITRO[EË]N|PSA|标致|雪铁龙");
    private static final Pattern SIDE = Pattern.compile("(.+?[0-9-])([LR])([A-E]?(?:-?\\d+)*)");
    private static final Pattern TAIL = Pattern.compile("(\\d{5,})[A-Z]+");
    private static final Pattern BRAND = Pattern.compile("(RK|CK|K|CMS|MS|GS)(\\d+)");
    private static final List<String> MOOG = List.of("RK","CK","K");
    private static final List<String> MEVOTECH = List.of("CMS","MS","GS");
    private final Map<String,Set<Material>> bld = new HashMap<>(), disabled = new HashMap<>(),
            zero = new HashMap<>(), dotted = new HashMap<>(), psa = new HashMap<>();
    private final NavigableMap<String,Set<Material>> oe = new TreeMap<>();
    private final Map<String,List<Material>> variants = new TreeMap<>();

    public CatalogMatchEngine(Collection<Material> products) {
        Set<String> ids = new HashSet<>();
        for (Material m : products) {
            if (!ids.add(m.id())) throw new IllegalArgumentException("重复物料 ID");
            index(m.enabled() ? bld : disabled, normalize(m.bld()), m);
            if (!m.enabled()) continue;
            String code = upper(m.bld());
            if (code.matches(".+[A-E]")) {
                variants.computeIfAbsent(code.substring(0,code.length()-1), k -> new ArrayList<>()).add(m);
            }
            for (String raw : split(m.oeNo1())) addNumber(raw, m);
            for (String raw : split(m.oeNo2())) {
                String number = stripBrand(raw);
                addNumber(number, m);
                var alias = BRAND.matcher(normalize(number));
                if (alias.matches()) {
                    for (String prefix : MOOG.contains(alias.group(1)) ? MOOG : MEVOTECH)
                        addNumber(prefix + alias.group(2), m);
                }
            }
        }
        variants.values().removeIf(group -> group.stream().map(m -> upper(m.bld())).distinct().count() < 2);
        variants.replaceAll((k,v) -> v.stream().sorted(Comparator.comparing(Material::bld)).toList());
    }

    public Map<String,List<Material>> variantGroups() { return Collections.unmodifiableMap(variants); }

    public static Optional<String> opposite(String code) {
        var side = SIDE.matcher(upper(code));
        return side.matches() ? Optional.of(side.group(1) + ("L".equals(side.group(2)) ? "R" : "L")
                + side.group(3)) : Optional.empty();
    }

    private static String upper(String raw) {
        return Objects.toString(raw, "").strip().toUpperCase(Locale.ROOT);
    }

    public static String normalize(String raw) {
        String text = upper(raw);
        if (text.length() > 256) return "";
        if (!DOT.matcher(text).matches() && text.matches("\\d+\\.0+"))
            text = text.substring(0, text.indexOf('.'));
        StringBuilder key = new StringBuilder();
        for (char c : text.toCharArray()) {
            int pos = "АВЕКМНОРСТУХІ".indexOf(c);
            if (pos >= 0) c = "ABEKMHOPCTYXI".charAt(pos);
            if (c >= 'A' && c <= 'Z' || c >= '0' && c <= '9') key.append(c);
        }
        return key.toString();
    }

    public static List<String> split(String raw) {
        return Arrays.stream(Objects.toString(raw,"").split("[\\r\\n,，;；/／]+"))
                .map(String::strip).filter(s -> !s.isEmpty()).toList();
    }

    private static String stripBrand(String raw) {
        return raw.substring(Math.max(raw.lastIndexOf(':'), raw.lastIndexOf('：')) + 1).strip();
    }

    private static void index(Map<String,Set<Material>> map, String key, Material m) {
        map.computeIfAbsent(key, ignored -> new LinkedHashSet<>()).add(m);
    }

    private void addNumber(String raw, Material m) {
        String key = normalize(raw);
        if (key.isEmpty()) return;
        index(oe, key, m);
        index(zero, key.replace('O','0'), m);
        if (PSA.matcher(key).matches()) {
            if (DOT.matcher(raw).matches()) index(dotted,key,m);
            if (PSA_BRAND.matcher(upper(m.brand())).find()) index(psa,key,m);
        }
    }

    public List<Match> matchCell(String cell) {
        return split(cell).stream().map(this::match).toList();
    }

    public Match match(String input) {
        String raw = stripBrand(Objects.toString(input,""));
        String key = normalize(raw);
        Match miss = new Match(input, Status.UNMATCHED, Rule.NONE, 0, List.of());
        if (key.isEmpty()) return miss;
        if (disabled.containsKey(key))
            return new Match(input, Status.DISABLED_BLOCKED, Rule.BLD, 0, List.copyOf(disabled.get(key)));
        if (bld.containsKey(key)) return result(input, Rule.BLD, 92, bld.get(key));
        if (PSA.matcher(key).matches()) {
            // A literal dot is significant. Never fold it into a plain non-PSA reference.
            if (DOT.matcher(raw).matches()) {
                Set<Material> literal = new LinkedHashSet<>(dotted.getOrDefault(key, Set.of()));
                literal.addAll(psa.getOrDefault(key, Set.of()));
                if (literal.isEmpty()) return miss;
                return result(input, Rule.PSA, psa.containsKey(key) ? 97 : 95, literal);
            }
            if (psa.containsKey(key)) return result(input, Rule.PSA, 97, oe.get(key));
        }
        if (oe.containsKey(key)) return result(input, Rule.EXACT, 95, oe.get(key));
        Set<Material> similar = zero.get(key.replace('O','0'));
        if (similar != null) return result(input, Rule.ZERO_O, 88, similar);
        if (key.length() < 5) return miss;
        Set<Material> prefix = lookup(key, false);
        if (!prefix.isEmpty()) return result(input, Rule.PREFIX, 96, prefix);
        var tail = TAIL.matcher(key);
        if (tail.matches()) {
            Set<Material> alternatives = lookup(tail.group(1), true);
            if (!alternatives.isEmpty()) return result(input, Rule.SUFFIX, 89, alternatives);
        }
        return miss;
    }

    private Set<Material> lookup(String key, boolean lettersOnly) {
        Set<Material> products = new LinkedHashSet<>();
        oe.subMap(key, true, key + '\uffff', false).forEach((code, rows) -> {
            if (!lettersOnly || code.substring(key.length()).matches("[A-Z]*")) products.addAll(rows);
        });
        return products;
    }

    private Match result(String input, Rule rule, int score, Set<Material> hits) {
        // An enabled sibling may not carry the same OE. Expand all winning families
        // after short-circuiting, without mutating the indexes or mixing L/R.
        Set<Material> candidates = new LinkedHashSet<>();
        for (Material m : hits) {
            String code = upper(m.bld());
            var family = code.matches(".+[A-E]") ? variants.get(code.substring(0,code.length()-1)) : null;
            if (family == null) candidates.add(m);
            else candidates.addAll(family);
        }
        return candidates.size() == 1
                ? new Match(input, Status.MATCHED, rule, score, List.copyOf(candidates))
                : new Match(input, Status.CONFLICT, rule, 80, List.copyOf(candidates));
    }
}
