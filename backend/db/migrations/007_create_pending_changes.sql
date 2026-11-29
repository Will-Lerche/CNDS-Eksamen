-- Formål: tabellen pending_changes til bekræftelseslinks ved bookingændringer
-- foreslået af AI'en i SMS- eller e-mail-samtaler (F16).
--
-- Kun SHA-256-hashen af det 128-bit tilfældige token gemmes her (token_hash).
-- Et token hører til én ændring på én booking, udløber efter 15 minutter og kan
-- kun bruges én gang (nonce, når used_at sættes).

CREATE TABLE pending_changes (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id      bigint NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  conversation_id bigint REFERENCES conversations(id) ON DELETE SET NULL,
  token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  changes         jsonb NOT NULL,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_pending_changes_booking_id ON pending_changes (booking_id);
