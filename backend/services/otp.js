// Formål: engangskoder (OTP), som gæsten modtager på SMS eller e-mail for at
// bekræfte sin profil (F8). Selve koden gemmes aldrig i databasen og logges aldrig;
// der gemmes kun en HMAC-SHA256 af koden med den hemmelige nøgle OTP_SECRET.
// Sammenligning sker med crypto.timingSafeEqual for at forhindre timing-angreb.

const crypto = require('crypto');
const pool = require('../db/pool');
const { config } = require('../config');
const { AppError } = require('../errors');
const { enqueueNotification } = require('./notifications');

const OTP_LIFETIME_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

// Genererer en 6-cifret engangskode med en kryptografisk sikker tilfældighedskilde.
// Foranstillede nuller bevares (fx '004209').
function generateOneTimeCode() {
  const number = crypto.randomInt(0, 1000000);
  return number.toString().padStart(6, '0');
}

// Henter OTP_SECRET og stopper med en tydelig fejl, hvis den mangler eller er for kort.
function getOtpSecret() {
  if (!config.otpSecret || config.otpSecret.length < 32) {
    throw new Error('OTP_SECRET mangler eller er under 32 tegn i .env');
  }
  return config.otpSecret;
}

// Beregner HMAC-SHA256 (64 hex-tegn) af en 6-cifret kode med OTP_SECRET.
// Uden den hemmelige nøgle kan de 1 million mulige koder ikke prøves igennem,
// selv hvis databasen skulle lække.
function hashOtpCode(code) {
  return crypto.createHmac('sha256', getOtpSecret()).update(String(code)).digest('hex');
}

