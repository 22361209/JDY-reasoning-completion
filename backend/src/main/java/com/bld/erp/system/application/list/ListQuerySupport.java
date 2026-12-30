package com.bld.erp.system.application.list;

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Stream;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

@Component
public class ListQuerySupport {
    private final ObjectMapper objectMapper;

    public ListQuerySupport(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public static void validateReportParameters(String key, Map<String, String[]> params) {
        if (ListExportColumnProvider.reportColumns(key).isEmpty()) return;
        var allowed = java.util.Set.of("keyword", "page", "pageSize", "status", "view", "sortField",
            "sortOrder", "columnFilters", "scope");
        params.forEach((name, values) -> {
            if ("terms".equals(name)) return;
            if (PurchaseOrderTrackingQuery.KEY.equals(key) && name.equals("displayMode") && values.length==1
                && java.util.Set.of("OWN","PARTNER","BOTH").contains(values[0])) return;
            if (!allowed.contains(name) || values.length != 1
                || ("view".equals(name) && !java.util.Set.of("header", "detail").contains(values[0]))
                || ("scope".equals(name) && !"current".equals(values[0]))
                || ("sortOrder".equals(name) && !params.containsKey("sortField"))
                || (java.util.Set.of("columnFilters", "sortField", "sortOrder").contains(name) && values[0].isBlank())
                || ("page".equals(name) && !values[0].matches("[1-9][0-9]{0,8}"))) {
                throw new org.springframework.web.server.ResponseStatusException(
                    org.springframework.http.HttpStatus.BAD_REQUEST, "非法报表参数");
            }
        });
    }

    public List<String> searchTokens(ListQueryRequest request) {
        return request.terms().isEmpty() ? keywordTokens(request.keyword()) : request.terms();
    }

    public List<String> keywordTokens(String keyword) {
        com.bld.erp.shared.application.SearchTerms.rejectNul(keyword);
        if (keyword == null || keyword.isBlank()) {
            return List.of();
        }
        return Stream.of(keyword.trim().split("[\\s\\u3000]+"))
            .map(String::trim)
            .filter(token -> !token.isBlank())
            .toList();
    }

    public Map<String, Map<String, String>> columnFilters(ListQueryRequest request) {
        var filters = new LinkedHashMap<>("kit-analysis-list".equals(request.listKey())
            ? kitFilters(request.columnFiltersJson()) : parseColumnFilters(request.columnFiltersJson()));
        if (request.legacyStatus() != null && !request.legacyStatus().isBlank() && !filters.containsKey("status")) {
            filters.put("status", Map.of("operator", "等于", "value", request.legacyStatus()));
        }
        PendingTodoQuery.validate(request.listKey(), filters);
        return filters;
    }

    public boolean matchesKeywordTokens(Map<String, ?> row, List<String> searchFields, List<String> tokens) {
        if (tokens.isEmpty()) {
            return true;
        }
        var fields = searchFields.isEmpty() ? row.keySet().stream().toList() : searchFields;
        return tokens.stream().allMatch(token -> fields.stream().anyMatch(field -> {
            var value = row.get(field);
            return value != null && String.valueOf(value).toLowerCase(Locale.ROOT).contains(token.toLowerCase(Locale.ROOT));
        }));
    }

    public boolean matchesDateRange(Map<String, ?> row, String dateField, String dateFrom, String dateTo) {
        if (dateField == null || dateField.isBlank() || ((dateFrom == null || dateFrom.isBlank()) && (dateTo == null || dateTo.isBlank()))) {
            return true;
        }
        var rawValue = row.get(dateField);
        var value = String.valueOf(rawValue == null ? "" : rawValue);
        var date = value.length() >= 10 ? value.substring(0, 10) : value;
        return (dateFrom == null || dateFrom.isBlank() || date.compareTo(dateFrom) >= 0)
            && (dateTo == null || dateTo.isBlank() || date.compareTo(dateTo) <= 0);
    }

    public boolean matchesColumnFilters(Map<String, ?> row, Map<String, Map<String, String>> filters) {
        return filters.entrySet().stream().allMatch(entry -> {
            var filter = entry.getValue();
            var operator = filter.getOrDefault("operator", "包含");
            var value = filter.getOrDefault("value", "");
            var rawValue = row.get(entry.getKey());
            var cellValue = String.valueOf(rawValue == null ? "" : rawValue);
            return switch (operator) {
                case "不包含" -> !cellValue.contains(value);
                case "等于" -> cellValue.equals(value);
                case "不等于" -> !cellValue.equals(value);
                case "以……开始" -> cellValue.startsWith(value);
                case "以……结束" -> cellValue.endsWith(value);
                case "为空" -> cellValue.isBlank();
                case "不为空" -> !cellValue.isBlank();
                default -> cellValue.contains(value);
            };
        });
    }

    public Comparator<Map<String, ?>> comparator(String sortField, String sortOrder) {
        var comparator = Comparator.comparing((Map<String, ?> row) -> {
            var rawValue = row.get(sortField);
            return String.valueOf(rawValue == null ? "" : rawValue);
        });
        return "desc".equalsIgnoreCase(sortOrder) ? comparator.reversed() : comparator;
    }

    public String normalizedSortOrder(String sortOrder) {
        return "desc".equalsIgnoreCase(sortOrder) ? "desc" : "asc";
    }

    public boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    public String likeToken(String token) {
        return com.bld.erp.shared.application.SearchTerms.containsPattern(token.toLowerCase(Locale.ROOT));
    }

    private Map<String,Map<String,String>> kitFilters(String raw) {
        if (!hasText(raw)) return Map.of();
        var filters = new LinkedHashMap<String,Map<String,String>>();
        try {
            var root = objectMapper.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(raw);
            if (!root.isObject()) throw new IllegalArgumentException();
            root.properties().forEach(entry -> {
                var node = entry.getValue();
                if (!node.isObject() || node.isEmpty()) throw new IllegalArgumentException();
                var filter = new LinkedHashMap<String,String>();
                node.properties().forEach(pair -> {
                    if (!List.of("operator","value").contains(pair.getKey()) || !pair.getValue().isTextual())
                        throw new IllegalArgumentException();
                    filter.put(pair.getKey(),pair.getValue().textValue());
                });
                var operator = filter.getOrDefault("operator","包含");
                if (!List.of("包含","等于","不等于","不包含","以……开始","以……结束","为空","不为空").contains(operator)
                    || !filter.containsKey("value") && !List.of("为空","不为空").contains(operator))
                    throw new IllegalArgumentException();
                filters.put(entry.getKey(),filter);
            });
            return filters;
        } catch (java.io.IOException | IllegalArgumentException e) {
            throw new org.springframework.web.server.ResponseStatusException(
                org.springframework.http.HttpStatus.BAD_REQUEST,"齐套分析筛选条件无效");
        }
    }

    private Map<String, Map<String, String>> parseColumnFilters(String columnFilters) {
        if (columnFilters == null || columnFilters.isBlank()) {
            return Map.of();
        }
        try {
            return objectMapper.readValue(columnFilters, new TypeReference<>() {});
        } catch (Exception ignored) {
            return Map.of();
        }
    }
}
