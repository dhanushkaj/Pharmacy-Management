package com.rdp.model;

import java.time.LocalDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import jakarta.persistence.Index;
import jakarta.persistence.UniqueConstraint;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

@Entity
@Table(name = "rdp_billing_prescriptions", indexes = {
        @Index(name = "rdp_idx_billing_prescriptions_billing", columnList = "billing_id")
}, uniqueConstraints = {
        @UniqueConstraint(name = "uk_billing_prescription_upload", columnNames = { "billing_id", "client_upload_id" })
})
@Getter
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class BillingPrescription {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "prescription_id")
    private Long prescriptionId;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "billing_id", nullable = false)
    private Billing billing;

    @Column(name = "original_file_name", nullable = false, length = 255)
    private String originalFileName;

    @Column(name = "storage_file_name", nullable = false, unique = true, length = 80)
    private String storageFileName;

    @Column(name = "client_upload_id", nullable = false, length = 36)
    private String clientUploadId;

    @Column(name = "content_type", nullable = false, length = 32)
    private String contentType;

    @Column(name = "file_size", nullable = false)
    private long fileSize;

    @Column(name = "uploaded_at", nullable = false)
    private LocalDateTime uploadedAt;

    @PrePersist
    void setUploadedAt() {
        if (uploadedAt == null) {
            uploadedAt = LocalDateTime.now();
        }
    }
}
