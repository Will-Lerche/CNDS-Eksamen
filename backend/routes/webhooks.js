// Formål: modtager indgående webhooks fra tredjepartstjenester (Twilio).
// Webhooks kommer fra Twilios servere over HTTPS POST som form-data
// (application/x-www-form-urlencoded), ikke fra en browser. Derfor bruger
// ruterne her ikke checkOrigin (CSRF), men i stedet kryptografisk signaturtjek
// med X-Twilio-Signature (HMAC-SHA1), så kun Twilio kan kalde dem.

const express = require('express');
const pool = require('../db/pool');
const { config } = require('../config');
const { AppError } = require('../errors');
const { verifyWebhookSignature } = require('../services/sms');
const { verifyMailgunSignature, isValidEmail } = require('../services/email');
const { recordInboundMessage } = require('../services/conversations');
const { updateDeliveryStatusByProviderId } = require('../services/notifications');

const router = express.Router();

// Samler den offentlige URL, som Twilio sendte requesten til.
// Signaturen beregnes ud fra den offentlige URL (PUBLIC_URL + sti), ikke den
// interne 127.0.0.1:3000-adresse bag Nginx, ellers vil signaturtjekket fejle.
function buildPublicWebhookUrl(req) {
  const baseUrl = config.publicUrl.replace(/\/+$/, '');
  return `${baseUrl}${req.originalUrl}`;
}

// Middleware: tjekker Twilios HMAC-SHA1-signatur i X-Twilio-Signature.
// Afviser med 403, hvis signaturen mangler eller ikke passer til vores Auth Token.
function requireTwilioSignature(req, res, next) {
  const signature = req.get('X-Twilio-Signature');
  const publicUrl = buildPublicWebhookUrl(req);

  let isValid = false;
  try {
    isValid = verifyWebhookSignature(signature, publicUrl, req.body);
  } catch (err) {
    return next(err);
  }

  if (!isValid) {
    return next(new AppError(403, 'Ugyldig Twilio-signatur'));
  }
  return next();
}

// POST /webhooks/twilio/sms – modtager en indgående SMS fra en gæst via Twilio.
// Gemmer beskeden idempotent i databasen og svarer straks med 200 OK og tomt TwiML.
// Selve AI-svaret og afsendelsen sker asynkront i worker.js.
router.post('/twilio/sms', requireTwilioSignature, async (req, res, next) => {
  try {
    const messageSid = req.body && req.body.MessageSid;
    const from = req.body && req.body.From;
    const body = req.body && req.body.Body;

    if (!messageSid || !from || typeof body !== 'string') {
      throw new AppError(400, 'Manglende felter i Twilio SMS-webhook');
    }

    const trimmedBody = body.trim();
    if (trimmedBody.length > 0) {
      await recordInboundMessage({
        channel: 'sms',
        contact: from.trim(),
        text: trimmedBody,
        externalId: messageSid.trim(),
      });
    }

    // Vi logger kun det tekniske MessageSid – aldrig afsendernummer eller beskedtekst.
    console.log(`[Twilio webhook] Modtog SMS (${messageSid})`);

    res.type('text/xml').status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
  } catch (err) {
    next(err);
  }
});

// POST /webhooks/twilio/status – modtager leveringsstatus (sent, delivered, failed)
// for udgående SMS'er fra Twilio og opdaterer databasen.
router.post('/twilio/status', requireTwilioSignature, async (req, res, next) => {
  try {
    const messageSid = req.body && req.body.MessageSid;
    const messageStatus = req.body && req.body.MessageStatus;

    if (!messageSid || !messageStatus) {
      throw new AppError(400, 'Manglende felter i Twilio status-webhook');
    }

    await updateDeliveryStatusByProviderId(messageSid.trim(), messageStatus.trim());
    console.log(`[Twilio status] ${messageSid}: ${messageStatus}`);

    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// POST /webhooks/mailgun/inbound – modtager indgående e-mail fra en gæst via Mailgun.
// Beskyttet af to sikkerhedslag:
// 1. HMAC-SHA256-signatur + maks 5 min. gammelt timestamp (verifyMailgunSignature)
// 2. Nonce-tabel (webhook_nonces), så en opsnappet webhook ikke kan genafspilles (replay attack)
// Svaret sendes altid til sender (aldrig Reply-To, jf. specs.md).
router.post('/mailgun/inbound', async (req, res, next) => {
  try {
    const timestamp = req.body && req.body.timestamp;
    const token = req.body && req.body.token;
    const signature = req.body && req.body.signature;

    if (!verifyMailgunSignature(timestamp, token, signature)) {
      throw new AppError(403, 'Ugyldig eller udløbet Mailgun-signatur');
    }

    // Gem token som engangs-nonce. Hvis det allerede findes, er det et replay attack.
    const nonceRes = await pool.query(
      `INSERT INTO webhook_nonces (token)
       VALUES ($1)
       ON CONFLICT (token) DO NOTHING
       RETURNING token`,
      [String(token)]
    );
    if (nonceRes.rows.length === 0) {
      throw new AppError(403, 'Mailgun-webhook er allerede behandlet (genafspilning afvist)');
    }

    const sender = req.body && typeof req.body.sender === 'string' ? req.body.sender.trim().toLowerCase() : '';
    const rawText = (req.body && (req.body['stripped-text'] || req.body['body-plain'])) || '';
    const externalId = (req.body && req.body['Message-Id']) || `mg-${token}`;

    if (!isValidEmail(sender) || typeof rawText !== 'string' || rawText.trim().length === 0) {
      throw new AppError(400, 'Manglende afsender eller tekst i Mailgun-webhook');
    }

    await recordInboundMessage({
      channel: 'email',
      contact: sender,
      text: rawText.trim().slice(0, 4000),
      externalId: String(externalId).trim(),
    });

    console.log(`[Mailgun webhook] Modtog e-mail (${externalId})`);
    res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