// Sammenligner to hex-hashes i konstant tid med crypto.timingSafeEqual.
function hashesMatch(hashA, hashB) {
  const bufA = Buffer.from(hashA, 'hex');
  const bufB = Buffer.from(hashB, 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

// Udsteder en 6-cifret engangskode til telefonbekræftelse ('verify_phone'),
// ugyldiggør tidligere ubrugte koder til samme bruger og formål, og lægger SMS'en
// i notifikationskøen til workeren. Koden logges aldrig.
async function issuePhoneVerificationOtp(userId) {
  const userRes = await pool.query(
    'SELECT id, phone, phone_verified_at FROM users WHERE id = $1',
    [userId]
  );
  const user = userRes.rows[0];
  if (!user) {
    throw new AppError(404, 'Brugeren findes ikke');
  }
  if (!user.phone) {
    throw new AppError(400, 'Du har ikke angivet et telefonnummer på din profil');
  }

  const code = generateOneTimeCode();
  const codeHash = hashOtpCode(code);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Ugyldiggør ældre ubrugte koder til samme formål (kun den nyeste kode må virke).
    await client.query(
      `UPDATE otp_codes
       SET used_at = now()
       WHERE user_id = $1 AND purpose = 'verify_phone' AND used_at IS NULL`,
      [userId]
    );

    await client.query(
      `INSERT INTO otp_codes (user_id, purpose, channel, code_hash, expires_at)
       VALUES ($1, 'verify_phone', 'sms', $2, now() + make_interval(mins => $3))`,
      [userId, codeHash, OTP_LIFETIME_MINUTES]
    );

    await enqueueNotification(
      {
        channel: 'sms',
        recipient: user.phone,
        template: 'otp_verify_phone',
        body: `Din bekræftelseskode til QuietDesk Hotel er: ${code}. Koden udløber om ${OTP_LIFETIME_MINUTES} minutter.`,
      },
      client
    );

    await client.query('COMMIT');
    return { expires_in_minutes: OTP_LIFETIME_MINUTES };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Verificerer en 6-cifret kode til telefonbekræftelse.
// Højst 5 forkerte forsøg pr. kode, udløb efter 10 min, og koden kan kun bruges én gang (nonce).
async function verifyPhoneOtp(userId, rawCode) {
  if (typeof rawCode !== 'string' || !/^[0-9]{6}$/.test(rawCode.trim())) {
    throw new AppError(400, 'Koden skal være præcis 6 cifre');
  }
  const code = rawCode.trim();
  const candidateHash = hashOtpCode(code);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const otpRes = await client.query(
      `SELECT id, code_hash, attempts
       FROM otp_codes
       WHERE user_id = $1
         AND purpose = 'verify_phone'
         AND used_at IS NULL
         AND expires_at > now()
       ORDER BY created_at DESC
       FOR UPDATE
       LIMIT 1`,
      [userId]
    );

    const record = otpRes.rows[0];
    if (!record) {
      throw new AppError(400, 'Ingen gyldig kode fundet. Bed om en ny kode');
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      throw new AppError(400, 'For mange forkerte forsøg. Bed om en ny kode');
    }

    if (!hashesMatch(candidateHash, record.code_hash)) {
      const nextAttempts = record.attempts + 1;
      await client.query(
        `UPDATE otp_codes
         SET attempts = $1,
             used_at = CASE WHEN $1 >= $2 THEN now() ELSE used_at END
         WHERE id = $3`,
        [nextAttempts, MAX_OTP_ATTEMPTS, record.id]
      );
      await client.query('COMMIT');
      throw new AppError(400, 'Forkert kode. Prøv igen');
    }

    // Gyldig kode: markér koden som brugt (nonce) og bekræft brugerens telefonnummer.
    await client.query('UPDATE otp_codes SET used_at = now() WHERE id = $1', [record.id]);
    const userRes = await client.query(
      `UPDATE users
       SET phone_verified_at = now()
       WHERE id = $1
       RETURNING id, role, name, email, phone, email_verified_at, phone_verified_at, sms_opt_in, created_at`,
      [userId]
    );

    await client.query('COMMIT');
    return userRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Udsteder en 6-cifret engangskode til e-mailbekræftelse ('verify_email'),
// ugyldiggør tidligere ubrugte koder til samme bruger og formål, og lægger e-mailen
// i notifikationskøen til workeren. Koden logges aldrig.
async function issueEmailVerificationOtp(userId) {
  const userRes = await pool.query(
    'SELECT id, email, email_verified_at FROM users WHERE id = $1',
    [userId]
  );
  const user = userRes.rows[0];
  if (!user) {
    throw new AppError(404, 'Brugeren findes ikke');
  }

  const code = generateOneTimeCode();
  const codeHash = hashOtpCode(code);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `UPDATE otp_codes
       SET used_at = now()
       WHERE user_id = $1 AND purpose = 'verify_email' AND used_at IS NULL`,
      [userId]
    );

    await client.query(
      `INSERT INTO otp_codes (user_id, purpose, channel, code_hash, expires_at)
       VALUES ($1, 'verify_email', 'email', $2, now() + make_interval(mins => $3))`,
      [userId, codeHash, OTP_LIFETIME_MINUTES]
    );

    await enqueueNotification(
      {
        channel: 'email',
        recipient: user.email,
        template: 'otp_verify_email',
        body: `Hej!\n\nDin 6-cifrede bekræftelseskode til QuietDesk Hotel er: ${code}\n\nKoden udløber om ${OTP_LIFETIME_MINUTES} minutter.\n\nVenlig hilsen\nQuietDesk Hotel`,
      },
      client
    );

    await client.query('COMMIT');
    return { expires_in_minutes: OTP_LIFETIME_MINUTES };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Verificerer en 6-cifret kode til e-mailbekræftelse ('verify_email').
// Højst 5 forkerte forsøg pr. kode, udløb efter 10 min, og koden kan kun bruges én gang (nonce).
async function verifyEmailOtp(userId, rawCode) {
  if (typeof rawCode !== 'string' || !/^[0-9]{6}$/.test(rawCode.trim())) {
    throw new AppError(400, 'Koden skal være præcis 6 cifre');
  }
  const candidateHash = hashOtpCode(rawCode.trim());

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const otpRes = await client.query(
      `SELECT id, code_hash, attempts
       FROM otp_codes
       WHERE user_id = $1
         AND purpose = 'verify_email'
         AND used_at IS NULL
         AND expires_at > now()
       ORDER BY created_at DESC
       FOR UPDATE
       LIMIT 1`,
      [userId]
    );

    const record = otpRes.rows[0];
    if (!record) {
      throw new AppError(400, 'Ingen gyldig kode fundet. Bed om en ny kode');
    }

    if (record.attempts >= MAX_OTP_ATTEMPTS) {
      throw new AppError(400, 'For mange forkerte forsøg. Bed om en ny kode');
    }

    if (!hashesMatch(candidateHash, record.code_hash)) {
      const nextAttempts = record.attempts + 1;
      await client.query(
        `UPDATE otp_codes
         SET attempts = $1,
             used_at = CASE WHEN $1 >= $2 THEN now() ELSE used_at END
         WHERE id = $3`,
        [nextAttempts, MAX_OTP_ATTEMPTS, record.id]
      );
      await client.query('COMMIT');
      throw new AppError(400, 'Forkert kode. Prøv igen');
    }

    await client.query('UPDATE otp_codes SET used_at = now() WHERE id = $1', [record.id]);
    const userRes = await client.query(
      `UPDATE users
       SET email_verified_at = now()
       WHERE id = $1
       RETURNING id, role, name, email, phone, email_verified_at, phone_verified_at, sms_opt_in, created_at`,
      [userId]
    );

    await client.query('COMMIT');
    return userRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  generateOneTimeCode,
  hashOtpCode,
  issuePhoneVerificationOtp,
  verifyPhoneOtp,
  issueEmailVerificationOtp,
  verifyEmailOtp,
};
