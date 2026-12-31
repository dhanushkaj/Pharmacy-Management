package com.rdp.dto;

import java.nio.file.Path;

public record BillingPrescriptionDownload(
        Path path,
        String originalFileName,
        String contentType,
        long fileSize
) {
}
