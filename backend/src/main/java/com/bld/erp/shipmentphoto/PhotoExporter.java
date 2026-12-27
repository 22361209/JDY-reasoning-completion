package com.bld.erp.shipmentphoto;

import java.io.*;
import java.util.*;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import static com.bld.erp.shipmentphoto.ShipmentPhotos.*;

public final class PhotoExporter implements PhotoExportPort {
    private static final int LIMIT = 64 * 1024 * 1024;
    private final PhotoStoragePort storage;

    public PhotoExporter(PhotoStoragePort storage) { this.storage = Objects.requireNonNull(storage); }

    @Override public byte[] export(Approved snapshot, Format format) throws IOException {
        // Check the entire shipment before decoding even the first image. Count each
        // slot, including repeated uses of the same immutable object.
        Map<PhotoStoragePort.ObjectKey, byte[]> originals = new HashMap<>();
        long total = 0;
        for (Slot slot : snapshot.slots) {
            Revision revision = slot.current();
            byte[] bytes = originals.get(revision.object());
            if (bytes == null) {
                bytes = read(revision);
                originals.put(revision.object(), bytes);
            }
            total += bytes.length;
            if (total > LIMIT) throw new IOException("货照原件合计超过 64 MiB");
        }
        var output = new LimitedOutput();
        switch (format) {
            case ZIP -> zip(snapshot, originals, output);
            case PDF -> ConfirmationPdf.write(snapshot, originals, output);
        }
        return output.toByteArray();
    }

    private byte[] read(Revision revision) throws IOException {
        byte[] bytes = storage.read(revision.object());
        if (bytes == null || bytes.length > PhotoFile.MAX_BYTES
                || !PhotoFile.digest(bytes).equals(revision.object().sha256()))
            throw new IOException("原件缺失、过大或内容不符");
        return bytes;
    }

    private void zip(Approved snapshot, Map<PhotoStoragePort.ObjectKey, byte[]> originals,
                     OutputStream output) throws IOException {
        String root = PhotoFile.segment(snapshot.order.orderNo()) + "/";
        Map<String, String> folders = new HashMap<>();
        Set<String> used = new HashSet<>();
        used.add("_整批与装柜");
        for (Line line : snapshot.order.lines())
            folders.put(line.lineBatch(), uniqueFolder(line.partNo(), used));
        Map<String, String> containers = new HashMap<>();
        used.clear();
        for (String container : snapshot.order.containers())
            containers.put(container, uniqueFolder(container, used));
        try (var zip = new ZipOutputStream(output)) {
            for (Slot slot : snapshot.slots) {
                String folder = slot.line() != null ? folders.get(slot.key().target()) : "_整批与装柜";
                if (slot.line() == null && snapshot.order.containers().size() > 1)
                    folder += "/" + containers.get(slot.key().target());
                String file = String.format(Locale.ROOT, "%02d_%s.%s", slot.sequence(),
                        PhotoFile.segment(slot.label()), slot.current().extension());
                zip.putNextEntry(new ZipEntry(root + folder + "/" + file));
                zip.write(originals.get(slot.current().object()));
                zip.closeEntry();
            }
        }
    }

    private static String uniqueFolder(String label, Set<String> used) {
        String base = PhotoFile.segment(label);
        String folder = base;
        for (int i = 2; !used.add(folder.toLowerCase(Locale.ROOT)); i++) folder = base + "_" + i;
        return folder;
    }

    static final class LimitedOutput extends ByteArrayOutputStream {
        private void check(int length) {
            if (length > LIMIT - count) throw new IllegalStateException("导出超出 64 MiB 限额");
        }
        @Override public void write(int b) { check(1); super.write(b); }
        @Override public void write(byte[] b, int off, int len) { check(len); super.write(b, off, len); }
    }
}
