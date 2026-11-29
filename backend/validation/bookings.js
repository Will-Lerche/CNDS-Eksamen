// Formål: validering på serveren af input til værelsesledighed og bookinger (F10, F11).
// Alle regler (datoer i Europe/Copenhagen, maks 30 nætter, ankomsttid, antal gæster
// og mass assignment-beskyttelse) håndhæves her. Klienten sender aldrig en pris.

const { AppError } = require('../errors');

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_NIGHTS = 30;
const MAX_NOTE_LENGTH = 500;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

// Returnerer dagens dato som YYYY-MM-DD i tidszonen Europe/Copenhagen.
function getTodayInCopenhagen() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Copenhagen',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

// Parser en YYYY-MM-DD-streng og tjekker, at det er en rigtig kalenderdato (fx ikke 2026-02-31).
function parseIsoDate(value, fieldLabel) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    throw new AppError(400, `${fieldLabel} skal have formatet ÅÅÅÅ-MM-DD`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new AppError(400, `${fieldLabel} er ikke en gyldig dato`);
  }
  return date;
}

// Validerer check_in og check_out: check-in i dag eller senere, check-out efter check-in,
// og højst 30 nætter. Returnerer også antallet af nætter.
function validateDateRange(checkIn, checkOut) {
  const inDate = parseIsoDate(checkIn, 'Check-in');
  const outDate = parseIsoDate(checkOut, 'Check-out');
  const today = getTodayInCopenhagen();

  if (checkIn < today) {
    throw new AppError(400, 'Check-in skal være i dag eller senere');
  }
  if (outDate <= inDate) {
    throw new AppError(400, 'Check-out skal være efter check-in');
  }

  const nights = Math.round((outDate - inDate) / (24 * 60 * 60 * 1000));
  if (nights > MAX_NIGHTS) {
    throw new AppError(400, `En booking kan højst være på ${MAX_NIGHTS} nætter`);
  }

  return { check_in: checkIn, check_out: checkOut, nights };
}

function requireObject(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError(400, 'Requestens body skal være et JSON-objekt');
  }
}

// Afviser ukendte felter (fx total_price, status eller user_id) mod mass assignment.
function rejectUnknownFields(body, allowedFields) {
  for (const field of Object.keys(body)) {
    if (!allowedFields.includes(field)) {
      throw new AppError(400, `Feltet ${field} er ikke tilladt`);
    }
  }
}

function validatePositiveInt(value, fieldLabel, max) {
  if (!Number.isInteger(value) || value < 1 || (max && value > max)) {
    throw new AppError(400, `${fieldLabel} er ugyldigt`);
  }
  return value;
}

function validateArrivalTime(value) {
  if (typeof value !== 'string' || !TIME_PATTERN.test(value)) {
    throw new AppError(400, 'Forventet ankomsttid skal skrives som tt:mm, fx 18:30');
  }
  return value;
}

function validateDog(value) {
  if (typeof value !== 'boolean') {
    throw new AppError(400, 'dog skal være true eller false');
  }
  return value;
}

function validateNote(value) {
  if (typeof value !== 'string') {
    throw new AppError(400, 'Bemærkning skal være tekst');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_NOTE_LENGTH) {
    throw new AppError(400, `Bemærkning må højst være ${MAX_NOTE_LENGTH} tegn`);
  }
  return trimmed;
}

// GET /api/rooms/availability?check_in=...&check_out=...&guests=...&dog=...
// Datoer er valgfrie: uden datoer returneres blot listen af værelsestyper.
function validateAvailabilityQuery(query) {
  const hasIn = Boolean(query.check_in);
  const hasOut = Boolean(query.check_out);

  if (hasIn !== hasOut) {
    throw new AppError(400, 'Angiv både check_in og check_out');
  }

  let range = { check_in: null, check_out: null, nights: null };
  if (hasIn && hasOut) {
    range = validateDateRange(String(query.check_in), String(query.check_out));
  }

  let guests = null;
  if (query.guests !== undefined && query.guests !== '') {
    const parsed = Number(query.guests);
    guests = validatePositiveInt(parsed, 'Antal gæster', 10);
  }

  const dog = query.dog === 'true';
  return { ...range, guests, dog };
}

// POST /api/bookings – kræver headeren Idempotency-Key og gyldige felter.
function validateCreateBooking(body, idempotencyKey) {
  requireObject(body);
  rejectUnknownFields(body, [
    'room_type_id',
    'check_in',
    'check_out',
    'guests',
    'arrival_time',
    'dog',
    'note',
  ]);

  if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0 || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new AppError(400, 'Headeren Idempotency-Key mangler eller er ugyldig');
  }

  const range = validateDateRange(body.check_in, body.check_out);
  const roomTypeId = validatePositiveInt(Number(body.room_type_id), 'Værelsestype');
  const guests = validatePositiveInt(Number(body.guests), 'Antal gæster', 10);
  const arrivalTime = validateArrivalTime(body.arrival_time);
  const dog = body.dog === undefined ? false : validateDog(body.dog);
  const note = body.note === undefined ? '' : validateNote(body.note);

  return {
    room_type_id: roomTypeId,
    check_in: range.check_in,
    check_out: range.check_out,
    nights: range.nights,
    guests,
    arrival_time: arrivalTime,
    dog,
    note,
    idempotency_key: idempotencyKey.trim(),
  };
}

// PATCH /api/bookings/:id – gæsten kan ændre ankomsttid, hund og bemærkning.
function validateUpdateBooking(body) {
  requireObject(body);
  rejectUnknownFields(body, ['arrival_time', 'dog', 'note']);

  const changes = {};
  if (body.arrival_time !== undefined) {
    changes.arrival_time = validateArrivalTime(body.arrival_time);
  }
  if (body.dog !== undefined) {
    changes.dog = validateDog(body.dog);
  }
  if (body.note !== undefined) {
    changes.note = validateNote(body.note);
  }

  if (Object.keys(changes).length === 0) {
    throw new AppError(400, 'Send mindst ét felt, der skal ændres');
  }
  return changes;
}

// Validerer :id i URL-parametre.
function validateBookingId(rawId) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id < 1) {
    throw new AppError(400, 'Ugyldigt booking-id');
  }
  return id;
}

module.exports = {
  getTodayInCopenhagen,
  validateDateRange,
  validateAvailabilityQuery,
  validateCreateBooking,
  validateUpdateBooking,
  validateBookingId,
};
