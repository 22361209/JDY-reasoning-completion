package com.bld.erp.shared.application;

import org.apache.commons.compress.archivers.zip.Zip64Mode;
import org.apache.poi.xssf.streaming.SXSSFWorkbook;

public final class StreamingWorkbook {
    private StreamingWorkbook() {}

    public static SXSSFWorkbook create(int window, boolean compress, boolean sharedStrings) {
        var book = new SXSSFWorkbook(null, window, compress, sharedStrings);
        // Forced ZIP64 descriptors on small entries break JDK ZipInputStream (attachment validation).
        book.setZip64Mode(Zip64Mode.AsNeeded);
        return book;
    }
}
