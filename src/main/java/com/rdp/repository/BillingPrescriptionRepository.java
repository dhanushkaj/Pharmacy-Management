package com.rdp.repository;

import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import com.rdp.model.BillingPrescription;

@Repository
public interface BillingPrescriptionRepository extends JpaRepository<BillingPrescription, Long> {
    List<BillingPrescription> findAllByBilling_BillingIdOrderByUploadedAtAsc(Long billingId);

    Optional<BillingPrescription> findByPrescriptionIdAndBilling_BillingId(Long prescriptionId, Long billingId);
}
