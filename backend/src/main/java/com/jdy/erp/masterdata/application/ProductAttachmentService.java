package com.jdy.erp.masterdata.application;

import java.util.ArrayList;
import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ProductAttachmentService {
    private final JdbcTemplate jdbcTemplate;

    public ProductAttachmentService(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    @Transactional(readOnly = true)
    public AttachmentResult read(String code, long expectedVersion) {
        if (expectedVersion < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "version 必须为非负整数");
        // One routed query binds the names and content to the same tenant row and version.
        var rows = jdbcTemplate.queryForList("""
            SELECT code, version, drawing_file_name, drawing_file_data, image_file_names, image_file_data
            FROM md_product WHERE code = ?
            """, code);
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "物料不存在");
        var row = rows.getFirst();
        var version = ((Number) row.get("version")).longValue();
        if (version != expectedVersion) throw new ResponseStatusException(HttpStatus.CONFLICT, "资料已被其他操作更新，请刷新后重试");
        var unavailable = new ArrayList<UnavailableAttachment>();
        var drawing = readGroup(ProductAttachmentValidator.text(row.get("drawing_file_name")),
            ProductAttachmentValidator.text(row.get("drawing_file_data")), true, unavailable);
        var images = readGroup(ProductAttachmentValidator.text(row.get("image_file_names")),
            ProductAttachmentValidator.text(row.get("image_file_data")), false, unavailable);
        try {
            ProductAttachmentValidator.validateTotal(drawing, images);
        } catch (ResponseStatusException exception) {
            unavailable.add(new UnavailableAttachment("drawingFileName", displayName(row.get("drawing_file_name"), true), "内容不可用，请重新上传"));
            unavailable.add(new UnavailableAttachment("imageFileNames", displayName(row.get("image_file_names"), false), "内容不可用，请重新上传"));
            drawing = List.of();
            images = List.of();
        }
        return new AttachmentResult(String.valueOf(row.get("code")), version, drawing, images, List.copyOf(unavailable));
    }

    private List<ProductAttachmentValidator.AttachmentFile> readGroup(
        String names, String data, boolean drawing, List<UnavailableAttachment> unavailable
    ) {
        try {
            return ProductAttachmentValidator.validateGroup(names, data, drawing);
        } catch (ResponseStatusException exception) {
            unavailable.add(new UnavailableAttachment(drawing ? "drawingFileName" : "imageFileNames",
                displayName(names, drawing), "内容不可用，请重新上传"));
            return List.of();
        }
    }

    private String displayName(Object value, boolean drawing) {
        var name = ProductAttachmentValidator.text(value);
        if (name == null || name.isBlank() || name.length() > 1283
            || name.codePoints().anyMatch(c -> Character.isISOControl(c) || Character.getType(c) == Character.FORMAT)) {
            return drawing ? "图纸附件" : "图片附件";
        }
        return name;
    }

    public record UnavailableAttachment(String field, String name, String message) {}
    public record AttachmentResult(String code, long version,
        List<ProductAttachmentValidator.AttachmentFile> drawingFiles,
        List<ProductAttachmentValidator.AttachmentFile> imageFiles,
        List<UnavailableAttachment> unavailable) {}
}
