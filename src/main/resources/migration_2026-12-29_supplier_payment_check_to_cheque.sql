-- Normalize legacy supplier payment methods to CHEQUE.
UPDATE pharmacy.rdp_supplier_payments
SET payment_method = 'CHEQUE'
WHERE UPPER(payment_method) = 'CHECK';
