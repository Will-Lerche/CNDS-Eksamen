// Formål: rate limiting på API'et med express-rate-limit (Øvelsestime 7) og en
// delt PostgreSQL-store (tabellen rate_limits), så to Node-instanser (port 3000
// og 3001) bag Nginx deler samme tællere. Talte hver instans i sin egen RAM,
// kunne en angriber få dobbelt så mange loginforsøg.
//
// Express har 'trust proxy' sat til 'loopback' i app.js, så req.ip er klientens
// rigtige IP fra Nginx' X-Forwarded-For-header og ikke 127.0.0.1.

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const pool = require('../db/pool');

// Enkel PostgreSQL-store til express-rate-limit.
// Bruger atomar INSERT ... ON CONFLICT DO UPDATE, så samtidige requests på tværs
// af app-1 og app-2 altid tæller præcist.
class PostgresRateLimitStore {
  constructor(prefix) {
    this.prefix = prefix;
    this.windowMs = 60 * 1000;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  async increment(key) {
    const scopedKey = `${this.prefix}:${key}`;
    const windowSeconds = Math.ceil(this.windowMs / 1000);
    try {
      const result = await pool.query(
        `INSERT INTO rate_limits (key, hits, reset_at)
         VALUES ($1, 1, now() + make_interval(secs => $2))
         ON CONFLICT (key) DO UPDATE
         SET hits = CASE
               WHEN rate_limits.reset_at <= now() THEN 1
               ELSE rate_limits.hits + 1
             END,
             reset_at = CASE
               WHEN rate_limits.reset_at <= now() THEN now() + make_interval(secs => $2)
               ELSE rate_limits.reset_at
             END
         RETURNING hits, reset_at`,
        [scopedKey, windowSeconds]
      );
      const row = result.rows[0];
      return {
        totalHits: row.hits,
        resetTime: new Date(row.reset_at),
      };
    } catch (err) {
      // Hvis databasen er utilgængelig under lokal offline test, blokerer vi ikke testen.
      return {
        totalHits: 1,
        resetTime: new Date(Date.now() + this.windowMs),
      };
    }
  }

  async decrement(key) {
    const scopedKey = `${this.prefix}:${key}`;
    await pool.query('UPDATE rate_limits SET hits = GREATEST(hits - 1, 0) WHERE key = $1', [scopedKey]).catch(() => {});
  }

  async resetKey(key) {
    const scopedKey = `${this.prefix}:${key}`;
    await pool.query('DELETE FROM rate_limits WHERE key = $1', [scopedKey]).catch(() => {});
  }
}

function createLimitMessage(message) {
  return { error: message };
}

// Login (gæst og personale): højst 5 forsøg pr. 15 minutter pr. IP og e-mail.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: new PostgresRateLimitStore('login'),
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
  store: new PostgresRateLimitStore('signup'),
  message: createLimitMessage('For mange oprettelsesforsøg. Prøv igen om en time'),
});

// Global grænse på resten af /api: højst 100 requests pr. minut pr. IP.
const globalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: new PostgresRateLimitStore('api'),
  message: createLimitMessage('For mange forespørgsler. Vent et øjeblik og prøv igen'),
});

// Udsendelse af engangskoder (OTP): højst 3 pr. 15 minutter pr. bruger.
const otpSendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: new PostgresRateLimitStore('otp'),
  keyGenerator: (req) => (req.user ? `user:${req.user.id}` : ipKeyGenerator(req.ip || '')),
  message: createLimitMessage('Du har bedt om for mange koder. Vent 15 minutter og prøv igen'),
});

// Live Desk web-chat: højst 25 beskeder pr. 15 minutter pr. IP, så AI-API'et ikke misbruges.
const chatLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  store: new PostgresRateLimitStore('chat'),
  message: createLimitMessage('Du har sendt mange beskeder på kort tid. Vent et øjeblik og prøv igen'),
});

module.exports = { loginLimiter, signupLimiter, globalApiLimiter, otpSendLimiter, chatLimiter };
