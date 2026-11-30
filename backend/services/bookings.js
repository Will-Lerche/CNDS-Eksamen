// Formål: forretningslogik og al SQL til værelser og bookinger (F10, F11).
// Prisen beregnes altid på serveren ud fra databasen – klienten sender aldrig en pris.
// Oprettelse, ændring og afbestilling kører i transaktioner (BEGIN/COMMIT/ROLLBACK),
// og tabellen booking_nights stopper dobbeltbooking med en UNIQUE-regel på (room_id, night).

const pool = require('../db/pool');
const { AppError } = require('../errors');
const { enqueueNotification } = require('./notifications');
const { isEncryptionConfigured, encryptText, generateDoorCode } = require('./crypto');

// Tillæg for hund pr. nat i DKK (matcher hotelviden i seed.sql).
const DOG_FEE_PER_NIGHT = 150;

// Lægger bookingbekræftelse i notifikationskøen på e-mail (altid) og som SMS,
// hvis gæsten har slået SMS til og har bekræftet sit telefonnummer (F12).
// Sker i samme transaktion som bookingen, så bookingen aldrig fejler pga. mail/SMS.
async function maybeEnqueueBookingSms(client, userId, bookingId, template, text) {
  const userRes = await client.query(
    'SELECT email, phone, phone_verified_at, sms_opt_in FROM users WHERE id = $1',
    [userId]
  );
  const user = userRes.rows[0];
  if (!user) return;

  if (user.email) {
    await enqueueNotification(
      { bookingId, channel: 'email', recipient: user.email, template, body: text },
      client
    );
  }

  if (user.sms_opt_in && user.phone && user.phone_verified_at) {
    await enqueueNotification(
      { bookingId, channel: 'sms', recipient: user.phone, template, body: text },
      client
    );
  }
}

// Bygger listen af individuelle nætter (YYYY-MM-DD) fra check_in og antal nætter.
function buildNightList(checkIn, nights) {
  const [year, month, day] = checkIn.split('-').map(Number);
  const start = Date.UTC(year, month - 1, day);
  const result = [];
  for (let i = 0; i < nights; i++) {
    const d = new Date(start + i * 24 * 60 * 60 * 1000);
    result.push(d.toISOString().slice(0, 10));
  }
  return result;
}

// Beregner den samlede pris på serveren i DKK.
function calculateTotalPrice(pricePerNight, nights, dog) {
  const perNight = pricePerNight + (dog ? DOG_FEE_PER_NIGHT : 0);
  return perNight * nights;
}

// Fælles SELECT til en booking med værelsesnummer og værelsestype.
// Datoer formateres med to_char, så tidszoner aldrig forskyder en kalenderdato.
const BOOKING_SELECT = `
  SELECT
    b.id,
    b.user_id,
    b.room_id,
    r.number AS room_number,
    rt.id AS room_type_id,
    rt.name AS room_type_name,
    rt.image_path AS room_image_path,
    rt.price_per_night,
    rt.dogs_allowed,
    rt.capacity,
    to_char(b.check_in, 'YYYY-MM-DD') AS check_in,
    to_char(b.check_out, 'YYYY-MM-DD') AS check_out,
    (b.check_out - b.check_in) AS nights,
    b.guests,
    b.arrival_time,
    b.dog,
    b.note,
    b.total_price,
    b.status,
    b.created_at,
    b.updated_at
  FROM bookings b
  JOIN rooms r ON r.id = b.room_id
  JOIN room_types rt ON rt.id = r.room_type_id
`;

