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

// Sender én reserveret notifikation via den rigtige kanal (SMS via Twilio; e-mail følger med Mailgun).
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

  // E-mail (Mailgun SMTP) kobles på, når services/email.js tilføjes.
  await markNotificationFailed(notification.id, 'E-mail-afsendelse er endnu ikke sat op');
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
