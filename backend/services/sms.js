// Formål: den eneste fil, der taler direkte med Twilios SMS-API og verificerer
// Twilios webhook-signaturer. Resten af koden kalder funktionerne herfra.
//
// Udgående SMS sendes over HTTPS (TLS) til Twilios REST-API med HTTP Basic Auth
// (TWILIO_ACCOUNT_SID og TWILIO_AUTH_TOKEN fra .env). Hemmelighederne forlader
// aldrig serveren. Indgående webhooks verificeres med HMAC-SHA1-signaturen i
// headeren X-Twilio-Signature, så kun Twilio kan kalde vores webhook-endpoints.

const crypto = require('crypto');
const twilio = require('twilio');
const { config } = require('../config');
const { AppError } = require('../errors');

// E.164-format: plus efterfulgt af 7 til 15 cifre, uden 0 som første ciffer (fx +4593706967).
const E164_REGEX = /^\+[1-9]\d{6,14}$/;

// Twilios maksimumlængde for én SMS-besked (sammenkædede segmenter).
const MAX_SMS_LENGTH = 1600;

let cachedClient = null;
let cachedSid = null;
let cachedToken = null;

// Tjekker, om et telefonnummer overholder E.164-formatet.
function isValidE164(phone) {
  return typeof phone === 'string' && E164_REGEX.test(phone);
}

// Henter Twilios Auth Token og kaster en tydelig fejl, hvis den mangler i .env.
function getAuthToken() {
  if (!config.twilio.authToken) {
    throw new Error('TWILIO_AUTH_TOKEN mangler i .env');
  }
  return config.twilio.authToken;
}

// Opretter og genbruger Twilio-klienten ud fra .env.
// Klienten genoprettes kun, hvis SID eller token ændres (fx i tests).
function getTwilioClient() {
  const { accountSid, authToken } = config.twilio;
  if (!accountSid) {
    throw new Error('TWILIO_ACCOUNT_SID mangler i .env');
  }
  if (!authToken) {
    throw new Error('TWILIO_AUTH_TOKEN mangler i .env');
  }

  if (!cachedClient || cachedSid !== accountSid || cachedToken !== authToken) {
    cachedClient = twilio(accountSid, authToken);
    cachedSid = accountSid;
    cachedToken = authToken;
  }
  return cachedClient;
}

// Validerer modtager og tekst, før vi sender over netværket.
// Beskytter mod ugyldige requests og unødvendige API-kald til Twilio.
function validateSmsInput(to, body) {
  if (!isValidE164(to)) {
    throw new AppError(400, 'Modtagerens telefonnummer skal være i E.164-format (fx +4512345678)');
  }
  if (typeof body !== 'string' || body.trim().length === 0) {
    throw new AppError(400, 'SMS-beskeden må ikke være tom');
  }
  if (body.length > MAX_SMS_LENGTH) {
    throw new AppError(400, `SMS-beskeden må højst være ${MAX_SMS_LENGTH} tegn`);
  }
}

// Bygger URL'en til Twilios leveringsstatus-webhook, når appen kører bag HTTPS.
// Lokale http://localhost-adresser sendes ikke med, fordi Twilio ikke kan nå dem.
function getStatusCallbackUrl() {
  if (!config.publicUrl || !config.publicUrl.startsWith('https://')) {
    return null;
  }
  const baseUrl = config.publicUrl.replace(/\/+$/, '');
  return `${baseUrl}/webhooks/twilio/status`;
}

// Sender en SMS til `to` med teksten `body`.
// Når SMS_DRY_RUN=true (eller options.dryRun === true), simuleres afsendelsen
// lokalt uden netværkskald til Twilio, så udvikling og tests bruger 0 credits.
// Returnerer { sid, status, dryRun, sms_ms }.
async function sendSms(to, body, options = {}) {
  validateSmsInput(to, body);

  const startedAt = Date.now();
  const dryRun = options.dryRun === true || config.smsDryRun;

  if (dryRun) {
    // Genererer et realistisk, men tydeligt mærket test-SID (ingen persondata logges).
    const fakeSid = `SM_DRYRUN_${crypto.randomBytes(8).toString('hex')}`;
    return {
      sid: fakeSid,
      status: 'dry_run',
      dryRun: true,
      sms_ms: Date.now() - startedAt,
    };
  }

  const defaultFrom = config.twilio.phoneNumber;
  if (!isValidE164(defaultFrom)) {
    throw new Error('TWILIO_PHONE_NUMBER mangler eller er ikke i E.164-format i .env');
  }

  // Valgfrit Alphanumeric Sender ID (fx 'QuietDesk') til én-vejs beskeder som OTP.
  // To-vejs samtaler bruger altid telefonnummeret, så gæsten kan svare tilbage.
  const useSenderId = typeof options.senderId === 'string' && /^[A-Za-z0-9 ]{1,11}$/.test(options.senderId);
  const from = useSenderId ? options.senderId : defaultFrom;

  const client = getTwilioClient();
  const payload = {
    from: from,
    to: to,
    body: body,
  };

  // Hvis serveren har en offentlig HTTPS-URL, beder vi Twilio om at sende
  // leveringsstatus (sent, delivered, failed) tilbage til /webhooks/twilio/status.
  const statusCallback = getStatusCallbackUrl();
  if (statusCallback) {
    payload.statusCallback = statusCallback;
  }

  let message;
  try {
    message = await client.messages.create(payload);
  } catch (err) {
    // Hvis Alphanumeric Sender ID afvises (fx af kontoindstillinger), falder vi
    // automatisk tilbage til hotellets telefonnummer, så koden stadig når frem.
    if (useSenderId) {
      message = await client.messages.create({ ...payload, from: defaultFrom });
    } else {
      throw err;
    }
  }
  return {
    sid: message.sid,
    status: message.status,
    dryRun: false,
    sms_ms: Date.now() - startedAt,
  };
}

// Verificerer Twilios kryptografiske signatur (HMAC-SHA1) i X-Twilio-Signature.
// Beskytter mod forfalskede webhook-kald fra fremmede på internettet.
// `url` skal være den offentlige URL, Twilio kaldte (ikke den interne bag Nginx).
function verifyWebhookSignature(signature, url, params) {
  if (typeof signature !== 'string' || signature.length === 0) {
    return false;
  }
  const authToken = getAuthToken();
  return twilio.validateRequest(authToken, signature, url, params || {});
}

// Hjælper til tests: beregner den gyldige X-Twilio-Signature for en lokal
// webhook-request, så hele webhook-flowet kan testes med 0 credits.
function computeTestWebhookSignature(url, params) {
  const authToken = getAuthToken();
  return twilio.getExpectedTwilioSignature(authToken, url, params || {});
}

module.exports = {
  isValidE164,
  sendSms,
  verifyWebhookSignature,
  computeTestWebhookSignature,
};
