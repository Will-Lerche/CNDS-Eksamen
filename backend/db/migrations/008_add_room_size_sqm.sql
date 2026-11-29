-- Formål: tilføjer kvadratmeter (size_sqm) til room_types, så værelsesstørrelsen
-- vises på forsiden og booking-siden.

ALTER TABLE room_types
  ADD COLUMN IF NOT EXISTS size_sqm integer NOT NULL DEFAULT 18 CHECK (size_sqm > 0);

UPDATE room_types SET size_sqm = 16 WHERE name = 'Enkeltværelse';
UPDATE room_types SET size_sqm = 24 WHERE name = 'Dobbeltværelse';
UPDATE room_types SET size_sqm = 36 WHERE name = 'Familieværelse';
