ALTER TABLE pharmacy.rdp_grns
    ADD COLUMN IF NOT EXISTS payment_method VARCHAR(20),
    ADD COLUMN IF NOT EXISTS cheque_number VARCHAR(50);
