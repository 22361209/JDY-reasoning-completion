package com.jdy.erp.masterdata.application;

import static com.jdy.erp.masterdata.ProductAttachmentTestFiles.*;
import static org.assertj.core.api.Assertions.*;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class ProductAttachmentValidatorTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void acceptsPdfPngJpegAndPreservesExactContentAndNames() {
        var pdfData = pdfGroup("图纸; 第一版.PDF");
        var drawing = ProductAttachmentValidator.validateGroup("图纸; 第一版.PDF", pdfData, true);
        assertThat(drawing.getFirst().data()).isEqualTo(file("图纸; 第一版.PDF", "application/pdf", pdf()).get("data"));
        var png = file("图片.png", "image/png", png());
        var jpeg = file("图片.jpeg", "image/jpeg", jpeg());
        var images = ProductAttachmentValidator.validateGroup("图片.png; 图片.jpeg; 图片.png", group(png, jpeg, png), false);
        assertThat(images).extracting(ProductAttachmentValidator.AttachmentFile::name).containsExactly("图片.png", "图片.jpeg", "图片.png");
        assertThat(images.get(1).data()).isEqualTo(jpeg.get("data"));
    }

    @Test
    void rejectsUnsafeNamesTypesMetadataAndContentWithoutReturningData() {
        var valid = file("safe.png", "image/png", png());
        var variants = new ArrayList<Map<String, Object>>();
        for (var name : List.of("../safe.png", "C:\\safe.png", "bad\n.png", "bad\u202e.png", " safe.png", "safe.svg", "x".repeat(256) + ".png")) {
            var changed = new LinkedHashMap<>(valid); changed.put("name", name); variants.add(changed);
        }
        for (var value : List.of("image/jpeg", "image/jpg", "text/html")) {
            var changed = new LinkedHashMap<>(valid); changed.put("type", value); variants.add(changed);
        }
        for (var value : List.of("data:text/html;base64,PGh0bWw+", "data:image/png;base64,%%%%", "data:image/png;base64,AAAA", "data:image/png;base64,AAAA=", "data:image/png;base64,")) {
            var changed = new LinkedHashMap<>(valid); changed.put("data", value); variants.add(changed);
        }
        for (var value : List.of(0, -1, 5, 1.5, "68", Long.MAX_VALUE)) {
            var changed = new LinkedHashMap<>(valid); changed.put("size", value); variants.add(changed);
        }
        var missing = new LinkedHashMap<>(valid); missing.remove("size"); variants.add(missing);
        var extra = new LinkedHashMap<>(valid); extra.put("url", "https://invalid"); variants.add(extra);
        variants.add(file("fake.png", "image/png", "not-an-image".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        for (var variant : variants) {
            assertBad(() -> ProductAttachmentValidator.validateGroup(String.valueOf(variant.get("name")), group(variant), false));
        }
    }

    @Test
    void rejectsUnpairedNamesCountsMalformedJsonAndNonCanonicalBase64() {
        var one = pngGroup("a.png");
        for (var malformed : List.of("{}", "[]", "null", "{", one + " []", "[null]")) {
            assertBad(() -> ProductAttachmentValidator.validateGroup("a.png", malformed, false));
        }
        assertBad(() -> ProductAttachmentValidator.validateGroup("b.png", one, false));
        assertBad(() -> ProductAttachmentValidator.validateGroup(null, one, false));
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.png", null, false));
        var image = file("a.png", "image/png", png());
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.png; a.png; a.png; a.png; a.png; a.png", group(image, image, image, image, image, image), false));
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.pdf; a.pdf", group(file("a.pdf", "application/pdf", pdf()), file("a.pdf", "application/pdf", pdf())), true));
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.png", one.replace("\"size\":", "\"size\":1,\"size\":"), false));
        var data = new LinkedHashMap<>(file("a.pdf", "application/pdf", "%PDF-".getBytes(java.nio.charset.StandardCharsets.US_ASCII)));
        data.put("data", "data:application/pdf;base64,JVBERi1="); // Nonzero padding bits decode to the same five bytes.
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.pdf", group(data), true));
    }

    @Test
    void enforcesSingleAndCombinedDecodedLimitsBeforeAcceptingPayloads() {
        var ten = pdfOfSize((int) ProductAttachmentValidator.MAX_FILE_BYTES);
        var one = pngOfSize(1024 * 1024);
        assertThat(ten).hasSize((int) ProductAttachmentValidator.MAX_FILE_BYTES);
        assertThat(one).hasSize(1024 * 1024);
        var drawings = ProductAttachmentValidator.validateGroup("a.pdf", group(file("a.pdf", "application/pdf", ten)), true);
        var images = ProductAttachmentValidator.validateGroup("a.png", group(file("a.png", "image/png", one)), false);
        ProductAttachmentValidator.validateTotal(drawings, images);
        var over = ProductAttachmentValidator.validateGroup("a.png", group(file("a.png", "image/png", pngOfSize(one.length + 1))), false);
        assertBad(() -> ProductAttachmentValidator.validateTotal(drawings, over));
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.pdf", group(file("a.pdf", "application/pdf", Arrays.copyOf(ten, ten.length + 1))), true));
        var oversized = new LinkedHashMap<>(file("a.pdf", "application/pdf", pdf()));
        oversized.put("data", "data:application/pdf;base64," + "A".repeat((int) (4 * ((ProductAttachmentValidator.MAX_FILE_BYTES + 2) / 3)) + 4));
        assertBad(() -> ProductAttachmentValidator.validateGroup("a.pdf", group(oversized), true));
    }

    @Test
    void changesRequireBothFieldsAndCountValidUnchangedGroupsWithoutBlockingBadLegacy() {
        var current = new LinkedHashMap<String, Object>();
        current.put("image_file_names", "legacy.png"); current.put("image_file_data", "bad old content");
        ProductAttachmentValidator.validateChanges(changes("drawingFileName", "a.pdf", "drawingFileData", pdfGroup("a.pdf")), current);
        ProductAttachmentValidator.validateChanges(changes("drawingFileName", null, "drawingFileData", null), current);
        assertBad(() -> ProductAttachmentValidator.validateChanges(changes("drawingFileName", null), current));
        assertBad(() -> ProductAttachmentValidator.validateChanges(changes("drawingFileName", "a.pdf", "drawingFileData", 1), current));
        current.put("image_file_names", "large.png");
        current.put("image_file_data", group(file("large.png", "image/png", pngOfSize(2 * 1024 * 1024))));
        var big = group(file("a.pdf", "application/pdf", pdfOfSize(10 * 1024 * 1024)));
        assertBad(() -> ProductAttachmentValidator.validateChanges(changes("drawingFileName", "a.pdf", "drawingFileData", big), current));
    }

    @Test
    void rejectsTruncatedContainersAndOversizedImageDimensionsBeforeDecode() {
        for (var bytes : List.of("%PDF-".getBytes(java.nio.charset.StandardCharsets.US_ASCII), Arrays.copyOf(pdf(), pdf().length - 8),
            "%PDF-1.4\nstartxref\n99999\n%%EOF".getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
            assertBad(() -> ProductAttachmentValidator.validateGroup("a.pdf", group(file("a.pdf", "application/pdf", bytes)), true));
        }
        for (var bytes : List.of(Arrays.copyOf(png(), 8), Arrays.copyOf(png(), png().length - 1))) {
            assertBad(() -> ProductAttachmentValidator.validateGroup("a.png", group(file("a.png", "image/png", bytes)), false));
        }
        // Real signature, IHDR and IEND remain, but the compressed pixels cannot be decoded.
        var corruptPixels = png();
        var chunk = 8;
        while (chunk < corruptPixels.length - 12) {
            var length = java.nio.ByteBuffer.wrap(corruptPixels).getInt(chunk);
            var type = new String(corruptPixels, chunk + 4, 4, java.nio.charset.StandardCharsets.US_ASCII);
            if (type.equals("IDAT")) {
                Arrays.fill(corruptPixels, chunk + 8, chunk + 8 + length, (byte) 0);
                var crc = new java.util.zip.CRC32(); crc.update(corruptPixels, chunk + 4, length + 4);
                java.nio.ByteBuffer.wrap(corruptPixels).putInt(chunk + 8 + length, (int) crc.getValue());
                break;
            }
            chunk += length + 12;
        }
        assertThat(chunk).isLessThan(corruptPixels.length - 12);
        assertThatThrownBy(() -> ProductAttachmentValidator.validateGroup("a.png", group(file("a.png", "image/png", corruptPixels)), false))
            .isInstanceOf(ResponseStatusException.class).hasMessageContaining("解码");
        for (var bytes : List.of(new byte[] {(byte) 0xff, (byte) 0xd8, (byte) 0xff}, Arrays.copyOf(jpeg(), jpeg().length - 2))) {
            assertBad(() -> ProductAttachmentValidator.validateGroup("a.jpg", group(file("a.jpg", "image/jpeg", bytes)), false));
        }
        // Keep the real PNG structure and IHDR CRC while exceeding the dimension budget.
        for (var dimensions : List.of(new int[] {16385, 1}, new int[] {5001, 5000})) {
            var bytes = png();
            java.nio.ByteBuffer.wrap(bytes).putInt(16, dimensions[0]).putInt(20, dimensions[1]);
            var crc = new java.util.zip.CRC32(); crc.update(bytes, 12, 17);
            java.nio.ByteBuffer.wrap(bytes).putInt(29, (int) crc.getValue());
            assertThatThrownBy(() -> ProductAttachmentValidator.validateGroup("a.png", group(file("a.png", "image/png", bytes)), false))
                .isInstanceOf(ResponseStatusException.class).hasMessageContaining("像素");
        }
    }

    private Map<String, JsonNode> changes(Object... pairs) {
        var result = new LinkedHashMap<String, JsonNode>();
        for (var i = 0; i < pairs.length; i += 2) result.put((String) pairs[i], json.valueToTree(pairs[i + 1]));
        return result;
    }

    private void assertBad(org.assertj.core.api.ThrowableAssert.ThrowingCallable operation) {
        assertThatThrownBy(operation).isInstanceOf(ResponseStatusException.class)
            .extracting(error -> ((ResponseStatusException) error).getStatusCode().value()).isEqualTo(400);
    }
}
