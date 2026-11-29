-- Formål: tabeller til værelser og bookinger (F10, F11, F13).
-- room_types og rooms beskriver hotellets værelser.
-- bookings gemmer hver booking med en unik idempotensnøgle pr. bruger.
-- booking_nights gemmer én række pr. booket nat pr. værelse. Den unikke regel
-- på (room_id, night) forhindrer dobbeltbooking direkte i databasen, også når
-- to requests ankommer på præcis samme millisekund (race condition).
-- booking_changes logger oprettelser, ændringer og afbestillinger til statistik.

CREATE TABLE room_types (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name            text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 1 AND 80),
  description     text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 400),
  image_path      text NOT NULL CHECK (char_length(image_path) BETWEEN 1 AND 200),
  capacity        integer NOT NULL CHECK (capacity BETWEEN 1 AND 10),
  price_per_night integer NOT NULL CHECK (price_per_night > 0),
  dogs_allowed    boolean NOT NULL DEFAULT false
);

CREATE TABLE rooms (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  room_type_id bigint NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  number       text NOT NULL UNIQUE CHECK (char_length(number) BETWEEN 1 AND 20)
);

CREATE INDEX idx_rooms_room_type_id ON rooms (room_type_id);

CREATE TABLE bookings (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id         bigint NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  check_in        date NOT NULL,
  check_out       date NOT NULL CHECK (check_out > check_in),
  guests          integer NOT NULL CHECK (guests BETWEEN 1 AND 10),
  arrival_time    text NOT NULL CHECK (arrival_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  dog             boolean NOT NULL DEFAULT false,
  note            text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  -- Prisen beregnes altid på serveren (DKK). Klienten sender aldrig en pris.
  total_price     integer NOT NULL CHECK (total_price > 0),
  status          text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 1 AND 128),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);

CREATE INDEX idx_bookings_user_id ON bookings (user_id);

CREATE TABLE booking_nights (
  booking_id bigint NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  room_id    bigint NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  night      date NOT NULL,
  PRIMARY KEY (booking_id, night),
  -- Stopper dobbeltbooking på databaseniveau: ét værelse kan kun bookes én gang pr. nat.
  UNIQUE (room_id, night)
);

CREATE INDEX idx_booking_nights_night ON booking_nights (night);

CREATE TABLE booking_changes (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  booking_id  bigint NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  change_type text NOT NULL CHECK (change_type IN ('created', 'changed', 'cancelled')),
  old_values  jsonb,
  new_values  jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_booking_changes_booking_id ON booking_changes (booking_id);
