// Formål: Live Desk web-chat med instant AI-svar på hotellets hjemmeside.
// Sikkerhed:
// - Ligger under /api/chat og er derfor beskyttet af checkOrigin (CSRF) og chatLimiter.
// - Tjekker valgfrit gæstens __Host-guest-cookie mod sessions-tabellen.
// - Er gæsten IKKE logget ind, får AI'en ingen booking og svarer kun på generelle spørgsmål.
// - Er gæsten logget ind, får AI'en gæstens aktive booking (inkl. dekrypteret nøglebokskode)
//   og kan foreslå ændringer, som stadig kræver klik på et 128-bit bekræftelseslink (F16).

const express = require('express');
const pool = require('../db/pool');
const { AppError } = require('../errors');
const { readSessionCookie } = require('../cookies');
const { verifySessionToken, findActiveSession } = require('../services/sessions');
const { answerGuest } = require('../services/ai');
const { createPendingChange } = require('../services/pendingChanges');
const { isEncryptionConfigured, decryptText } = require('../services/crypto');
const { chatLimiter } = require('../middleware/rateLimits');

const router = express.Router();

const MAX_HISTORY_MESSAGES = 12;
const MAX_MESSAGE_LENGTH = 600;

// Forsøger at læse og verificere en aktiv gæstesession uden at afvise uindloggede gæster.
async function resolveOptionalGuestId(req) {
  const token = readSessionCookie(req, 'guest');
  if (!token) return null;
  try {
    const tokenData = verifySessionToken(token);
    if (tokenData.role !== 'guest') return null;
    const active = await findActiveSession(tokenData.sessionId);
    if (!active || active.userId !== tokenData.userId || active.role !== 'guest') {
      return null;
    }
    return active.userId;
  } catch (_) {
    return null;
  }
}

// Henter den indloggede gæsts seneste bekræftede booking (kun for sessionens egen user_id).
async function findActiveBookingForUser(userId) {
  const res = await pool.query(
    `SELECT
       b.id,
       to_char(b.check_in, 'YYYY-MM-DD') AS check_in,
       to_char(b.check_out, 'YYYY-MM-DD') AS check_out,
       b.guests,
       b.arrival_time,
       b.dog,
       b.note,
       b.total_price,
       b.status,
       b.door_code_encrypted
     FROM bookings b
     WHERE b.user_id = $1 AND b.status = 'confirmed'
     ORDER BY b.check_in ASC
     LIMIT 1`,
    [userId]
  );
  const row = res.rows[0];
  if (!row) return null;

  let doorCode = null;
  if (row.door_code_encrypted && isEncryptionConfigured()) {
    try {
      doorCode = decryptText(row.door_code_encrypted);
    } catch (_) {
      doorCode = null;
    }
  }
  const { door_code_encrypted: _enc, ...fields } = row;
  return { ...fields, id: Number(row.id), door_code: doorCode };
}

// Validerer samtalehistorikken fra browseren (kun 'guest' og 'ai', maks 12 beskeder).
function validateChatHistory(rawMessages) {
  if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
    throw new AppError(400, 'Send mindst én besked');
  }
  const trimmed = rawMessages.slice(-MAX_HISTORY_MESSAGES);
  const cleaned = [];

  for (const msg of trimmed) {
    if (!msg || (msg.sender !== 'guest' && msg.sender !== 'ai') || typeof msg.text !== 'string') {
      throw new AppError(400, 'Ugyldigt beskedformat i chatten');
    }
    const text = msg.text.trim();
    if (text.length === 0 || text.length > MAX_MESSAGE_LENGTH) {
      throw new AppError(400, `Beskeden skal være mellem 1 og ${MAX_MESSAGE_LENGTH} tegn`);
    }
    cleaned.push({ sender: msg.sender, text });
  }

  if (cleaned[cleaned.length - 1].sender !== 'guest') {
    throw new AppError(400, 'Den seneste besked skal være fra gæsten');
  }
  return cleaned;
}

// POST /api/chat – instant svar fra hotellets AI-assistent.
router.post('/', chatLimiter, async (req, res, next) => {
  try {
    const history = validateChatHistory(req.body && req.body.messages);
    const guestId = await resolveOptionalGuestId(req);
    const booking = guestId ? await findActiveBookingForUser(guestId) : null;

    const aiResult = await answerGuest(history, {
      clarificationAllowed: true,
      booking: booking || undefined,
    });

    let reply = aiResult.reply;
    let outcome = aiResult.outcome;
    let confirmUrl = null;

    if (aiResult.outcome === 'propose_change' && aiResult.change && booking) {
      try {
        const { booking_id: _bId, ...proposedFields } = aiResult.change;
        const pending = await createPendingChange(booking.id, null, proposedFields);
        confirmUrl = pending.link;
      } catch (err) {
        reply = `Jeg kunne desværre ikke klargøre ændringen: ${err.message}.`;
        outcome = 'handover';
      }
    }

    res.set('Cache-Control', 'no-store');
    res.status(200).json({
      reply,
      outcome,
      ai_ms: aiResult.ai_ms,
      logged_in: Boolean(guestId),
      has_booking: Boolean(booking),
      confirm_url: confirmUrl,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
