// Formål: forretningslogik og al SQL for gæstesamtaler, AI-behandling,
// admin-indbakke, overtagelse, personalesvar, statistik, AI-log og hotelviden.
// Kender ikke req og res – ruterne og workeren kalder funktionerne herfra.

const crypto = require('crypto');
const pool = require('../db/pool');
const { config } = require('../config');
const { AppError } = require('../errors');
const { answerGuest } = require('./ai');
const { enqueueNotification } = require('./notifications');
const { createPendingChange } = require('./pendingChanges');
const { isEncryptionConfigured, decryptText } = require('./crypto');

// Denial of wallet: hver indgående besked koster et kald til Mistral og et svar
// via Twilio eller Mailgun. Højst så mange beskeder pr. afsender pr. time får et
// AI-svar. Beskeder over grænsen gemmes stadig, men gives videre til personalet.
const MAX_AI_REPLIES_PER_SENDER_PER_HOUR = 30;

// Gemmer en indgående besked fra Twilio eller Mailgun i databasen (idempotent).
// Hvis samme (channel, external_id) allerede findes, oprettes der ingen dublet.
// Returnerer { conversation, message, duplicate }.
async function recordInboundMessage({ channel, contact, text, externalId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Idempotens: har vi allerede modtaget dette MessageSid?
    if (externalId) {
      const dup = await client.query(
        'SELECT id, conversation_id FROM messages WHERE channel = $1 AND external_id = $2',
        [channel, externalId]
      );
      if (dup.rows.length > 0) {
        await client.query('COMMIT');
        return {
          conversation: { id: dup.rows[0].conversation_id },
          message: { id: dup.rows[0].id },
          duplicate: true,
        };
      }
    }

    // 2. Find evt. en eksisterende, ikke-lukket samtale for denne kanal og kontakt.
    let convResult = await client.query(
      `SELECT *
       FROM conversations
       WHERE channel = $1 AND contact = $2 AND status <> 'closed'
       ORDER BY updated_at DESC
       LIMIT 1`,
      [channel, contact]
    );

    let conversation = convResult.rows[0];
    if (!conversation) {
      // Prøv at koble samtalen til en bruger, hvis kontaktoplysningen er bekræftet (F3).
      const userColumn = channel === 'sms' ? 'phone' : 'email';
      const verifiedColumn = channel === 'sms' ? 'phone_verified_at' : 'email_verified_at';
      const userRes = await client.query(
        `SELECT id FROM users WHERE ${userColumn} = $1 AND ${verifiedColumn} IS NOT NULL LIMIT 1`,
        [contact]
      );
      const userId = userRes.rows[0] ? userRes.rows[0].id : null;

      const created = await client.query(
        `INSERT INTO conversations (user_id, channel, contact, status, summary)
         VALUES ($1, $2, $3, 'ai', $4)
         RETURNING *`,
        [userId, channel, contact, text.slice(0, 140)]
      );
      conversation = created.rows[0];
    } else {
      await client.query(
        'UPDATE conversations SET updated_at = now() WHERE id = $1',
        [conversation.id]
      );
    }

    // 3. Gem den indgående gæstebesked.
    const msgRes = await client.query(
      `INSERT INTO messages (conversation_id, channel, direction, sender, text, external_id, delivery_status)
       VALUES ($1, $2, 'inbound', 'guest', $3, $4, 'received')
       RETURNING *`,
      [conversation.id, channel, text, externalId || null]
    );

    await client.query('COMMIT');
    return { conversation, message: msgRes.rows[0], duplicate: false };
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return { conversation: null, message: null, duplicate: true };
    }
    throw err;
  } finally {
    client.release();
  }
}

