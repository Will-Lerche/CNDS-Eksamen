// Formål: den eneste fil, der sender e-mails over SMTP gennem Mailgun (Nodemailer)
// og verificerer Mailguns webhook-signaturer.
//
// Netværk og sikkerhed:
// - DigitalOcean blokerer SMTP-portene 25, 465 og 587 på Droplets, så vi sender
//   gennem Mailgun på port 2525 med STARTTLS (krypteret transport).
// - Indgående Mailgun-webhooks verificeres med HMAC-SHA256 af (timestamp + token)
//   samt crypto.timingSafeEqual, og gamle timestamps (> 5 min) afvises for at
//   beskytte mod forfalskning og genafspilning (replay attacks).

const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { config } = require('../config');
const { AppError } = require('../errors');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TIMESTAMP_DRIFT_SECONDS = 5 * 60;

let cachedTransporter = null;

function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_PATTERN.test(email.trim());
}

// Opretter og genbruger Nodemailer SMTP-transporteren til Mailgun på port 2525.
function getTransporter() {
  const { smtpHost, smtpPort, smtpUser, smtpPassword } = config.mailgun;
  if (!smtpHost || !smtpUser || !smtpPassword) {
    throw new Error('MAILGUN_SMTP_HOST, MAILGUN_SMTP_USER eller MAILGUN_SMTP_PASSWORD mangler i .env');
  }

  if (!cachedTransporter) {
    cachedTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: false, // port 2525 opgraderer til krypteret forbindelse via STARTTLS
      requireTLS: true,
      auth: {
        user: smtpUser,
        pass: smtpPassword,
      },
    });
  }
  return cachedTransporter;
}

// Sender en e-mail med emne og klartekst-indhold.
// Ved EMAIL_DRY_RUN=true (eller options.dryRun === true) simuleres afsendelsen lokalt.
async function sendEmail(to, subject, text, options = {}) {
  if (!isValidEmail(to)) {
    throw new AppError(400, 'Ugyldig modtager-e-mailadresse');
  }
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new AppError(400, 'E-mailens tekst må ikke være tom');
  }

  const startedAt = Date.now();
  const dryRun = options.dryRun === true || config.emailDryRun;

  if (dryRun) {
    const fakeId = `<dryrun-${crypto.randomBytes(8).toString('hex')}@quietdesk.live>`;
    return {
      messageId: fakeId,
      dryRun: true,
      email_ms: Date.now() - startedAt,
    };
  }

  const transporter = getTransporter();
  const info = await transporter.sendMail({
    from: config.mailgun.mailFrom,
    to: to.trim(),
    subject: subject || 'Besked fra QuietDesk Hotel',
    text: text,
  });

  return {
    messageId: info.messageId,
    dryRun: false,
    email_ms: Date.now() - startedAt,
  };
}

// Beregner den forventede HMAC-SHA256-signatur for en Mailgun-webhook.
function computeMailgunSignature(timestamp, token) {
  const signingKey = config.mailgun.webhookSigningKey;
  if (!signingKey) {
    throw new Error('MAILGUN_WEBHOOK_SIGNING_KEY mangler i .env');
  }
  return crypto
    .createHmac('sha256', signingKey)
    .update(`${timestamp}${token}`)
    .digest('hex');
}

// Verificerer Mailguns webhook-signatur og tjekker, at timestamp er højst 5 min. gammelt.
// Sammenligningen bruger crypto.timingSafeEqual mod timing-angreb.
function verifyMailgunSignature(timestamp, token, signature) {
  if (!timestamp || !token || typeof signature !== 'string') {
    return false;
  }

  const tsSeconds = Number(timestamp);
  if (!Number.isFinite(tsSeconds)) {
    return false;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > MAX_TIMESTAMP_DRIFT_SECONDS) {
    return false;
  }

  const expected = computeMailgunSignature(String(timestamp), String(token));
  const bufA = Buffer.from(expected, 'hex');
  const bufB = Buffer.from(signature.trim().toLowerCase(), 'hex');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  isValidEmail,
  sendEmail,
  computeMailgunSignature,
  verifyMailgunSignature,
};