// Henter alle værelsestyper. Hvis check_in og check_out er angivet, beregnes også
// antal ledige værelser og den samlede pris på serveren for perioden.
async function listAvailableRoomTypes({ check_in, check_out, nights, guests, dog }) {
  if (!check_in || !check_out) {
    const result = await pool.query(
      `SELECT
         rt.id, rt.name, rt.description, rt.image_path,
         rt.capacity, rt.size_sqm, rt.price_per_night, rt.dogs_allowed,
         COUNT(r.id)::int AS total_rooms
       FROM room_types rt
       LEFT JOIN rooms r ON r.room_type_id = rt.id
       GROUP BY rt.id
       ORDER BY rt.price_per_night ASC`
    );

    return {
      check_in: null,
      check_out: null,
      nights: null,
      dog_fee_per_night: DOG_FEE_PER_NIGHT,
      room_types: result.rows,
    };
  }

  const result = await pool.query(
    `SELECT
       rt.id, rt.name, rt.description, rt.image_path,
       rt.capacity, rt.size_sqm, rt.price_per_night, rt.dogs_allowed,
       COUNT(r.id)::int AS total_rooms,
       COUNT(r.id) FILTER (
         WHERE NOT EXISTS (
           SELECT 1
           FROM booking_nights bn
           WHERE bn.room_id = r.id
             AND bn.night >= $1::date
             AND bn.night < $2::date
         )
       )::int AS available_rooms
     FROM room_types rt
     LEFT JOIN rooms r ON r.room_type_id = rt.id
     GROUP BY rt.id
     ORDER BY rt.price_per_night ASC`,
    [check_in, check_out]
  );

  const roomTypes = result.rows.map((rt) => {
    const fitsGuests = guests === null || rt.capacity >= guests;
    const fitsDog = !dog || rt.dogs_allowed;
    const bookable = rt.available_rooms > 0 && fitsGuests && fitsDog;
    const totalPrice = calculateTotalPrice(rt.price_per_night, nights, dog && rt.dogs_allowed);

    return {
      ...rt,
      dog_fee_total: dog && rt.dogs_allowed ? DOG_FEE_PER_NIGHT * nights : 0,
      total_price: totalPrice,
      bookable,
    };
  });

  return {
    check_in,
    check_out,
    nights,
    dog_fee_per_night: DOG_FEE_PER_NIGHT,
    room_types: roomTypes,
  };
}

// Henter én booking for brugeren (bruges både internt i transaktioner og i GET /api/bookings/:id).
async function fetchUserBooking(clientOrPool, userId, bookingId) {
  const result = await clientOrPool.query(
    `${BOOKING_SELECT}
     WHERE b.id = $1 AND b.user_id = $2`,
    [bookingId, userId]
  );
  return result.rows[0] || null;
}

