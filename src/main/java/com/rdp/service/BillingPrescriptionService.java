package com.rdp.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import com.rdp.dto.BillingPrescriptionDownload;
import com.rdp.dto.BillingPrescriptionResponse;
import com.rdp.model.Billing;
import com.rdp.model.BillingPrescription;
import com.rdp.repository.BillingPrescriptionRepository;
import com.rdp.repository.BillingRepository;

@Service
public class BillingPrescriptionService {

    private static final Logger log = LoggerFactory.getLogger(BillingPrescriptionService.class);
    private static final int MAX_FILES_PER_BILL = 5;
    private static final long MAX_FILE_SIZE_BYTES = 10L * 1024 * 1024;
    private static final byte[] PNG_SIGNATURE = new byte[] {
            (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A
    };

    private final BillingPrescriptionRepository prescriptionRepository;
    private final BillingRepository billingRepository;
    private final Path storageDirectory;

    public BillingPrescriptionService(
            BillingPrescriptionRepository prescriptionRepository,
            BillingRepository billingRepository,
            @Value("${pharmacy.prescription.storage-dir:}") String configuredStorageDirectory) {
        this.prescriptionRepository = prescriptionRepository;
        this.billingRepository = billingRepository;
        this.storageDirectory = resolveStorageDirectory(configuredStorageDirectory);
    }

    @Transactional
    public List<BillingPrescriptionResponse> upload(Long billingId, List<MultipartFile> files, List<String> uploadIds) {
        if (files == null || files.isEmpty() || uploadIds == null || files.size() != uploadIds.size()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Select at least one prescription image.");
        }
        if (files.size() > MAX_FILES_PER_BILL) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A bill can have at most 5 prescription images.");
        }

        Billing billing = billingRepository.findById(billingId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Billing record not found."));
        List<BillingPrescription> current = prescriptionRepository.findAllByBilling_BillingIdOrderByUploadedAtAsc(billingId);
        Map<String, BillingPrescription> existingByUploadId = new HashMap<>();
        current.forEach(prescription -> existingByUploadId.put(prescription.getClientUploadId(), prescription));
        Set<String> seenUploadIds = new HashSet<>();
        List<PreparedUpload> preparedUploads = new ArrayList<>();
        int newFileCount = 0;
        for (int i = 0; i < files.size(); i++) {
            String uploadId = normalizeUploadId(uploadIds.get(i));
            if (!seenUploadIds.add(uploadId)) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Prescription upload IDs must be unique.");
            }
            BillingPrescription existing = existingByUploadId.get(uploadId);
            if (existing == null) {
                newFileCount++;
                preparedUploads.add(new PreparedUpload(uploadId, validateUpload(files.get(i)), null));
            } else {
                preparedUploads.add(new PreparedUpload(uploadId, null, existing));
            }
        }
        if (current.size() + newFileCount > MAX_FILES_PER_BILL) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A bill can have at most 5 prescription images.");
        }

        List<Path> createdFiles = new ArrayList<>();
        List<BillingPrescriptionResponse> responses = new ArrayList<>();