// Finder den seneste aktive booking for en afsender, KUN hvis afsenderens telefon
// eller e-mail er bekræftet på brugerprofilen eller i trusted_contacts (F3, F17).
async function findVerifiedBookingForContact(channel, contact) {
  const userColumn = channel === 'sms' ? 'u.phone' : 'u.email';
  const verifiedColumn = channel === 'sms' ? 'u.phone_verified_at' : 'u.email_verified_at';

  const result = await pool.query(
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
     JOIN users u ON u.id = b.user_id
     WHERE b.status = 'confirmed'
       AND (
         (${userColumn} = $1 AND ${verifiedColumn} IS NOT NULL)
         OR EXISTS (
           SELECT 1
           FROM trusted_contacts tc
           WHERE tc.booking_id = b.id
             AND tc.channel = $2
             AND tc.contact = $1
             AND tc.verified_at IS NOT NULL
         )
       )
     ORDER BY b.check_in ASC
     LIMIT 1`,
    [contact, channel]
  );

  const row = result.rows[0];
  if (!row) {
    return null;
  }
  // PostgreSQL bigint returneres som tekststreng af pg-driveren, men services/ai.js
  // kræver et JavaScript-heltal som booking.id. Dørkoden dekrypteres kun her til
  // en bekræftet kontaktoplysning (F3 + AES-256-GCM).
  let doorCode = null;
  if (row.door_code_encrypted && isEncryptionConfigured()) {
    try {
      doorCode = decryptText(row.door_code_encrypted);
    } catch (err) {
      console.error('Kunne ikke dekryptere dørkode:', err.message);
    }
  }
  const { door_code_encrypted: _enc, ...bookingFields } = row;
  return { ...bookingFields, id: Number(row.id), door_code: doorCode };
}

// Finder næste ubehandlede indgående gæstebesked på en samtale, hvor personalet
// endnu ikke aktivt har overtaget ('ai' eller 'waiting'). Så kan gæsten stadig
// chatte videre med AI'en, selvom en tidligere besked venter på opfølgning fra personalet.
async function findNextUnprocessedGuestMessage() {
  const result = await pool.query(
    `SELECT m.id AS message_id, m.conversation_id, m.channel, c.contact
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     LEFT JOIN ai_actions a ON a.message_id = m.id
     WHERE m.direction = 'inbound'
       AND m.sender = 'guest'
       AND c.status IN ('ai', 'waiting')
       AND a.id IS NULL
     ORDER BY m.created_at ASC
     LIMIT 1`
  );
  return result.rows[0] || null;
}

// Tæller, hvor mange beskeder afsenderen (kanal + telefonnummer eller e-mail) har
// sendt den seneste time på tværs af alle sine samtaler. Tælleren ligger i
// PostgreSQL, så den er den samme, uanset hvilken Node-instans der modtog webhooken.
async function countGuestMessagesLastHour(channel, contact) {
  const result = await pool.query(
    `SELECT COUNT(*)::int AS count
     FROM messages m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE c.channel = $1
       AND c.contact = $2
       AND m.direction = 'inbound'
       AND m.sender = 'guest'
       AND m.created_at > now() - interval '1 hour'`,
    [channel, contact]
  );
  return result.rows[0].count;
}

// Giver en besked over grænsen videre til personalet uden at kalde AI'en
// (denial of wallet). Der sendes heller ikke noget svar, fordi hver SMS koster
// penge. Handlingen logges i ai_actions med ai_ms = 0, så workeren ikke tager
// beskeden igen, og så den kan ses i AI-loggen.
async function handOverWithoutAi(conversation, messageId, startedAt, correlationId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO ai_actions (
         conversation_id, message_id, knowledge_ids, outcome, ai_ms, total_ms, correlation_id
       )
       VALUES ($1, $2, '{}', 'handover', 0, $3, $4)
       ON CONFLICT (message_id) DO NOTHING`,
      [conversation.id, messageId, Date.now() - startedAt, correlationId]
    );
    await client.query(
      `UPDATE conversations SET status = 'waiting', updated_at = now() WHERE id = $1`,
      [conversation.id]
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  return {
    outcome: 'handover',
    nextStatus: 'waiting',
    correlationId,
    totalMs: Date.now() - startedAt,
    rateLimited: true,
  };
}

// Behandler én indgående gæstebesked med AI'en (services/ai.js), gemmer svaret,
// logger i ai_actions og lægger svaret i notifikationskøen til workeren.
async function processInboundMessageWithAi(conversationId, messageId) {
  const startedAt = Date.now();
  const correlationId = crypto.randomBytes(8).toString('hex');

  const convRes = await pool.query('SELECT * FROM conversations WHERE id = $1', [conversationId]);
  const conversation = convRes.rows[0];
  if (!conversation || !['ai', 'waiting'].includes(conversation.status)) {
    return null;
  }

  // Denial of wallet: er afsenderen over grænsen, kaldes Mistral ikke.
  const messagesLastHour = await countGuestMessagesLastHour(conversation.channel, conversation.contact);
  if (messagesLastHour > MAX_AI_REPLIES_PER_SENDER_PER_HOUR) {
    return handOverWithoutAi(conversation, messageId, startedAt, correlationId);
  }

  // Hent hele samtalehistorikken i kronologisk orden.
  const historyRes = await pool.query(
    `SELECT sender, text
     FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC, id ASC`,
    [conversationId]
  );
  const history = historyRes.rows;

  // Tjek om AI'en allerede har stillet ét afklarende spørgsmål i denne samtale (F2).
  const clarifyRes = await pool.query(
    `SELECT 1 FROM ai_actions WHERE conversation_id = $1 AND outcome = 'clarify' LIMIT 1`,
    [conversationId]
  );
  const clarificationAllowed = clarifyRes.rows.length === 0;

  // Find evt. bekræftet booking (F3). Ukendte afsendere får ingen bookingdata med.
  const booking = await findVerifiedBookingForContact(conversation.channel, conversation.contact);

  const aiResult = await answerGuest(history, {
    clarificationAllowed,
    booking: booking || undefined,
  });

  // Hvis AI'en foreslår en ændring på en bekræftet booking (F16), opretter serveren
  // et engangstoken i pending_changes og sætter bekræftelseslinket på svaret.
  // AI'en må aldrig selv skrive links eller ændre databasen.
  let finalReply = aiResult.reply;
  let finalOutcome = aiResult.outcome;
  if (aiResult.outcome === 'propose_change' && aiResult.change && booking) {
    try {
      const { booking_id: _bId, ...proposedFields } = aiResult.change;
      const pending = await createPendingChange(booking.id, conversationId, proposedFields);
      finalReply = `${aiResult.reply}\n\nSe og bekræft ændringen her (gyldigt i ${pending.expires_in_minutes} min.): ${pending.link}`;
    } catch (err) {
      // Fx hvis gæsten beder om hund på et enkeltværelse, hvor hund ikke er tilladt.
      finalReply = `Jeg kunne desværre ikke klargøre ændringen: ${err.message}. En medarbejder kigger på din besked.`;
      finalOutcome = 'handover';
    }
  }

  const totalMs = Date.now() - startedAt;
  // Hvis samtalen allerede venter på personalet, beholder vi status 'waiting',
  // så personalet stadig ser den i indbakken, indtil en medarbejder svarer.
  const nextStatus =
    finalOutcome === 'handover' || conversation.status === 'waiting' ? 'waiting' : 'ai';

  const lastGuestMsg = [...history].reverse().find((m) => m.sender === 'guest');
  const summaryText = lastGuestMsg ? lastGuestMsg.text.slice(0, 180) : conversation.summary;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Gem AI'ens udgående svar i messages.
    const replyRes = await client.query(
      `INSERT INTO messages (conversation_id, channel, direction, sender, text, delivery_status)
       VALUES ($1, $2, 'outbound', 'ai', $3, 'queued')
       RETURNING id`,
      [conversationId, conversation.channel, finalReply]
    );
    const replyMessageId = replyRes.rows[0].id;

    // 2. Log AI-handlingen i ai_actions (F13 – grundlag for AI-log og svartider).
    await client.query(
      `INSERT INTO ai_actions (
         conversation_id, message_id, knowledge_ids, outcome, ai_ms, total_ms, correlation_id
       )
       VALUES ($1, $2, $3::int[], $4, $5, $6, $7)
       ON CONFLICT (message_id) DO NOTHING`,
      [
        conversationId,
        messageId,
        aiResult.knowledge_ids || [],
        finalOutcome,
        aiResult.ai_ms || 0,
        totalMs,
        correlationId,
      ]
    );

    // 3. Opdater samtalens status ('waiting' ved overdragelse til personalet) og resumé.
    await client.query(
      `UPDATE conversations
       SET status = $1,
           summary = $2,
           updated_at = now()
       WHERE id = $3`,
      [nextStatus, summaryText, conversationId]
    );

    // 4. Læg svaret i notifikationskøen – modtageren bestemmes altid af serveren (conversation.contact).
    await enqueueNotification(
      {
        conversationId,
        messageId: replyMessageId,
        channel: conversation.channel,
        recipient: conversation.contact,
        template: `ai_${finalOutcome}`,
        body: finalReply,
      },
      client
    );

    // 5. F6: Ved overdragelse uden for receptionens åbningstid (kl. 22-07 dansk tid)
    // lægges en notifikations-e-mail til nattevagten i køen, hvis STAFF_NOTIFY_EMAIL er sat.
    if (finalOutcome === 'handover' && config.mailgun.staffNotifyEmail) {
      const hourCph = Number(
        new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Copenhagen',
          hour: '2-digit',
          hour12: false,
        }).format(new Date())
      );
      const isOutsideOpeningHours = hourCph < 7 || hourCph >= 22;
      if (isOutsideOpeningHours) {
        const adminBase = config.adminUrl.replace(/\/+$/, '');
        await enqueueNotification(
          {
            conversationId,
            channel: 'email',
            recipient: config.mailgun.staffNotifyEmail,
            template: 'staff_handover_alert',
            body: `En gæstesamtale (#${conversationId}) er overdraget til personalet uden for åbningstid.\n\nÅbn samtalen i admin-panelet: ${adminBase}/conversation.html?id=${conversationId}`,
          },
          client
        );
      }
    }

    await client.query('COMMIT');
    return { outcome: finalOutcome, nextStatus, correlationId, totalMs };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ---------- Admin-funktioner (F4, F5, F7, F13) ----------

