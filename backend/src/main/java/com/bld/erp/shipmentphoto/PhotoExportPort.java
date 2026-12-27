package com.bld.erp.shipmentphoto;

import java.io.IOException;

public interface PhotoExportPort {
    enum Format { ZIP, PDF }
    byte[] export(ShipmentPhotos.Approved snapshot, Format format) throws IOException;
}
