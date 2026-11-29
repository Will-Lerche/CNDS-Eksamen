-- Formål: tilføjer krypteret dørkode på bookinger (AES-256-GCM), en delt
-- rate_limits-tabel til load balancing på tværs af flere Node-instanser, og
-- udvider otp_codes med formålet 'verify_trusted_contact' til betroede kontakter (F17).

-- 1. Krypteret dørkode til nøgleboksen (iv:authTag:ciphertext som hex).
-- Koden gemmes aldrig i klartekst i databasen (læringsmål c: symmetrisk kryptering).
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS door_code_encrypted text;

-- 2. Udvid otp_codes med 'verify_trusted_contact' og et valgfrit target_id (trusted_contacts.id).
ALTER TABLE otp_codes
  DROP CONSTRAINT IF EXISTS otp_codes_purpose_check;

ALTER TABLE otp_codes
  ADD CONSTRAINT otp_codes_purpose_check
  CHECK (purpose IN ('verify_email', 'verify_phone', 'verify_trusted_contact', 'staff_login', 'booking_access', 'reset_password'));

ALTER TABLE otp_codes
  ADD COLUMN IF NOT EXISTS target_id bigint;

-- 3. Delte rate-limit-tællere i PostgreSQL, så flere Node-instanser (port 3000 og 3001)
-- bag Nginx deler samme tællere og en angriber ikke får dobbelt så mange forsøg.
CREATE TABLE IF NOT EXISTS rate_limits (
  key      text PRIMARY KEY,
  hits     integer NOT NULL DEFAULT 1 CHECK (hits >= 0),
  reset_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_reset_at ON rate_limits (reset_at);