// Henter indbakken til personalet med valgfrit statusfilter.
async function listConversations(statusFilter) {
  const allowed = ['ai', 'waiting', 'human', 'closed'];
  const params = [];
  let where = '';

  if (statusFilter && allowed.includes(statusFilter)) {
    params.push(statusFilter);
    where = 'WHERE c.status = $1';
  }

  const result = await pool.query(
    `SELECT
       c.id,
       c.channel,
       c.contact,
       c.status,
       c.summary,
       c.created_at,
       c.updated_at,
       u.name AS guest_name,
       (SELECT COUNT(*)::int FROM messages m WHERE m.conversation_id = c.id) AS message_count,
       (SELECT m.delivery_status FROM messages m WHERE m.conversation_id = c.id AND m.direction = 'outbound' ORDER BY m.created_at DESC LIMIT 1) AS last_delivery_status
     FROM conversations c
     LEFT JOIN users u ON u.id = c.user_id
     ${where}
     ORDER BY
       CASE WHEN c.status = 'waiting' THEN 0 WHEN c.status = 'human' THEN 1 WHEN c.status = 'ai' THEN 2 ELSE 3 END,
       c.updated_at DESC`,
    params
  );
  return result.rows;
}

// Henter én samtale med alle beskeder til /admin/conversation.html.
async function getConversationWithMessages(conversationId) {
  const convRes = await pool.query(
    `SELECT c.*, u.name AS guest_name, u.email AS guest_email
     FROM conversations c
     LEFT JOIN users u ON u.id = c.user_id
     WHERE c.id = $1`,
    [conversationId]
  );
  const conversation = convRes.rows[0];
  if (!conversation) {
    throw new AppError(404, 'Samtalen findes ikke');
  }

  const messagesRes = await pool.query(
    `SELECT id, channel, direction, sender, text, external_id, delivery_status, created_at
     FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at ASC, id ASC`,
    [conversationId]
  );

  return { conversation, messages: messagesRes.rows };
}

