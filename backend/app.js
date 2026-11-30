// Formål: opretter Express-appen. Her sættes middleware, statiske filer og ruter
// sammen i den rækkefølge, en request løber igennem dem. Filen starter ikke
// serveren (det gør server.js), så appen også kan bruges i tests.

const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');

const { config } = require('./config');
const { isAdminHost } = require('./middleware/requireAdminHost');
const checkOrigin = require('./middleware/checkOrigin');
const { globalApiLimiter } = require('./middleware/rateLimits');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');
const healthRouter = require('./routes/health');
const authRouter = require('./routes/auth');
const meRouter = require('./routes/me');
const roomsRouter = require('./routes/rooms');
const bookingsRouter = require('./routes/bookings');
const bookingChangesRouter = require('./routes/bookingChanges');
const chatRouter = require('./routes/chat');
const adminAuthRouter = require('./routes/admin/auth');
const adminConversationsRouter = require('./routes/admin/conversations');
const adminStatsRouter = require('./routes/admin/stats');
const adminAiLogRouter = require('./routes/admin/aiLog');
const adminKnowledgeRouter = require('./routes/admin/knowledge');
const webhooksRouter = require('./routes/webhooks');

const app = express();
const frontendDir = path.join(__dirname, '..', 'frontend');

// Appen kører bag Nginx (reverse proxy). Med 'loopback' stoler Express på
// X-Forwarded-For og X-Forwarded-Proto fra Nginx på samme maskine, så vi ser
// klientens rigtige IP (vigtigt for rate limiting) og ved, at den kom via HTTPS.
app.set('trust proxy', 'loopback');

// Fjerner headeren "X-Powered-By: Express", så svaret ikke afslører teknologien.
app.disable('x-powered-by');

// Sætter headeren X-Instance (fx app-1 eller app-2), så man ved loadtest og
// failover kan se, hvilken Node-instans Nginx sendte requesten til.
app.use((req, res, next) => {
  res.set('X-Instance', config.instanceName);
  next();
});

// Middleware, der læser requestens body.
// Mailguns indgående e-mail-webhooks indeholder fulde e-mail-headers og HTML-tekst
// (typisk 15-100 kB), så denne ene rute får en grænse på 512 kB.
// Resten af appen beholder den stramme grænse på 10 kB mod overbelastning.
app.use('/webhooks/mailgun/inbound', express.urlencoded({ extended: false, limit: '512kb' }));
app.use(express.json({ limit: '10kb' }));                          // JSON fra vores egen frontend
app.use(express.urlencoded({ extended: false, limit: '10kb' }));   // formulardata, fx webhooks fra Twilio
app.use(cookieParser());                                           // læser Cookie-headeren til req.cookies

// CSRF-beskyttelse: alle ændringer i API'et skal komme fra vores egen side.
// Ligger før API-ruterne, men ikke foran /webhooks, som ikke har en Origin.
app.use('/api', checkOrigin);

// API-ruter. /api/health ligger uden for den globale rate limit, så ping- og
// oppetidstests altid får svar.
app.use('/api/health', healthRouter);
app.use('/api', globalApiLimiter);
app.use('/api/auth', authRouter);
app.use('/api/me', meRouter);
app.use('/api/rooms', roomsRouter);
app.use('/api/bookings', bookingsRouter);
app.use('/api/booking-changes', bookingChangesRouter);
app.use('/api/chat', chatRouter);
app.use('/api/admin/auth', adminAuthRouter);
app.use('/api/admin/conversations', adminConversationsRouter);
app.use('/api/admin/stats', adminStatsRouter);
app.use('/api/admin/ai-log', adminAiLogRouter);
app.use('/api/admin/knowledge', adminKnowledgeRouter);

// Webhook-ruter fra Twilio og Mailgun. Ligger uden for /api, så checkOrigin
// ikke afviser dem (eksterne tjenester sender ikke Origin-header, men i stedet
// en kryptografisk signatur, som tjekkes i webhooks-routeren).
app.use('/webhooks', webhooksRouter);

// Statiske filer (HTML, CSS og JS i browseren).
// shared/ bruges af begge sider. hotel/ vises på hoveddomænet og admin/ på admin-subdomænet.
const hotelFiles = express.static(path.join(frontendDir, 'hotel'));
const adminFiles = express.static(path.join(frontendDir, 'admin'), { index: 'login.html' });

app.use('/shared', express.static(path.join(frontendDir, 'shared')));
app.use((req, res, next) => {
  if (isAdminHost(req)) {
    return adminFiles(req, res, next);
  }
  return hotelFiles(req, res, next);
});

// Skal ligge til sidst: 404 for alt, der ikke matchede, og derefter fælles fejlhåndtering
app.use(notFound);
app.use(errorHandler);

module.exports = app;
