package com.rdp.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.server.ResponseStatusException;

import com.rdp.model.Billing;
import com.rdp.model.BillingPrescription;
import com.rdp.repository.BillingPrescriptionRepository;
import com.rdp.repository.BillingRepository;

@ExtendWith(MockitoExtension.class)
class BillingPrescriptionServiceTest {

    @Mock
    private BillingPrescriptionRepository prescriptionRepository;

    @Mock
    private BillingRepository billingRepository;

    @Test
    void uploadStoresImageOutsideThePublicWebRoot(@TempDir Path storageDirectory) throws Exception {
        when(billingRepository.findById(42L)).thenReturn(Optional.of(new Billing()));
        when(prescriptionRepository.findAllByBilling_BillingIdOrderByUploadedAtAsc(42L)).thenReturn(List.of());
        when(prescriptionRepository.saveAndFlush(any(BillingPrescription.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        byte[] jpeg = java.util.Base64.getDecoder().decode(
                "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AK8A/9k=");
        BillingPrescriptionService service = new BillingPrescriptionService(
                prescriptionRepository, billingRepository, storageDirectory.toString());
        String uploadId = "e8f68754-8e96-44e1-b26f-8b10f6ed40be";

        var responses = service.upload(42L,
                List.of(new MockMultipartFile("files", "..\\prescription.jpg", "image/jpeg", jpeg)),
                List.of(uploadId));

        assertEquals(1, responses.size());
        assertEquals("prescription.jpg", responses.get(0).originalFileName());
        verify(prescriptionRepository).saveAndFlush(any(BillingPrescription.class));
        try (var storedFiles = Files.list(storageDirectory)) {
            assertEquals(1, storedFiles.count());
        }
    }

    @Test
    void uploadRejectsImageContentThatDoesNotMatchItsDeclaredType(@TempDir Path storageDirectory) {
        when(billingRepository.findById(42L)).thenReturn(Optional.of(new Billing()));
        when(prescriptionRepository.findAllByBilling_BillingIdOrderByUploadedAtAsc(42L)).thenReturn(List.of());
        BillingPrescriptionService service = new BillingPrescriptionService(
                prescriptionRepository, billingRepository, storageDirectory.toString());
        MockMultipartFile invalidImage = new MockMultipartFile(
                "files", "prescription.jpg", "image/jpeg", new byte[] { 0x01, 0x02, 0x03 });

        assertThrows(ResponseStatusException.class,
                () -> service.upload(42L, List.of(invalidImage), List.of("e8f68754-8e96-44e1-b26f-8b10f6ed40be")));

        verify(prescriptionRepository, never()).saveAndFlush(any(BillingPrescription.class));
    }

    @Test
    void retryingTheSameUploadIdDoesNotCreateAnotherStoredImage(@TempDir Path storageDirectory) throws Exception {
        String uploadId = "e8f68754-8e96-44e1-b26f-8b10f6ed40be";
        BillingPrescription existing = BillingPrescription.builder()
                .prescriptionId(9L)
                .billing(new Billing())
                .originalFileName("prescription.jpg")
                .storageFileName("existing.jpg")
                .clientUploadId(uploadId)
                .contentType("image/jpeg")
                .fileSize(4)
                .build();
        when(billingRepository.findById(42L)).thenReturn(Optional.of(new Billing()));
        when(prescriptionRepository.findAllByBilling_BillingIdOrderByUploadedAtAsc(42L))
                .thenReturn(List.of(existing));
        BillingPrescriptionService service = new BillingPrescriptionService(
                prescriptionRepository, billingRepository, storageDirectory.toString());

        var responses = service.upload(42L,
                List.of(new MockMultipartFile("files", "prescription.jpg", "image/jpeg", new byte[] { 1, 2, 3 })),
                List.of(uploadId));

        assertEquals(1, responses.size());
        assertEquals(9L, responses.get(0).prescriptionId());
        verify(prescriptionRepository, never()).saveAndFlush(any(BillingPrescription.class));
    }
}
