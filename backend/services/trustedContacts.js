// Formål: håndtering af betroede kontaktoplysninger (fx medrejsendes telefonnummer)
// på en booking (F17). Hver betroet kontakt bekræftes med en 6-cifret engangskode
// sendt til selve den betroede telefon, hvilket beviser ejerskab. Når kontakten er
// bekræftet, har den samme rettigheder i SMS-samtaler som gæstens egen (F3, F16).

const crypto = require('crypto');
const pool = require('../db/pool');
const { AppError } = require('../errors');
const { generateOneTimeCode, hashOtpCode, assertOtpRecipientLimit } = require('./otp');
const { enqueueNotification } = require('./notifications');

const PHONE_PATTERN = /^\+[1-9][0-9]{7,14}$/;
const OTP_LIFETIME_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

function hashesMatch(hashA, hashB) {
  const bufA = Buffer.from(hashA, 'hex');
  const bufB = Buffer.from(hashB, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Sikrer, at bookingen tilhører den indloggede gæst (IDOR-beskyttelse -> 404).
async function assertBookingOwner(clientOrPool, userId, bookingId) {
  const res = await clientOrPool.query(
    'SELECT id, status FROM bookings WHERE id = $1 AND user_id = $2',
    [bookingId, userId]
  );
  if (res.rows.length === 0) {
    throw new AppError(404, 'Bookingen findes ikke');
  }
  return res.rows[0];
}

// Henter alle betroede kontaktoplysninger på gæstens egen booking.
async function listTrustedContacts(userId, bookingId) {
  await assertBookingOwner(pool, userId, bookingId);
  const res = await pool.query(
    `SELECT id, booking_id, channel, contact, verified_at, created_at
     FROM trusted_contacts
     WHERE booking_id = $1
     ORDER BY created_at ASC`,
    [bookingId]
  );
  return res.rows;
}

// Tilføjer et betroet telefonnummer på en booking og sender en 6-cifret SMS-kode
// til selve det betroede nummer gennem notifikationskøen.
async function addTrustedPhoneContact(userId, bookingId, rawPhone) {
  if (typeof rawPhone !== 'string') {
    throw new AppError(400, 'Telefonnummer skal være tekst');
  }
  const phone = rawPhone.replace(/\s/g, '');
  if (!PHONE_PATTERN.test(phone)) {
    throw new AppError(400, 'Telefonnummer skal skrives med landekode, fx +4512345678');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const booking = await assertBookingOwner(client, userId, bookingId);
    if (booking.status !== 'confirmed') {
      throw new AppError(409, 'Der kan ikke tilføjes kontakter til en afbestilt booking');
    }

    let contactRow;
    try {
      const insertRes = await client.query(
        `INSERT INTO trusted_contacts (booking_id, channel, contact)
         VALUES ($1, 'sms', $2)
         RETURNING id, booking_id, channel, contact, verified_at, created_at`,
        [bookingId, phone]
      );
      contactRow = insertRes.rows[0];
    } catch (err) {
      if (err.code === '23505') {
        throw new AppError(409, 'Dette telefonnummer er allerede tilføjet til bookingen');
      }
      throw err;
    }

    // Grænse pr. modtager: det betroede nummer kan ikke bombes med koder fra
    // mange bookinger eller profiler (se assertOtpRecipientLimit i otp.js).
    await assertOtpRecipientLimit(client, 'sms', phone);

    const code = generateOneTimeCode();
    const codeHash = hashOtpCode(code);

    await client.query(
      `INSERT INTO otp_codes (user_id, purpose, channel, code_hash, expires_at, target_id)
       VALUES ($1, 'verify_trusted_contact', 'sms', $2, now() + make_interval(mins => $3), $4)`,
      [userId, codeHash, OTP_LIFETIME_MINUTES, contactRow.id]
    );

    await enqueueNotification(
      {
        bookingId,
        channel: 'sms',
        recipient: phone,
        template: 'otp_verify_phone',
        body: `Du er blevet tilføjet som betroet kontakt på en booking hos QuietDesk Hotel. Din bekræftelseskode er: ${code} (gyldig i ${OTP_LIFETIME_MINUTES} min.).`,
      },
      client
    );

    await client.query('COMMIT');
    return contactRow;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Verificerer en betroet kontaktoplysning med den 6-cifrede kode (timingSafeEqual, maks 5 forsøg).
async function verifyTrustedContact(userId, bookingId, contactId, rawCode) {
  if (typeof rawCode !== 'string' || !/^[0-9]{6}$/.test(rawCode.trim())) {
    throw new AppError(400, 'Koden skal være præcis 6 cifre');
  }
  const codeHash = hashOtpCode(rawCode.trim());

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await assertBookingOwner(client, userId, bookingId);

    const contactRes = await client.query(
      'SELECT id, verified_at FROM trusted_contacts WHERE id = $1 AND booking_id = $2 FOR UPDATE',
      [contactId, bookingId]
    );
    if (contactRes.rows.length === 0) {
      throw new AppError(404, 'Kontaktoplysningen findes ikke');
    }

    const otpRes = await client.query(
      `SELECT id, code_hash, attempts
       FROM otp_codes
       WHERE user_id = $1
         AND purpose = 'verify_trusted_contact'
         AND target_id = $2
         AND used_at IS NULL
         AND expires_at > now()
       ORDER BY created_at DESC
       FOR UPDATE
       LIMIT 1`,
      [userId, contactId]
    );
    const otp = otpRes.rows[0];
    if (!otp) {
      throw new AppError(400, 'Ingen gyldig kode fundet. Slet og tilføj nummeret igen');
    }
    if (otp.attempts >= MAX_OTP_ATTEMPTS) {
      throw new AppError(400, 'For mange forkerte forsøg');
    }

    if (!hashesMatch(codeHash, otp.code_hash)) {
      const nextAttempts = otp.attempts + 1;
      await client.query(
        `UPDATE otp_codes
         SET attempts = $1, used_at = CASE WHEN $1 >= $2 THEN now() ELSE used_at END
         WHERE id = $3`,
        [nextAttempts, MAX_OTP_ATTEMPTS, otp.id]
      );
      await client.query('COMMIT');
      throw new AppError(400, 'Forkert kode. Prøv igen');
    }

    await client.query('UPDATE otp_codes SET used_at = now() WHERE id = $1', [otp.id]);
    const updated = await client.query(
      `UPDATE trusted_contacts
       SET verified_at = now()
       WHERE id = $1
       RETURNING id, booking_id, channel, contact, verified_at, created_at`,
      [contactId]
    );

    await client.query('COMMIT');
    return updated.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Fjerner en betroet kontakt fra gæstens egen booking.
async function removeTrustedContact(userId, bookingId, contactId) {
  await assertBookingOwner(pool, userId, bookingId);
  const res = await pool.query(
    'DELETE FROM trusted_contacts WHERE id = $1 AND booking_id = $2 RETURNING id',
    [contactId, bookingId]
  );
  if (res.rows.length === 0) {
    throw new AppError(404, 'Kontaktoplysningen findes ikke');
  }
}

module.exports = {
  listTrustedContacts,
  addTrustedPhoneContact,
  verifyTrustedContact,
  removeTrustedContact,
};