// Opretter en booking i én transaktion med idempotens og dobbeltbooking-beskyttelse.
// Samme Idempotency-Key to gange for samme bruger giver den eksisterende booking
// i stedet for at oprette to.
async function createBooking(userId, input) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Idempotens: har brugeren allerede oprettet en booking med denne nøgle?
    const existing = await client.query(
      'SELECT id FROM bookings WHERE user_id = $1 AND idempotency_key = $2',
      [userId, input.idempotency_key]
    );
    if (existing.rows.length > 0) {
      const booking = await fetchUserBooking(client, userId, existing.rows[0].id);
      await client.query('COMMIT');
      return { booking, created: false };
    }

    // 2. Slå værelsestypen op og tjek kapacitet og hunderegel.
    const rtResult = await client.query(
      'SELECT id, name, capacity, price_per_night, dogs_allowed FROM room_types WHERE id = $1',
      [input.room_type_id]
    );
    if (rtResult.rows.length === 0) {
      throw new AppError(404, 'Den valgte værelsestype findes ikke');
    }
    const roomType = rtResult.rows[0];

    if (input.guests > roomType.capacity) {
      throw new AppError(400, `${roomType.name} har højst plads til ${roomType.capacity} gæst(er)`);
    }
    if (input.dog && !roomType.dogs_allowed) {
      throw new AppError(400, `Hund er ikke tilladt på ${roomType.name.toLowerCase()}`);
    }

    // 3. Find ét ledigt værelse af typen i perioden. FOR UPDATE SKIP LOCKED sikrer,
    // at to samtidige bookinger ikke vælger det samme værelse.
    const roomResult = await client.query(
      `SELECT r.id
       FROM rooms r
       WHERE r.room_type_id = $1
         AND NOT EXISTS (
           SELECT 1
           FROM booking_nights bn
           WHERE bn.room_id = r.id
             AND bn.night >= $2::date
             AND bn.night < $3::date
         )
       ORDER BY r.number ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1`,
      [input.room_type_id, input.check_in, input.check_out]
    );

    if (roomResult.rows.length === 0) {
      throw new AppError(409, 'Der er desværre ingen ledige værelser af denne type i den valgte periode');
    }
    const roomId = roomResult.rows[0].id;

    // 4. Beregn totalprisen på serveren, generér evt. krypteret nøglebokskode (AES-256-GCM) og opret bookingen.
    const totalPrice = calculateTotalPrice(roomType.price_per_night, input.nights, input.dog);
    const doorCodeEncrypted = isEncryptionConfigured() ? encryptText(generateDoorCode()) : null;

    const insertResult = await client.query(
      `INSERT INTO bookings (
         user_id, room_id, check_in, check_out, guests,
         arrival_time, dog, note, total_price, status, idempotency_key, door_code_encrypted
       )
       VALUES ($1, $2, $3::date, $4::date, $5, $6, $7, $8, $9, 'confirmed', $10, $11)
       RETURNING id`,
      [
        userId,
        roomId,
        input.check_in,
        input.check_out,
        input.guests,
        input.arrival_time,
        input.dog,
        input.note,
        totalPrice,
        input.idempotency_key,
        doorCodeEncrypted,
      ]
    );
    const bookingId = insertResult.rows[0].id;

    // 5. Indsæt én række pr. nat i booking_nights (UNIQUE (room_id, night)).
    const nightsList = buildNightList(input.check_in, input.nights);
    await client.query(
      `INSERT INTO booking_nights (booking_id, room_id, night)
       SELECT $1, $2, unnest($3::date[])`,
      [bookingId, roomId, nightsList]
    );

    // 6. Log oprettelsen i booking_changes (grundlag for statistik, F13).
    await client.query(
      `INSERT INTO booking_changes (booking_id, change_type, old_values, new_values)
       VALUES ($1, 'created', NULL, $2::jsonb)`,
      [
        bookingId,
        JSON.stringify({
          room_id: roomId,
          check_in: input.check_in,
          check_out: input.check_out,
          guests: input.guests,
          arrival_time: input.arrival_time,
          dog: input.dog,
          note: input.note,
          total_price: totalPrice,
        }),
      ]
    );

    const booking = await fetchUserBooking(client, userId, bookingId);
    await maybeEnqueueBookingSms(
      client,
      userId,
      bookingId,
      'booking_created',
      `Tak for din booking hos QuietDesk Hotel (${booking.room_type_name}, ${booking.check_in} til ${booking.check_out}, ankomst kl. ${booking.arrival_time}, total ${booking.total_price.toLocaleString('da-DK')} kr.). Skriv gerne hertil, hvis du har spørgsmål.`
    );
    await client.query('COMMIT');
    return { booking, created: true };
  } catch (err) {
    await client.query('ROLLBACK');
    // 23505 kan opstå, hvis samme idempotency_key eller samme (room_id, night) rammer samtidig.
    if (err.code === '23505') {
      throw new AppError(409, 'Værelset blev netop booket af en anden, eller nøglen er allerede brugt');
    }
    throw err;
  } finally {
    client.release();
  }
}

// Henter alle bookinger for den indloggede gæst (aldrig andres – IDOR-beskyttelse).
async function listUserBookings(userId) {
  const result = await pool.query(
    `${BOOKING_SELECT}
     WHERE b.user_id = $1
     ORDER BY b.check_in DESC, b.created_at DESC`,
    [userId]
  );
  return result.rows;
}

// Henter én specifik booking, hvis den tilhører brugeren, ellers 404 (IDOR-beskyttelse).
async function getUserBooking(userId, bookingId) {
  const booking = await fetchUserBooking(pool, userId, bookingId);
  if (!booking) {
    throw new AppError(404, 'Bookingen findes ikke');
  }
  return booking;
}

