// Formål: rate limiting på API'et med express-rate-limit (Øvelsestime 7).
// Begrænser antallet af requests pr. IP (og pr. e-mail ved login), så en angriber
// ikke kan gætte passwords (brute force) eller oprette tusindvis af profiler.
//
// Express har 'trust proxy' sat til 'loopback' i app.js, så req.ip er klientens
// rigtige IP fra Nginx' X-Forwarded-For-header og ikke 127.0.0.1.
// Bemærk: Når appen kører med to Node-instanser bag Nginx, flyttes tællerne til
// PostgreSQL (se plan.md under Load balancing).

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Fælles fejlbesked i JSON med HTTP 429 (Too Many Requests).
function createLimitMessage(message) {
  return { error: message };
}

// Login (gæst og personale): højst 5 forsøg pr. 15 minutter pr. IP og e-mail.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = ipKeyGenerator(req.ip || '');
    const email = req.body && typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';
    return `${ip}:${email}`;
  },
  message: createLimitMessage('For mange loginforsøg. Prøv igen om 15 minutter'),
});

// Oprettelse af profil: højst 5 forsøg pr. time pr. IP.
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: createLimitMessage('For mange oprettelsesforsøg. Prøv igen om en time'),
});

// Global grænse på resten af /api: højst 100 requests pr. minut pr. IP.
const globalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: createLimitMessage('For mange forespørgsler. Vent et øjeblik og prøv igen'),
});

// Udsendelse af engangskoder (OTP): højst 3 pr. 15 minutter pr. bruger.
const otpSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip || '')),
  message: createLimitMessage('Du har bedt om for mange koder. Vent 15 minutter og prøv igen'),
});

module.exports = { loginLimiter, signupLimiter, globalApiLimiter, otpSendLimiter };
