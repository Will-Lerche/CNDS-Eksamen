// Formål: samler al konfiguration ét sted. Læser miljøvariabler fra .env, så
// hemmeligheder (API-nøgler, passwords) aldrig står i koden eller i git.
// Ingen anden fil må læse process.env direkte.

require('dotenv').config({ quiet: true });

// Henter en miljøvariabel, der skal være sat. Stopper appen med det samme,
// hvis den mangler, så fejlen opdages ved opstart og ikke midt i en request.
function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Miljøvariablen ${name} mangler i .env`);
  }
  return value;
}

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  // Appen lytter kun på loopback-adressen. Udefra kan den kun nås gennem
  // Nginx (reverse proxy), og firewallen holder port 3000 lukket.
  host: '127.0.0.1',
  port: Number(process.env.PORT) || 3000,
  // Navn på instansen (fx app-1 eller app-2). Sendes i X-Instance-headeren,
  // så man under loadtest kan se, hvordan Nginx fordeler requests.
  instanceName: process.env.INSTANCE_NAME || 'app-1',
};

config.isProduction = config.nodeEnv === 'production';

// Henter en offentlig URL. I produktion skal den stå i .env. Lokalt bruges
// localhost-adressen, så projektet kan køre uden at udfylde .env.
function readPublicUrl(name, developmentDefault) {
  if (config.isProduction) {
    return requireEnv(name);
  }
  return process.env[name] || developmentDefault;
}

// De offentlige adresser for hotellets webapp og admin, fx https://quietdesk.live
// og https://admin.quietdesk.live. Bruges bl.a. til at tjekke Origin-headeren (CSRF).
config.publicUrl = readPublicUrl('PUBLIC_URL', `http://localhost:${config.port}`);
config.adminUrl = readPublicUrl('ADMIN_URL', `http://admin.localhost:${config.port}`);

// Hemmelig nøgle til at signere JWT'er med HMAC-SHA256 (HS256). Den, der kender
// nøglen, kan lave gyldige tokens, så den skal være lang og tilfældig og må
// aldrig forlade serveren. Kræves også lokalt, så login virker ens overalt.
// Laves med: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
function readJwtSecret() {
  const secret = requireEnv('JWT_SECRET');
  if (secret.length < 32) {
    throw new Error('JWT_SECRET skal være mindst 32 tegn. Lav den med crypto.randomBytes(32)');
  }
  return secret;
}

config.jwtSecret = readJwtSecret();

// Hemmelig nøgle til HMAC-SHA256 af engangskoder (OTP). Valgfri ved opstart,
// men kræves når engangskoder udstedes eller verificeres i services/otp.js.
config.otpSecret = process.env.OTP_SECRET || null;

// 32-byte (64 hex-tegn) symmetrisk nøgle til AES-256-GCM kryptering af følsomme
// felter (fx nøgleboksens dørkode). Valgfri ved opstart, kræves i services/crypto.js.
config.dataEncryptionKey = process.env.DATA_ENCRYPTION_KEY || null;

// Forbindelse til PostgreSQL, fx postgresql://bruger:password@host:5432/database.
// Lokalt peger den på 127.0.0.1. På serveren peger den på database-Droplettens
// private IP i VPC'en. Brugeren er appens egen databasebruger, ikke postgres.
config.databaseUrl = requireEnv('DATABASE_URL');

// API-nøgle til AI-udbyderen (Mistral). Den er ikke påkrævet ved opstart, så
// appen kan køre for alle i gruppen, også uden nøgle. Den tjekkes først, når
// AI'en kaldes (i services/mistral.js). Nøglen sendes kun fra serveren til
// Mistral over HTTPS og aldrig til browseren.
config.aiApiKey = process.env.AI_API_KEY || null;

// Twilio-oplysninger til afsendelse af SMS og kontrol af webhook-signaturer.
// De er ikke påkrævet ved opstart, så appen kan starte uden Twilio-konto lokalt.
// De tjekkes først i services/sms.js, når SMS sendes eller webhooks verificeres.
config.twilio = {
  accountSid: process.env.TWILIO_ACCOUNT_SID || null,
  authToken: process.env.TWILIO_AUTH_TOKEN || null,
  phoneNumber: process.env.TWILIO_PHONE_NUMBER || null,
};

// Når SMS_DRY_RUN=true, simuleres udgående SMS'er lokalt uden at kalde Twilio,
// så udvikling og test ikke bruger credits.
config.smsDryRun = process.env.SMS_DRY_RUN === 'true';

// Mailgun SMTP-oplysninger (port 2525, fordi DigitalOcean blokerer 25, 465 og 587)
// samt signing key til HMAC-verifikation af indgående e-mail-webhooks.
config.mailgun = {
  smtpHost: process.env.MAILGUN_SMTP_HOST || null,
  smtpPort: Number(process.env.MAILGUN_SMTP_PORT) || 2525,
  smtpUser: process.env.MAILGUN_SMTP_USER || null,
  smtpPassword: process.env.MAILGUN_SMTP_PASSWORD || null,
  webhookSigningKey: process.env.MAILGUN_WEBHOOK_SIGNING_KEY || null,
  mailFrom: process.env.MAIL_FROM || 'QuietDesk Hotel <kontakt@quietdesk.live>',
  staffNotifyEmail: process.env.STAFF_NOTIFY_EMAIL || null,
};

// Når EMAIL_DRY_RUN=true, simuleres udgående e-mails lokalt uden Mailgun-konto.
config.emailDryRun = process.env.EMAIL_DRY_RUN === 'true';

module.exports = { config, requireEnv };
