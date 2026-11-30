// Formål: håndtering af ventende bookingændringer med engangstoken (F16).
// Når AI'en foreslår en ændring af ankomsttid, hund eller bemærkning i en SMS-
// eller e-mail-samtale, ændres databasen aldrig direkte. I stedet oprettes et
// 128-bit tilfældigt token (hvor kun SHA-256-hashen gemmes i pending_changes),
// og gæsten modtager et link på formen <PUBLIC_URL>/confirm-change.html#<token>.
// Tokenet udløber efter 15 minutter og kan kun bruges én gang (nonce).

const crypto = require('crypto');
const pool = require('../db/pool');
const { config } = require('../config');
const { AppError } = require('../errors');
const { DOG_FEE_PER_NIGHT } = require('./bookings');
const { enqueueNotification } = require('./notifications');

const TOKEN_LIFETIME_MINUTES = 15;

// Beregner SHA-256-hash (64 hex-tegn) af et 128-bit token.
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function validateRawToken(token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token.trim())) {
    throw new AppError(400, 'Ugyldigt eller manglende bekræftelsestoken');
  }
  return token.trim();
}

// Henter booking + værelsestype + ejerens telefon/SMS-valg.
async function fetchBookingForChange(clientOrPool, bookingId) {
  const result = await clientOrPool.query(
    `SELECT
       b.id,
       b.user_id,
       b.status,
       to_char(b.check_in, 'YYYY-MM-DD') AS check_in,
       to_char(b.check_out, 'YYYY-MM-DD') AS check_out,
       (b.check_out - b.check_in) AS nights,
       b.guests,
       b.arrival_time,
       b.dog,
       b.note,
       b.total_price,
       r.number AS room_number,
       rt.name AS room_type_name,
       rt.price_per_night,
       rt.dogs_allowed,
       u.email AS user_email,
       u.phone AS user_phone,
       u.phone_verified_at AS user_phone_verified_at,
       u.sms_opt_in AS user_sms_opt_in
     FROM bookings b
     JOIN rooms r ON r.id = b.room_id
     JOIN room_types rt ON rt.id = r.room_type_id
     JOIN users u ON u.id = b.user_id
     WHERE b.id = $1`,
    [bookingId]
  );
  return result.rows[0] || null;
}

function computeNextValues(booking, changes) {
  const nextArrival = changes.arrival_time !== undefined ? changes.arrival_time : booking.arrival_time;
  const nextDog = changes.dog !== undefined ? changes.dog : booking.dog;
  const nextNote = changes.note !== undefined ? changes.note : booking.note;

  if (nextDog && !booking.dogs_allowed) {
    throw new AppError(400, `Hund er ikke tilladt på ${booking.room_type_name.toLowerCase()}`);
  }

  const perNight = booking.price_per_night + (nextDog ? DOG_FEE_PER_NIGHT : 0);
  const nextTotalPrice = perNight * booking.nights;

  return {
    arrival_time: nextArrival,
    dog: nextDog,
    note: nextNote,
    total_price: nextTotalPrice,
  };
}

// Opretter en ventende ændring i pending_changes og returnerer bekræftelseslinket.
// Linket bruger fragment (#token), så tokenet aldrig sendes i GET-URL'en til Nginx.
async function createPendingChange(bookingId, conversationId, changes) {
  const booking = await fetchBookingForChange(pool, bookingId);
  if (!booking) {
    throw new AppError(404, 'Bookingen findes ikke');
  }
  if (booking.status !== 'confirmed') {
    throw new AppError(409, 'En afbestilt booking kan ikke ændres');
  }

  // Validerer reglerne (fx hundetilladelse) allerede før linket sendes.
  computeNextValues(booking, changes);

  const rawToken = crypto.randomBytes(16).toString('hex');
  const tokenHash = hashToken(rawToken);

  await pool.query(
    `INSERT INTO pending_changes (booking_id, conversation_id, token_hash, changes, expires_at)
     VALUES ($1, $2, $3, $4::jsonb, now() + make_interval(mins => $5))`,
    [bookingId, conversationId || null, tokenHash, JSON.stringify(changes), TOKEN_LIFETIME_MINUTES]
  );

  const baseUrl = config.publicUrl.replace(/\/+$/, '');
  return {
    token: rawToken,
    link: `${baseUrl}/confirm-change.html#${rawToken}`,
    expires_in_minutes: TOKEN_LIFETIME_MINUTES,
  };
}

// Viser den ventende ændring (før og efter) uden at ændre noget i databasen.
async function previewPendingChange(rawToken) {
  const token = validateRawToken(rawToken);
  const tokenHash = hashToken(token);

  const res = await pool.query(
    `SELECT id, booking_id, changes, expires_at, used_at
     FROM pending_changes
     WHERE token_hash = $1`,
    [tokenHash]
  );
  const pending = res.rows[0];
  if (!pending) {
    throw new AppError(404, 'Bekræftelseslinket findes ikke eller er ugyldigt');
  }
  if (pending.used_at) {
    throw new AppError(409, 'Dette bekræftelseslink er allerede brugt');
  }
  if (new Date(pending.expires_at) <= new Date()) {
    throw new AppError(410, 'Bekræftelseslinket er udløbet. Skriv til os igen for et nyt link');
  }

  const booking = await fetchBookingForChange(pool, pending.booking_id);
  if (!booking || booking.status !== 'confirmed') {
    throw new AppError(409, 'Bookingen kan ikke længere ændres');
  }

  const after = computeNextValues(booking, pending.changes);

  return {
    booking: {
      id: booking.id,
      room_type_name: booking.room_type_name,
      room_number: booking.room_number,
      check_in: booking.check_in,
      check_out: booking.check_out,
      nights: booking.nights,
    },
    before: {
      arrival_time: booking.arrival_time,
      dog: booking.dog,
      note: booking.note,
      total_price: booking.total_price,
    },
    after,
    expires_at: pending.expires_at,
  };
}