        try {
            Files.createDirectories(storageDirectory);
            for (PreparedUpload prepared : preparedUploads) {
                if (prepared.existing() != null) {
                    responses.add(BillingPrescriptionResponse.from(prepared.existing()));
                    continue;
                }
                ValidatedUpload validated = prepared.validatedUpload();
                String storedName = UUID.randomUUID() + validated.imageType().extension();
                Path destination = resolveStoredPath(storedName);
                try (InputStream input = validated.file().getInputStream()) {
                    Files.copy(input, destination);
                }
                createdFiles.add(destination);

                BillingPrescription prescription = BillingPrescription.builder()
                        .billing(billing)
                        .originalFileName(sanitizeFileName(validated.file().getOriginalFilename()))
                        .storageFileName(storedName)
                        .clientUploadId(prepared.uploadId())
                        .contentType(validated.imageType().contentType())
                        .fileSize(validated.file().getSize())
                        .build();
                BillingPrescription saved = prescriptionRepository.saveAndFlush(prescription);
                responses.add(BillingPrescriptionResponse.from(saved));
            }
            return responses;
        } catch (IOException error) {
            cleanupCreatedFiles(createdFiles, error);
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                    "Could not store prescription images.", error);
        } catch (RuntimeException error) {
            cleanupCreatedFiles(createdFiles, error);
            throw error;
        }
    }

    @Transactional(readOnly = true)
    public List<BillingPrescriptionResponse> list(Long billingId) {
        if (!billingRepository.existsById(billingId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Billing record not found.");
        }
        return prescriptionRepository.findAllByBilling_BillingIdOrderByUploadedAtAsc(billingId)
                .stream()
                .map(BillingPrescriptionResponse::from)
                .toList();
    }

    @Transactional(readOnly = true)
    public BillingPrescriptionDownload getDownload(Long billingId, Long prescriptionId) {
        BillingPrescription prescription = prescriptionRepository
                .findByPrescriptionIdAndBilling_BillingId(prescriptionId, billingId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Prescription image not found."));
        Path storedPath = resolveStoredPath(prescription.getStorageFileName());
        if (!Files.isRegularFile(storedPath)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Prescription image file is missing from storage.");
        }
        return new BillingPrescriptionDownload(
                storedPath,
                prescription.getOriginalFileName(),
                prescription.getContentType(),
                prescription.getFileSize());
    }

    @Transactional
    public void deleteForBilling(Long billingId) {
        List<BillingPrescription> prescriptions = prescriptionRepository
                .findAllByBilling_BillingIdOrderByUploadedAtAsc(billingId);
        for (BillingPrescription prescription : prescriptions) {
            try {
                Files.deleteIfExists(resolveStoredPath(prescription.getStorageFileName()));
            } catch (IOException error) {
                log.error("Could not remove prescription image for billingId={}", billingId, error);
                throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                        "Could not remove prescription images; billing was not deleted.", error);
            }
        }
        prescriptionRepository.deleteAll(prescriptions);
    }

    private String normalizeUploadId(String uploadId) {
        try {
            return UUID.fromString(uploadId).toString();
        } catch (IllegalArgumentException | NullPointerException error) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid prescription upload ID.");
        }
    }

    private ValidatedUpload validateUpload(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Prescription image cannot be empty.");
        }
        if (file.getSize() > MAX_FILE_SIZE_BYTES) {
            throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE,
                    "Each prescription image must be 10 MB or smaller.");
        }

        String declaredType = file.getContentType() == null
                ? ""
                : file.getContentType().toLowerCase(Locale.ROOT);
        try (InputStream input = file.getInputStream()) {
            byte[] signature = input.readNBytes(PNG_SIGNATURE.length);
            if ("image/png".equals(declaredType) && matchesPng(signature)) {
                return new ValidatedUpload(file, ImageType.PNG);
            }
            if ("image/jpeg".equals(declaredType) && isJpeg(signature)) {
                return new ValidatedUpload(file, ImageType.JPEG);
            }
        } catch (IOException error) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not read the uploaded image.", error);
        }
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "Only valid JPEG and PNG prescription images are supported.");
    }

    private boolean matchesPng(byte[] signature) {
        if (signature.length < PNG_SIGNATURE.length) {
            return false;
        }
        for (int i = 0; i < PNG_SIGNATURE.length; i++) {
            if (signature[i] != PNG_SIGNATURE[i]) {
                return false;
            }
        }
        return true;
    }

    private boolean isJpeg(byte[] signature) {
        return signature.length >= 3
                && (signature[0] & 0xFF) == 0xFF
                && (signature[1] & 0xFF) == 0xD8
                && (signature[2] & 0xFF) == 0xFF;
    }

    private String sanitizeFileName(String originalName) {
        if (originalName == null || originalName.isBlank()) {
            return "prescription";
        }
        String normalized = originalName.replace('\\', '/');
        String fileName = normalized.substring(normalized.lastIndexOf('/') + 1)
                .replaceAll("[\\p{Cntrl}]", "_");
        return fileName.substring(0, Math.min(fileName.length(), 255));
    }

    private Path resolveStoredPath(String storedName) {
        Path resolved = storageDirectory.resolve(storedName).normalize();
        if (!resolved.getParent().equals(storageDirectory)) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR,
                    "Invalid prescription storage reference.");
        }
        return resolved;
    }

    private void cleanupCreatedFiles(List<Path> createdFiles, Throwable originalError) {
        for (Path createdFile : createdFiles) {
            try {
                Files.deleteIfExists(createdFile);
            } catch (IOException cleanupError) {
                originalError.addSuppressed(cleanupError);
                log.error("Could not clean up a partially stored prescription image.", cleanupError);
            }
        }
    }

    private static Path resolveStorageDirectory(String configuredDirectory) {
        if (configuredDirectory != null && !configuredDirectory.isBlank()) {
            return Path.of(configuredDirectory).toAbsolutePath().normalize();
        }

        String operatingSystem = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        String home = System.getProperty("user.home");
        if (operatingSystem.contains("win")) {
            String programData = System.getenv("ProgramData");
            Path base = programData == null || programData.isBlank() ? Path.of(home) : Path.of(programData);
            return base.resolve("PharmacyManagement").resolve("Prescriptions").toAbsolutePath().normalize();
        }
        if (operatingSystem.contains("mac") || operatingSystem.contains("darwin")) {
            return Path.of(home, "Library", "Application Support", "PharmacyManagement", "Prescriptions")
                    .toAbsolutePath().normalize();
        }
        return Path.of(home, ".local", "share", "PharmacyManagement", "Prescriptions")
                .toAbsolutePath().normalize();
    }

    private record ValidatedUpload(MultipartFile file, ImageType imageType) {
    }

    private record PreparedUpload(String uploadId, ValidatedUpload validatedUpload, BillingPrescription existing) {
    }

    private enum ImageType {
        JPEG(".jpg", "image/jpeg"),
        PNG(".png", "image/png");

        private final String extension;
        private final String contentType;

        ImageType(String extension, String contentType) {
            this.extension = extension;
            this.contentType = contentType;
        }

        String extension() {
            return extension;
        }

        String contentType() {
            return contentType;
        }
    }
}
