// Formål: modtager indgående webhooks fra tredjepartstjenester (Twilio).
// Webhooks kommer fra Twilios servere over HTTPS POST som form-data
// (application/x-www-form-urlencoded), ikke fra en browser. Derfor bruger
// ruterne her ikke checkOrigin (CSRF), men i stedet kryptografisk signaturtjek
// med X-Twilio-Signature (HMAC-SHA1), så kun Twilio kan kalde dem.

const express = require('express');
const { config } = require('../config');
const { AppError } = require('../errors');
const { verifyWebhookSignature } = require('../services/sms');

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
// Svarer straks med 200 OK og et tomt TwiML-dokument, så Twilio ved, at beskeden
// er modtaget. Selve AI-svaret sendes asynkront af workeren (når køen er bygget).
router.post('/twilio/sms', requireTwilioSignature, (req, res, next) => {
  const messageSid = req.body && req.body.MessageSid;
  const from = req.body && req.body.From;
  const body = req.body && req.body.Body;

  if (!messageSid || !from || typeof body !== 'string') {
    return next(new AppError(400, 'Manglende felter i Twilio SMS-webhook'));
  }

  // Vi logger kun det tekniske MessageSid – aldrig afsendernummer eller beskedtekst,
  // så der ikke havner persondata i serverens logs.
  console.log(`[Twilio webhook] Modtog SMS (${messageSid})`);

  // TODO (når tabellerne conversations, messages og notifications er oprettet):
  // Gem beskeden med unik nøgle (channel, external_id = messageSid) for idempotens,
  // og læg opgaven i køen til workeren, så AI'en svarer asynkront.

  // Et tomt TwiML-svar fortæller Twilio, at vi har modtaget SMS'en og selv sender
  // svaret senere via Twilios REST-API.
  res.type('text/xml').status(200).send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
});

// POST /webhooks/twilio/status – modtager leveringsstatus (sent, delivered, failed)
// for udgående SMS'er fra Twilio.
router.post('/twilio/status', requireTwilioSignature, (req, res, next) => {
  const messageSid = req.body && req.body.MessageSid;
  const messageStatus = req.body && req.body.MessageStatus;

  if (!messageSid || !messageStatus) {
    return next(new AppError(400, 'Manglende felter i Twilio status-webhook'));
  }

  console.log(`[Twilio status] ${messageSid}: ${messageStatus}`);

  // TODO (når tabellerne notifications og messages er oprettet):
  // Opdater leveringsstatus for den tilsvarende besked ud fra messageSid.

  res.status(204).end();
});

module.exports = router;
