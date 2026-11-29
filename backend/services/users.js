// Formål: brugerhåndtering og al SQL mod tabellen users.
// Kender ikke req og res – ruterne håndterer HTTP, og denne fil håndterer
// forretningslogik og parametriserede databaseforespørgsler (SQL injection-beskyttelse).
// password_hash returneres aldrig ud af funktionerne her.

const pool = require('../db/pool');
const { AppError } = require('../errors');
const { hashPassword, verifyPassword } = require('./passwords');

// Felter, der må sendes til klienten (aldrig password_hash).
const PUBLIC_USER_COLUMNS = `
  id, role, name, email, phone,
  email_verified_at, phone_verified_at, sms_opt_in, created_at
`;

// Opretter en ny gæsteprofil. Rollen er altid 'guest' og kan ikke vælges af klienten.
// Passwordet hashes asynkront med bcrypt (med salt), før det gemmes i databasen.
async function createGuestUser({ name, email, phone, password, sms_opt_in }) {
  const passwordHash = await hashPassword(password);

  try {
    const result = await pool.query(
      `INSERT INTO users (role, name, email, phone, sms_opt_in, password_hash)
       VALUES ('guest', $1, $2, $3, $4, $5)
       RETURNING ${PUBLIC_USER_COLUMNS}`,
      [name, email, phone, sms_opt_in, passwordHash]
    );
    return result.rows[0];
  } catch (err) {
    // PostgreSQL-fejlkode 23505 betyder brud på UNIQUE-reglen på users.email.
    if (err.code === '23505') {
      throw new AppError(409, 'Der findes allerede en profil med den e-mailadresse');
    }
    throw err;
  }
}

// Opretter en personalebruger. Bruges kun af det manuelle script createStaff.js
// på serveren – der er ingen offentlig route til at oprette personale.
async function createStaffUser({ name, email, password }) {
  const passwordHash = await hashPassword(password);

  try {
    const result = await pool.query(
      `INSERT INTO users (role, name, email, sms_opt_in, password_hash)
       VALUES ('staff', $1, $2, false, $3)
       RETURNING ${PUBLIC_USER_COLUMNS}`,
      [name, email, passwordHash]
    );
    return result.rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(409, 'Der findes allerede en bruger med den e-mailadresse');
    }
    throw err;
  }
}

// Tjekker e-mail og password ved login for en bestemt rolle ('guest' eller 'staff').
// Svarer med samme fejlbesked (401), uanset om e-mailen ikke findes, rollen er forkert
// eller passwordet er forkert. Ved ukendt e-mail kører verifyPassword alligevel mod en
// dummy-hash, så svartiden ikke afslører, om e-mailen findes (timing-angreb).
async function authenticateUser(email, password, expectedRole) {
  const result = await pool.query(
    `SELECT ${PUBLIC_USER_COLUMNS}, password_hash
     FROM users
     WHERE email = $1`,
    [email]
  );

  const user = result.rows[0] || null;
  const passwordMatches = await verifyPassword(password, user ? user.password_hash : null);

  if (!user || !passwordMatches || user.role !== expectedRole) {
    throw new AppError(401, 'Forkert e-mail eller password');
  }

  // Fjern password_hash, før brugerobjektet gives tilbage til routen.
  const { password_hash: _ignored, ...publicUser } = user;
  return publicUser;
}

// Henter en brugers offentlige profil ud fra id (uden password_hash).
async function findUserById(userId) {
  const result = await pool.query(
    `SELECT ${PUBLIC_USER_COLUMNS}
     FROM users
     WHERE id = $1`,
    [userId]
  );
  return result.rows[0] || null;
}

// Opdaterer tilladte felter på brugerens egen profil (name, phone, sms_opt_in).
// Hvis telefonnummeret ændres, nulstilles phone_verified_at, så det nye nummer
// skal bekræftes igen med en engangskode (F8).
async function updateUserProfile(userId, changes) {
  const existing = await findUserById(userId);
  if (!existing) {
    throw new AppError(404, 'Brugeren findes ikke');
  }

  const nextName = changes.name !== undefined ? changes.name : existing.name;
  const nextPhone = changes.phone !== undefined ? changes.phone : existing.phone;
  const nextSmsOptIn = changes.sms_opt_in !== undefined ? changes.sms_opt_in : existing.sms_opt_in;
  const phoneChanged = changes.phone !== undefined && changes.phone !== existing.phone;

  const result = await pool.query(
    `UPDATE users
     SET name = $1,
         phone = $2,
         sms_opt_in = $3,
         phone_verified_at = CASE WHEN $4 THEN NULL ELSE phone_verified_at END
     WHERE id = $5
     RETURNING ${PUBLIC_USER_COLUMNS}`,
    [nextName, nextPhone, nextSmsOptIn, phoneChanged, userId]
  );
  return result.rows[0];
}

module.exports = {
  createGuestUser,
  createStaffUser,
  authenticateUser,
  findUserById,
  updateUserProfile,
};