// Personalet overtager en samtale fra AI'en (status sættes til 'human').
async function takeoverConversation(conversationId) {
  const result = await pool.query(
    `UPDATE conversations
     SET status = 'human', updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [conversationId]
  );
  if (result.rows.length === 0) {
    throw new AppError(404, 'Samtalen findes ikke');
  }
  return result.rows[0];
}

// Personalet svarer gæsten i samme kanal gennem notifikationskøen (F5).
async function replyAsStaff(conversationId, text) {
  if (typeof text !== 'string' || text.trim().length === 0 || text.trim().length > 1600) {
    throw new AppError(400, 'Svaret skal være mellem 1 og 1600 tegn');
  }
  const cleanText = text.trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const convRes = await client.query('SELECT * FROM conversations WHERE id = $1', [conversationId]);
    const conversation = convRes.rows[0];
    if (!conversation) {
      throw new AppError(404, 'Samtalen findes ikke');
    }

    const msgRes = await client.query(
      `INSERT INTO messages (conversation_id, channel, direction, sender, text, delivery_status)
       VALUES ($1, $2, 'outbound', 'staff', $3, 'queued')
       RETURNING *`,
      [conversationId, conversation.channel, cleanText]
    );

    await client.query(
      `UPDATE conversations SET status = 'human', updated_at = now() WHERE id = $1`,
      [conversationId]
    );

    await enqueueNotification(
      {
        conversationId,
        messageId: msgRes.rows[0].id,
        channel: conversation.channel,
        recipient: conversation.contact,
        template: 'staff_reply',
        body: cleanText,
      },
      client
    );

    await client.query('COMMIT');
    return msgRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Statistik til personalet (F13): bookinger, ændringer, afbestillinger, samtaler og AI-udfald.
async function getAdminStats() {
  const [bookingsRes, changesRes, convRes, aiRes] = await Promise.all([
    pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'confirmed')::int AS confirmed,
        COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
        COALESCE(SUM(total_price) FILTER (WHERE status = 'confirmed'), 0)::int AS confirmed_revenue
      FROM bookings
    `),
    pool.query(`
      SELECT
        COUNT(*) FILTER (WHERE change_type = 'created')::int AS created,
        COUNT(*) FILTER (WHERE change_type = 'changed')::int AS changed,
        COUNT(*) FILTER (WHERE change_type = 'cancelled')::int AS cancelled
      FROM booking_changes
    `),
    pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'ai')::int AS ai,
        COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting,
        COUNT(*) FILTER (WHERE status = 'human')::int AS human
      FROM conversations
    `),
    pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE outcome = 'answered')::int AS answered,
        COUNT(*) FILTER (WHERE outcome = 'clarify')::int AS clarify,
        COUNT(*) FILTER (WHERE outcome = 'handover')::int AS handover,
        COUNT(*) FILTER (WHERE outcome = 'propose_change')::int AS propose_change,
        COALESCE(ROUND(AVG(ai_ms)), 0)::int AS avg_ai_ms
      FROM ai_actions
    `),
  ]);

  return {
    bookings: bookingsRes.rows[0],
    booking_changes: changesRes.rows[0],
    conversations: convRes.rows[0],
    ai: aiRes.rows[0],
  };
}

