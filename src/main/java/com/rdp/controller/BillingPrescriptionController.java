package com.rdp.controller;

import java.nio.charset.StandardCharsets;
import java.util.List;

import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.rdp.dto.BillingPrescriptionDownload;
import com.rdp.dto.BillingPrescriptionResponse;
import com.rdp.service.BillingPrescriptionService;

import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/billings/{billingId}/prescriptions")
@RequiredArgsConstructor
public class BillingPrescriptionController {

    private final BillingPrescriptionService prescriptionService;

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER', 'CASHIER')")
    public ResponseEntity<List<BillingPrescriptionResponse>> upload(
            @PathVariable Long billingId,
            @RequestParam("files") List<MultipartFile> files,
            @RequestParam("uploadIds") List<String> uploadIds) {
        return ResponseEntity.ok(prescriptionService.upload(billingId, files, uploadIds));
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER', 'CASHIER')")
    public ResponseEntity<List<BillingPrescriptionResponse>> list(@PathVariable Long billingId) {
        return ResponseEntity.ok(prescriptionService.list(billingId));
    }

    @GetMapping("/{prescriptionId}/content")
    @PreAuthorize("hasAnyRole('ADMIN', 'MANAGER', 'CASHIER')")
    public ResponseEntity<Resource> download(
            @PathVariable Long billingId,
            @PathVariable Long prescriptionId) {
        BillingPrescriptionDownload download = prescriptionService.getDownload(billingId, prescriptionId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(download.contentType()))
                .contentLength(download.fileSize())
                .cacheControl(CacheControl.noStore())
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.inline()
                                .filename(download.originalFileName(), StandardCharsets.UTF_8)
                                .build()
                                .toString())
                .body(new FileSystemResource(download.path()));
    }
}
