package com.rdp.dto;

import java.time.LocalDateTime;

import com.rdp.model.BillingPrescription;

public record BillingPrescriptionResponse(
        Long prescriptionId,
        String originalFileName,
        String contentType,
        long fileSize,
        LocalDateTime uploadedAt
) {
    public static BillingPrescriptionResponse from(BillingPrescription prescription) {
        return new BillingPrescriptionResponse(
                prescription.getPrescriptionId(),
                prescription.getOriginalFileName(),
                prescription.getContentType(),
                prescription.getFileSize(),
                prescription.getUploadedAt());
    }
}
