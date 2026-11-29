// Formål: notifikationskøen i PostgreSQL (tabellen notifications).
// Webhooks, bookinger og personalesvar lægger udgående SMS'er og e-mails i køen
// her, så HTTP-svaret til brugeren eller Twilio returneres med det samme.
// Den separate proces worker.js henter én opgave ad gangen og sender den ud.
// Hvis Twilio eller Mailgun midlertidigt er nede, fejler brugerens booking ikke,
// og workeren kan prøve igen (op til MAX_ATTEMPTS forsøg).

const pool = require('../db/pool');

const MAX_ATTEMPTS = 3;

// Lægger en ny besked i køen med status 'queued'.
// Kan bruges både inde i en eksisterende transaktion (med client) og direkte via pool.
async function enqueueNotification(
  { bookingId = null, conversationId = null, messageId = null, channel, recipient, template, body },
  clientOrPool = pool
) {
  const result = await clientOrPool.query(
    `INSERT INTO notifications (
       booking_id, conversation_id, message_id, channel, recipient, template, body, status
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued')
     RETURNING *`,
    [bookingId, conversationId, messageId, channel, recipient, template, body]
  );
  return result.rows[0];
}

// Henter og reserverer den ældste ventende notifikation atomart med FOR UPDATE SKIP LOCKED,
// så samme besked aldrig sendes to gange, selv hvis flere forespørgsler overlapper.
async function claimNextQueuedNotification() {
  const result = await pool.query(
    `UPDATE notifications
     SET status = 'processing',
         attempts = attempts + 1
     WHERE id = (
       SELECT id
       FROM notifications
       WHERE status = 'queued'
         AND attempts < $1
       ORDER BY created_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`,
    [MAX_ATTEMPTS]
  );
  return result.rows[0] || null;
}

// Markerer en notifikation som sendt og gemmer udbyderens ID (fx Twilios MessageSid).
// Opdaterer også den tilknyttede besked i messages, hvis message_id er sat.
async function markNotificationSent(notificationId, providerId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE notifications
       SET status = 'sent',
           provider_id = $1,
           last_error = NULL,
           sent_at = now()
       WHERE id = $2
       RETURNING message_id`,
      [providerId, notificationId]
    );

    const messageId = result.rows[0] && result.rows[0].message_id;
    if (messageId) {
      await client.query(
        `UPDATE messages
         SET external_id = $1,
             delivery_status = 'sent'
         WHERE id = $2`,
        [providerId, messageId]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Håndterer en mislykket afsendelse: hvis attempts < MAX_ATTEMPTS lægges den tilbage
// i køen ('queued') til et nyt forsøg; ellers markeres den som 'failed'.
async function markNotificationFailed(notificationId, errorMessage) {
  const safeError = String(errorMessage || 'Ukendt fejl').slice(0, 300);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE notifications
       SET status = CASE WHEN attempts >= $1 THEN 'failed' ELSE 'queued' END,
           last_error = $2
       WHERE id = $3
       RETURNING status, message_id`,
      [MAX_ATTEMPTS, safeError, notificationId]
    );

    const row = result.rows[0];
    if (row && row.status === 'failed' && row.message_id) {
      await client.query(
        `UPDATE messages SET delivery_status = 'failed' WHERE id = $1`,
        [row.message_id]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Opdaterer leveringsstatus ud fra Twilios status-webhook (/webhooks/twilio/status).
// Mapper Twilios statusværdier (sent, delivered, undelivered, failed) til vores egne.
async function updateDeliveryStatusByProviderId(providerId, rawStatus) {
  const lower = String(rawStatus || '').toLowerCase();
  let mapped = null;
  if (lower === 'delivered') {
    mapped = 'delivered';
  } else if (lower === 'sent') {
    mapped = 'sent';
  } else if (lower === 'failed' || lower === 'undelivered') {
    mapped = 'failed';
  }

  if (!mapped) {
    return;
  }

  await pool.query(
    `UPDATE notifications
     SET status = $1
     WHERE provider_id = $2`,
    [mapped, providerId]
  );

  await pool.query(
    `UPDATE messages
     SET delivery_status = $1
     WHERE external_id = $2`,
    [mapped, providerId]
  );
}

module.exports = {
  MAX_ATTEMPTS,
  enqueueNotification,
  claimNextQueuedNotification,
  markNotificationSent,
  markNotificationFailed,
  updateDeliveryStatusByProviderId,
};
