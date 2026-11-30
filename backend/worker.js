// Formål: selvstændig baggrundsproces (worker), der læser ubehandlede gæstebeskeder
// og notifikationskøen i PostgreSQL.
//
// Hvorfor en separat worker?
// - Webhooks fra Twilio og bookinger fra gæsten kan svare hurtigt (200/201) uden
//   at vente på Mistral AI eller Twilio API over netværket.
// - Hvis en tredjepartstjeneste midlertidigt er nede, bliver opgaven i køen og
//   prøves igen.
// - Workeren kører som én enkelt proces (i PM2), så beskeder behandles pænt i rækkefølge.
// Start lokalt: npm run worker

const pool = require('./db/pool');
const { sendSms } = require('./services/sms');
const { sendEmail } = require('./services/email');
const {
  claimNextQueuedNotification,
  markNotificationSent,
  markNotificationFailed,
} = require('./services/notifications');
const {
  findNextUnprocessedGuestMessage,
  processInboundMessageWithAi,
} = require('./services/conversations');

// Kortere polling-interval (400 ms) reducerer vores egen ventetid på køen.
const POLL_INTERVAL_MS = 400;

// Vælger et pænt dansk emnefelt ud fra notifikationens template.
function getEmailSubject(template) {
  if (template === 'otp_verify_email') {
    return 'Bekræft din e-mailadresse – QuietDesk Hotel';
  }
  if (template === 'staff_handover_alert') {
    return 'Ny overdraget gæstesamtale – QuietDesk Admin';
  }
  if (template === 'booking_created') {
    return 'Bekræftelse på din booking – QuietDesk Hotel';
  }
  if (template === 'booking_changed') {
    return 'Din booking er opdateret – QuietDesk Hotel';
  }
  if (template === 'booking_cancelled') {
    return 'Din booking er afbestilt – QuietDesk Hotel';
  }
  return 'Svar fra QuietDesk Hotel';
}

// Sender én reserveret notifikation via den rigtige kanal (SMS via Twilio eller e-mail via Mailgun).
// For rene én-vejs engangskoder (OTP) bruges Alphanumeric Sender ID ('QuietDesk'),
// mens to-vejs samtaler og bookingbekræftelser altid sendes fra hotellets telefonnummer,
// så gæsten kan svare direkte tilbage i samme SMS-tråd.
async function dispatchNotification(notification) {
  if (notification.channel === 'sms') {
    const smsOptions = notification.template === 'otp_verify_phone'
      ? { senderId: 'QuietDesk' }
      : {};
    const result = await sendSms(notification.recipient, notification.body, smsOptions);
    await markNotificationSent(notification.id, result.sid);
    console.log(`[Worker] Sendte SMS-notifikation #${notification.id} (${result.dryRun ? 'dry-run' : result.status})`);
    return true;
  }

  if (notification.channel === 'email') {
    const subject = getEmailSubject(notification.template);
    const result = await sendEmail(notification.recipient, subject, notification.body);
    await markNotificationSent(notification.id, result.messageId);
    console.log(`[Worker] Sendte e-mail-notifikation #${notification.id} (${result.dryRun ? 'dry-run' : 'sent'})`);
    return true;
  }

  await markNotificationFailed(notification.id, `Ukendt kanal: ${notification.channel}`);
  return false;
}

// Kører én runde af workeren: behandler først én ventende gæstebesked med AI,
// og afsender derefter én ventende notifikation fra køen.
// Eksporteres så tests kan køre workeren deterministisk uden uendeligt loop.
async function runWorkerTick() {
  let didWork = false;

  const pendingMsg = await findNextUnprocessedGuestMessage();
  if (pendingMsg) {
    didWork = true;
    try {
      const result = await processInboundMessageWithAi(
        pendingMsg.conversation_id,
        pendingMsg.message_id
      );
      if (result) {
        console.log(
          `[Worker] AI behandlede samtale #${pendingMsg.conversation_id} (udfald: ${result.outcome}, ${result.totalMs} ms)`
        );
      }
    } catch (err) {
      console.error(`[Worker] Fejl ved AI-behandling af samtale #${pendingMsg.conversation_id}: ${err.message}`);
    }
  }

  const notification = await claimNextQueuedNotification();
  if (notification) {
    didWork = true;
    try {
      await dispatchNotification(notification);
    } catch (err) {
      console.error(`[Worker] Kunne ikke sende notifikation #${notification.id}: ${err.message}`);
      await markNotificationFailed(notification.id, err.message);
    }
  }

  return didWork;
}

// Starter selve polling-loopet, når filen køres direkte med `node backend/worker.js`.
async function startWorker() {
  console.log('[Worker] Startet – lytter efter nye beskeder og notifikationer i køen.');

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log('[Worker] Lukker pænt ned...');
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  while (!stopping) {
    try {
      const didWork = await runWorkerTick();
      // Hvis der var arbejde i køen, tager vi næste med det samme; ellers venter vi lidt.
      if (!didWork) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }
    } catch (err) {
      console.error(`[Worker] Uventet fejl i loop: ${err.message}`);
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS * 2));
    }
  }
}

if (require.main === module) {
  startWorker();
}

module.exports = { runWorkerTick };