// Ændrer ankomsttid, hund og/eller bemærkning på egen booking i én transaktion.
// Genberegner totalprisen på serveren, hvis hund tilføjes eller fjernes.
async function updateUserBooking(userId, bookingId, changes) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await fetchUserBooking(client, userId, bookingId);
    if (!existing) {
      throw new AppError(404, 'Bookingen findes ikke');
    }
    if (existing.status !== 'confirmed') {
      throw new AppError(409, 'En afbestilt booking kan ikke ændres');
    }

    const nextArrival = changes.arrival_time !== undefined ? changes.arrival_time : existing.arrival_time;
    const nextDog = changes.dog !== undefined ? changes.dog : existing.dog;
    const nextNote = changes.note !== undefined ? changes.note : existing.note;

    if (nextDog && !existing.dogs_allowed) {
      throw new AppError(400, `Hund er ikke tilladt på ${existing.room_type_name.toLowerCase()}`);
    }

    const nextTotalPrice = calculateTotalPrice(existing.price_per_night, existing.nights, nextDog);

    await client.query(
      `UPDATE bookings
       SET arrival_time = $1,
           dog = $2,
           note = $3,
           total_price = $4,
           updated_at = now()
       WHERE id = $5 AND user_id = $6`,
      [nextArrival, nextDog, nextNote, nextTotalPrice, bookingId, userId]
    );

    await client.query(
      `INSERT INTO booking_changes (booking_id, change_type, old_values, new_values)
       VALUES ($1, 'changed', $2::jsonb, $3::jsonb)`,
      [
        bookingId,
        JSON.stringify({
          arrival_time: existing.arrival_time,
          dog: existing.dog,
          note: existing.note,
          total_price: existing.total_price,
        }),
        JSON.stringify({
          arrival_time: nextArrival,
          dog: nextDog,
          note: nextNote,
          total_price: nextTotalPrice,
        }),
      ]
    );

    const updated = await fetchUserBooking(client, userId, bookingId);
    const changedParts = [];
    if (existing.arrival_time !== updated.arrival_time) {
      changedParts.push(`din forventede ankomsttid er ændret til kl. ${updated.arrival_time}`);
    }
    if (existing.dog !== updated.dog) {
      changedParts.push(updated.dog ? 'hund er tilføjet til bookingen' : 'hund er fjernet fra bookingen');
    }
    if ((existing.note || '') !== (updated.note || '')) {
      changedParts.push(updated.note ? `din bemærkning er opdateret til "${updated.note}"` : 'din bemærkning er fjernet');
    }
    if (existing.total_price !== updated.total_price) {
      changedParts.push(`den nye totalpris er ${updated.total_price.toLocaleString('da-DK')} kr.`);
    }
    const summaryText =
      changedParts.length > 1
        ? `${changedParts.slice(0, -1).join(', ')} og ${changedParts[changedParts.length - 1]}`
        : (changedParts[0] || 'din booking er opdateret');
    await maybeEnqueueBookingSms(
      client,
      userId,
      bookingId,
      'booking_changed',
      `Din booking hos QuietDesk Hotel er nu opdateret: ${summaryText}.`
    );
    await client.query('COMMIT');
    return updated;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Afbestiller egen booking: sætter status til 'cancelled', frigiver nætterne i
// booking_nights så værelset kan bookes igen, og logger i booking_changes.
async function cancelUserBooking(userId, bookingId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const existing = await fetchUserBooking(client, userId, bookingId);
    if (!existing) {
      throw new AppError(404, 'Bookingen findes ikke');
    }
    if (existing.status === 'cancelled') {
      await client.query('COMMIT');
      return existing;
    }

    await client.query(
      `UPDATE bookings
       SET status = 'cancelled', updated_at = now()
       WHERE id = $1 AND user_id = $2`,
      [bookingId, userId]
    );

    await client.query('DELETE FROM booking_nights WHERE booking_id = $1', [bookingId]);

    await client.query(
      `INSERT INTO booking_changes (booking_id, change_type, old_values, new_values)
       VALUES ($1, 'cancelled', $2::jsonb, $3::jsonb)`,
      [
        bookingId,
        JSON.stringify({ status: existing.status }),
        JSON.stringify({ status: 'cancelled' }),
      ]
    );

    const cancelled = await fetchUserBooking(client, userId, bookingId);
    await maybeEnqueueBookingSms(
      client,
      userId,
      bookingId,
      'booking_cancelled',
      `Din booking (${cancelled.check_in} til ${cancelled.check_out}) hos QuietDesk Hotel er nu afbestilt.`
    );
    await client.query('COMMIT');
    return cancelled;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  DOG_FEE_PER_NIGHT,
  listAvailableRoomTypes,
  createBooking,
  listUserBookings,
  getUserBooking,
  updateUserBooking,
  cancelUserBooking,
};