// Udfører den ventende ændring i én transaktion, markerer tokenet som brugt (nonce),
// logger i booking_changes og lægger en bekræftelses-SMS i notifikationskøen (F12).
async function confirmPendingChange(rawToken) {
  const token = validateRawToken(rawToken);
  const tokenHash = hashToken(token);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const res = await client.query(
      `SELECT id, booking_id, changes, expires_at, used_at
       FROM pending_changes
       WHERE token_hash = $1
       FOR UPDATE`,
      [tokenHash]
    );
    const pending = res.rows[0];
    if (!pending) {
      throw new AppError(404, 'Bekræftelseslinket findes ikke eller er ugyldigt');
    }
    if (pending.used_at) {
      throw new AppError(409, 'Dette bekræftelseslink er allerede brugt');
    }
    if (new Date(pending.expires_at) <= new Date()) {
      throw new AppError(410, 'Bekræftelseslinket er udløbet. Skriv til os igen for et nyt link');
    }

    const booking = await fetchBookingForChange(client, pending.booking_id);
    if (!booking || booking.status !== 'confirmed') {
      throw new AppError(409, 'Bookingen kan ikke længere ændres');
    }

    const after = computeNextValues(booking, pending.changes);

    await client.query(
      `UPDATE bookings
       SET arrival_time = $1,
           dog = $2,
           note = $3,
           total_price = $4,
           updated_at = now()
       WHERE id = $5`,
      [after.arrival_time, after.dog, after.note, after.total_price, booking.id]
    );

    await client.query(
      `UPDATE pending_changes SET used_at = now() WHERE id = $1`,
      [pending.id]
    );

    await client.query(
      `INSERT INTO booking_changes (booking_id, change_type, old_values, new_values)
       VALUES ($1, 'changed', $2::jsonb, $3::jsonb)`,
      [
        booking.id,
        JSON.stringify({
          arrival_time: booking.arrival_time,
          dog: booking.dog,
          note: booking.note,
          total_price: booking.total_price,
        }),
        JSON.stringify(after),
      ]
    );

// Formulerer en naturlig dansk sætning, der KUN nævner de felter, som faktisk ændrede sig.
function formatChangedFieldsDanish(before, after) {
  const parts = [];
  if (before.arrival_time !== after.arrival_time) {
    parts.push(`din forventede ankomsttid er ændret til kl. ${after.arrival_time}`);
  }
  if (before.dog !== after.dog) {
    parts.push(after.dog ? 'hund er tilføjet til bookingen' : 'hund er fjernet fra bookingen');
  }
  if ((before.note || '') !== (after.note || '')) {
    parts.push(after.note ? `din bemærkning er opdateret til "${after.note}"` : 'din bemærkning er fjernet');
  }
  if (before.total_price !== after.total_price) {
    parts.push(`den nye totalpris er ${after.total_price.toLocaleString('da-DK')} kr.`);
  }
  if (parts.length === 0) {
    return 'din booking er opdateret';
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return `${parts.slice(0, -1).join(', ')} og ${parts[parts.length - 1]}`;
}

    // Send bekræftelse gennem køen (e-mail + evt. SMS), så den rigtige gæst altid opdager ændringen (F12).
    const changeSummary = formatChangedFieldsDanish(
      {
        arrival_time: booking.arrival_time,
        dog: booking.dog,
        note: booking.note,
        total_price: booking.total_price,
      },
      after
    );
    const confirmBody = `Din booking hos QuietDesk Hotel er nu opdateret: ${changeSummary}.`;

    if (booking.user_email) {
      await enqueueNotification(
        {
          bookingId: booking.id,
          channel: 'email',
          recipient: booking.user_email,
          template: 'booking_changed',
          body: confirmBody,
        },
        client
      );
    }

    if (booking.user_sms_opt_in && booking.user_phone && booking.user_phone_verified_at) {
      await enqueueNotification(
        {
          bookingId: booking.id,
          channel: 'sms',
          recipient: booking.user_phone,
          template: 'booking_changed',
          body: confirmBody,
        },
        client
      );
    }

    await client.query('COMMIT');
    return {
      booking_id: booking.id,
      room_type_name: booking.room_type_name,
      room_number: booking.room_number,
      before: {
        arrival_time: booking.arrival_time,
        dog: booking.dog,
        note: booking.note,
        total_price: booking.total_price,
      },
      after,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  createPendingChange,
  previewPendingChange,
  confirmPendingChange,
};