// Henter de seneste AI-handlinger til admin AI-loggen (F13).
async function listAiActions(limit = 50) {
  const result = await pool.query(
    `SELECT
       a.id,
       a.conversation_id,
       a.outcome,
       a.knowledge_ids,
       a.ai_ms,
       a.total_ms,
       a.correlation_id,
       a.created_at,
       c.channel,
       c.contact,
       m.text AS guest_message
     FROM ai_actions a
     JOIN conversations c ON c.id = a.conversation_id
     JOIN messages m ON m.id = a.message_id
     ORDER BY a.created_at DESC
     LIMIT $1`,
    [limit]
  );
  return result.rows;
}

// Henter, opretter og opdaterer hotellets godkendte viden (F7).
async function listKnowledge() {
  const result = await pool.query(
    'SELECT id, topic, text, updated_at FROM hotel_knowledge ORDER BY id ASC'
  );
  return result.rows;
}

async function createKnowledge(topic, text) {
  if (typeof topic !== 'string' || topic.trim().length === 0 || topic.trim().length > 100) {
    throw new AppError(400, 'Emnet skal være mellem 1 og 100 tegn');
  }
  if (typeof text !== 'string' || text.trim().length === 0 || text.trim().length > 2000) {
    throw new AppError(400, 'Teksten skal være mellem 1 og 2000 tegn');
  }
  try {
    const result = await pool.query(
      `INSERT INTO hotel_knowledge (topic, text)
       VALUES ($1, $2)
       RETURNING id, topic, text, updated_at`,
      [topic.trim(), text.trim()]
    );
    return result.rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw new AppError(409, 'Der findes allerede et vidensemne med det navn');
    }
    throw err;
  }
}

async function updateKnowledge(id, text) {
  if (typeof text !== 'string' || text.trim().length === 0 || text.trim().length > 2000) {
    throw new AppError(400, 'Teksten skal være mellem 1 og 2000 tegn');
  }
  const result = await pool.query(
    `UPDATE hotel_knowledge
     SET text = $1, updated_at = now()
     WHERE id = $2
     RETURNING id, topic, text, updated_at`,
    [text.trim(), id]
  );
  if (result.rows.length === 0) {
    throw new AppError(404, 'Emnet findes ikke');
  }
  return result.rows[0];
}

module.exports = {
  recordInboundMessage,
  findVerifiedBookingForContact,
  findNextUnprocessedGuestMessage,
  processInboundMessageWithAi,
  listConversations,
  getConversationWithMessages,
  takeoverConversation,
  replyAsStaff,
  getAdminStats,
  listAiActions,
  listKnowledge,
  createKnowledge,
  updateKnowledge,
};
