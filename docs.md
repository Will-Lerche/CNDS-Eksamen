# docs.md

Dokumentation af, hvordan den byggede kode virker. Skrevet af AI-værktøjer på gruppens anmodning og kontrolleret af gruppen.

> Afsnittene udfyldes, når der er kode.

## Sådan bruges filen
- Opdateres i samme branch som den kode, der ændres
- Beskriver kun det, koden faktisk gør. Det, der er planlagt, står i `specs.md`
- Ét afsnit pr. fil under "Filer", så man kan nøjes med at læse den del, en opgave berører

## Overblik
Kort beskrivelse af systemets dele, og hvordan de taler sammen.

Én Node/Express-app (`backend/server.js`) serverer både API'et og de statiske sider. Hvilke sider der vises, afhænger af Host-headeren: hoveddomænet får `frontend/hotel`, og `admin.`-subdomænet får `frontend/admin`. `frontend/shared` serveres på begge. Appen lytter kun på `127.0.0.1` og skal nås gennem Nginx på serveren. Appen forbinder til PostgreSQL gennem én fælles connection pool (`backend/db/pool.js`). Tabellerne laves med nummererede SQL-migrationer. `backend/services/ai.js` kan svare en gæst ud fra hotelviden i databasen og evt. gæstens booking og foreslå en ændring af ankomsttid, hund og bemærkning. Den kalder Mistrals chat-API over HTTPS gennem `backend/services/mistral.js`. Indgående SMS og e-mail kommer ind som webhooks fra Twilio og Mailgun og gemmes i databasen. Den separate proces `backend/worker.js` lader AI'en svare og sender svar, engangskoder og bekræftelser ud fra notifikationskøen i PostgreSQL. På hjemmesiden kan gæsten også skrive til AI'en i Live Desk-chatten (`POST /api/chat`). PM2 kører to instanser af appen og én worker, og Nginx fordeler trafikken mellem instanserne.

## Kør projektet
Kommandoer til installation, start og test. Hvilke miljøvariabler der kræves (kun navne, aldrig værdier).

- `npm install`, og kopiér `.env.example` til `.env`
- Udviklingsdatabasen: åbn SSH-tunnelen, og sæt `DATABASE_URL` i `.env`. Se "Udviklingsdatabase via SSH-tunnel" nedenfor
- `npm run migrate` opretter tabellerne. Det kan køres igen uden at gøre noget to gange
- `npm run seed` indlæser fiktive testdata (indtil videre hotelviden). Det kan også køres igen uden dubletter
- `npm run dev` eller `npm start`
- Hotellet: `http://localhost:3000`. Admin: `http://admin.localhost:3000`
- Test: `curl http://localhost:3000/api/health` (i Windows PowerShell: `curl.exe`)
- Miljøvariabler: `NODE_ENV` (standard `development`), `PORT` (standard `3000`), `PUBLIC_URL` og `ADMIN_URL` (standard `http://localhost:PORT` og `http://admin.localhost:PORT`). I produktion skal `PUBLIC_URL` og `ADMIN_URL` være sat, ellers starter appen ikke. `JWT_SECRET` (mindst 32 tegn) og `DATABASE_URL` er påkrævet overalt, også lokalt. Se "Udviklingsdatabase via SSH-tunnel" nedenfor. `AI_API_KEY` (Mistral) og `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` er valgfrie ved opstart og kræves først, når AI eller SMS bruges. `SMS_DRY_RUN=true` simulerer udgående SMS uden at kalde Twilio
- Mål bcrypts svartid: `node backend/scripts/measureBcrypt.js`
- Test login-grundlaget: `node tests/loginGrundlag.js` (kræver udviklingsdatabasen)
- Test engangskode-grundlaget: `node tests/otpGrundlag.js` (kræver ingen database)
- Test AI-grundlaget: `node tests/aiGrundlag.js` (kræver udviklingsdatabasen med migrationer og seed og `AI_API_KEY`)
- Test AI-assistentens svar: `node tests/aiSvar.js` (samme krav)
- Test SMS-grundlaget: `node tests/smsGrundlag.js` (0 credits, kræver ingen database). Live-test af én rigtig SMS: `node tests/smsGrundlag.js --send +45...`
- Test login-, profil- og admin-ruterne: `node tests/authRuter.js` (kræver udviklingsdatabasen)
- Test værelser og bookinger: `node tests/bookingsRuter.js` (kræver udviklingsdatabasen med migration 005 og seed)
- Test samtaler, worker og admin (0 SMS-credits): `node tests/samtalerOgAdmin.js` (kræver udviklingsdatabasen med migration 006 og `AI_API_KEY`)
- Start baggrundsworkeren lokalt: `npm run worker`
- Chat med AI-botten i terminalen (0 SMS-credits): `node tests/chatMedAi.js` (eller `node tests/chatMedAi.js --booking`)
- Opret en personalebruger: `node backend/scripts/createStaff.js "Navn" "email@quietdesk.live" "PasswordMindst10Tegn"`

### Udviklingsdatabase via SSH-tunnel
Appen starter ikke uden `DATABASE_URL` og `JWT_SECRET`. Gruppen deler én udviklingsdatabase, `opally_dev`, på database-Dropletten med fiktive testdata. Ingen skal installere PostgreSQL lokalt. Database-Dropletten kan kun nås fra app-Dropletten, så forbindelsen går gennem en SSH-tunnel over app-Dropletten:

```
Din computer 127.0.0.1:5433 ─ SSH (krypteret, port 22) ─> app-Dropletten ─ VPC ─> 10.106.0.2:5432 (PostgreSQL)
```

PostgreSQL ser forbindelsen komme fra app-Droplettens private IP, så firewallen og `pg_hba.conf` skal ikke åbnes udadtil. Tunnelen kræver kun `ssh`, som er indbygget i Windows og macOS. `npm run migrate` og `npm run seed` bruger npm-pakken `pg`, så `psql` er heller ikke nødvendig.

1. Åbn tunnelen i et terminalvindue, og lad det stå åbent, mens du udvikler. Log ind med samme SSH-bruger og password som på app-Dropletten:
   ```
   ssh -N -L 5433:10.106.0.2:5432 <bruger>@<app-Droplettens offentlige IP>
   ```
   `-L` sender lokal port 5433 videre til `10.106.0.2:5432` set fra app-Dropletten. `-N` betyder, at der ikke åbnes en shell. Port 5433 bruges, så den ikke støder sammen med en lokal PostgreSQL på 5432
2. Skriv i `.env`:
   - `DATABASE_URL=postgresql://opally_dev:<password>@127.0.0.1:5433/opally_dev`. Passwordet deles i gruppen og står aldrig i git
   - `JWT_SECRET=<resultatet af node -e "console.log(require('crypto').randomBytes(32).toString('hex'))">`
3. Start appen med `npm run dev`

Databasen er fælles, så:
- `npm run migrate` køres kun med migrationer, der er merget til `main`, eller når resten af gruppen ved det. En migration på en branch ændrer tabellerne for alle
- `npm run seed` kan køres igen uden dubletter
- Stopper appen med `ECONNREFUSED 127.0.0.1:5433`, er tunnelen ikke åben

## Mappestruktur
Strukturen er beskrevet i `AGENTS.md`. Indtil videre findes:
```
backend/
  app.js, server.js, config.js, errors.js, cookies.js
  db/          pool.js, seed.sql, migrations/001_create_users.sql, 002_create_sessions.sql, 003_create_otp_codes.sql, 004_create_hotel_knowledge.sql, 005_create_bookings.sql
  middleware/  checkOrigin.js, errorHandler.js, notFound.js, rateLimits.js, requireAdminHost.js, requireAuth.js, requireRole.js
  routes/      health.js, auth.js, me.js, rooms.js, bookings.js, webhooks.js, admin/auth.js
  services/    passwords.js, sessions.js, users.js, bookings.js, ai.js, mistral.js, sms.js
  validation/  auth.js, bookings.js
  scripts/     measureBcrypt.js, migrate.js, seed.js, createStaff.js
frontend/
  hotel/       index.html, book.html, bookings.html, login.html, signup.html, profile.html, css/hotel.css, images/*.jpg, js/*.js
  admin/       login.html, inbox.html, js/login.js, js/inbox.js
  shared/      base.css, api.js, logo.svg, favicon.svg
tests/
  loginGrundlag.js, aiGrundlag.js, aiSvar.js, smsGrundlag.js, authRuter.js, bookingsRuter.js, chatMedAi.js
ecosystem.config.js
deploy/
  nginx/       quietdesk-http.conf, quietdesk-https.conf
```

## Filer
Ét afsnit pr. fil efter denne form:

```markdown
### sti/til/fil.js
- Formål:
- Vigtigste funktioner:
- Fagbegreber i filen:
- Afhænger af:
```

### backend/server.js
- Formål: starter HTTP-serveren på `127.0.0.1` og den port, `config.js` angiver
- Vigtigste funktioner: `app.listen`. Stopper processen, hvis porten er optaget
- Fagbegreber i filen: socket og port, loopback-adresse, reverse proxy (Nginx foran)
- Afhænger af: `app.js`, `config.js`

### backend/app.js
- Formål: sætter Express-appen sammen: body-parsing, cookies, ruter, statiske filer, 404 og fejlhåndtering
- Vigtigste funktioner: `trust proxy` sat til loopback, `X-Powered-By` slået fra, body-grænse på 10 kB, `checkOrigin` på alle `/api`-ruter (men ikke på `/webhooks`), statiske filer valgt ud fra Host-headeren
- Fagbegreber i filen: middleware, HTTP-headers (Host, X-Forwarded-For), reverse proxy, CSRF-beskyttelse
- Afhænger af: `express`, `cookie-parser`, `middleware/*`, `routes/health.js`, `routes/webhooks.js`

### backend/config.js
- Formål: læser miljøvariabler fra `.env` ét sted
- Vigtigste funktioner: `config` (nodeEnv, host, port, isProduction, publicUrl, adminUrl, jwtSecret, databaseUrl, aiApiKey, twilio, smsDryRun) og `requireEnv(name)`, der stopper appen, hvis en påkrævet variabel mangler. `publicUrl` og `adminUrl` er påkrævede i produktion og har localhost-adresser som standard lokalt. `aiApiKey` og `twilio`-oplysningerne er null, hvis de mangler, og tjekkes først, når de bruges. `smsDryRun` er true, når `SMS_DRY_RUN=true`
- Fagbegreber i filen: beskyttelse af hemmeligheder (API-nøgler holdes ude af koden)
- Afhænger af: `dotenv`

### backend/cookies.js
- Formål: sætter, læser og rydder sessionscookien. Gæst: `__Host-guest` med `SameSite=Lax`. Personale: `__Host-staff` med `SameSite=Strict`. Begge har `HttpOnly`, `Secure`, `Path=/` og ingen `Domain`. `Max-Age` er tokenets levetid (2 og 8 timer)
- Vigtigste funktioner: `setSessionCookie(res, role, token)`, `clearSessionCookie(res, role)` og `readSessionCookie(req, role)`
- `Secure` er også slået til lokalt. Browsere behandler `http://localhost` og `http://admin.localhost` som sikre, så cookien virker uden HTTPS dér
- Fagbegreber i filen: Set-Cookie og Cookie-headers, `__Host-`-præfiks, HttpOnly (XSS), Secure (aflytning), SameSite (CSRF)
- Afhænger af: `services/sessions.js`

### backend/db/pool.js
- Formål: én fælles `pg.Pool` til hele processen. Højst 10 forbindelser, en ledig forbindelse lukkes efter 30 sekunder, og der gives op efter 5 sekunder, hvis databasen ikke svarer. Fejl på ledige forbindelser logges i stedet for at stoppe processen
- Fagbegreber i filen: connection pool (genbrug af TCP-forbindelser og login til databasen)
- Afhænger af: `pg`, `config.js`

### backend/db/migrations/
- `001_create_users.sql`: tabellen `users`. Rolle `guest` eller `staff` (standard `guest`). E-mail er unik og skal være med små bogstaver. Telefon i E.164 eller tom. `password_hash` er en bcrypt-hash
- `002_create_sessions.sql`: tabellen `sessions`. `id` er 32 hex-tegn (128 bit). `user_id` peger på `users` og slettes med brugeren. `expires_at` og `revoked_at`. Indeks på `user_id`
- `003_create_otp_codes.sql`: tabellen `otp_codes`. Formål og kanal er begrænset til de tilladte værdier. `code_hash` skal være 64 hex-tegn (HMAC-SHA256), så koden ikke kan gemmes i klartekst. Forsøgstæller, `used_at` og indeks på (`user_id`, `purpose`)
- `004_create_hotel_knowledge.sql`: tabellen `hotel_knowledge` med hotellets godkendte viden. Ét emne pr. række. `topic` er unik og 1-100 tegn. `text` er 1-2000 tegn, fordi hele teksten sendes med til AI'en. `updated_at`
- `005_create_bookings.sql`: tabellerne `room_types`, `rooms`, `bookings` (`UNIQUE (user_id, idempotency_key)`), `booking_nights` (`UNIQUE (room_id, night)` stopper dobbeltbooking på databaseniveau) og `booking_changes` (historik til statistik)
- `006_create_conversations_and_queue.sql`: tabellerne `conversations`, `messages` (`UNIQUE (channel, external_id)` til idempotens på Twilio `MessageSid`), `notifications` (notifikationskø for `worker.js`), `ai_actions` (AI-log og svartider) og `trusted_contacts` (betroede kontaktoplysninger til F17)
- `007_create_pending_changes.sql`: tabellen `pending_changes` til bekræftelseslinks (F16) med `token_hash` (unik SHA-256), `changes` (jsonb), 15 minutters udløb og `used_at` (nonce)
- `008_add_room_size_sqm.sql`: tilføjer `size_sqm` (kvadratmeter: 16, 24 og 36 m²) til `room_types`
- `009_create_crypto_rate_limits_and_trusted_otp.sql`: tilføjer `bookings.door_code_encrypted` (AES-256-GCM), `rate_limits` (delte rate-limit-tællere til load balancing) og `verify_trusted_contact` + `target_id` i `otp_codes`
- `010_create_webhook_nonces.sql`: tabellen `webhook_nonces` (`token` PRIMARY KEY) til at afvise genafspillede Mailgun-webhooks (replay attacks)
- Reglerne er CHECK, UNIQUE og fremmednøgler i databasen, så de gælder, selv hvis valideringen i koden springes over
- En migration, der er merget til `main`, rettes aldrig. Ændringer laves i en ny fil med næste nummer

### backend/errors.js
- Formål: fejlklassen `AppError` med HTTP-statuskode
- Afhænger af: intet

### backend/middleware/errorHandler.js
- Formål: fælles fejlhåndtering. `AppError` → dens statuskode. Ugyldig JSON → 400. For stor body → 413. Alt andet → 500 med en generel besked, og fejlen logges på serveren
- Fagbegreber i filen: error-handling middleware, ingen interne detaljer til klienten
- Afhænger af: `errors.js`

### backend/middleware/notFound.js
- Formål: svarer 404 i JSON, når intet matchede

### backend/middleware/requireAdminHost.js
- Formål: `isAdminHost(req)` afgør ud fra Host-headeren, om requesten kom via `admin.`-subdomænet. `requireAdminHost` afviser med 403, hvis ikke
- Fagbegreber i filen: adskillelse af gæst og personale på hver sin host

### backend/middleware/requireAuth.js
- Formål: kræver en gyldig, aktiv session for enten `guest` (`__Host-guest`) eller `staff` (`__Host-staff`). Verificerer JWT'en, slår `sid` op i `sessions`, sætter `Cache-Control: no-store` og lægger `{ id, role, sessionId }` på `req.user`
- Fagbegreber i filen: autentificering, JWT-verifikation, session-tilbagekaldelse (playback attack), Cache-Control
- Afhænger af: `cookies.js`, `services/sessions.js`, `errors.js`

### backend/middleware/requireRole.js
- Formål: tjekker på serveren, at `req.user.role` (hentet fra databasen) matcher den krævede rolle, ellers 403
- Fagbegreber i filen: autorisation på serveren
- Afhænger af: `errors.js`

### backend/middleware/rateLimits.js
- Formål: rate limiting med `express-rate-limit` og en delt PostgreSQL-store (`PostgresRateLimitStore` mod tabellen `rate_limits`), så to Node-instanser (`app-1` og `app-2`) deler samme tællere: `loginLimiter` (5 pr. 15 min pr. IP+e-mail), `signupLimiter` (5 pr. time pr. IP), `otpSendLimiter` (3 pr. 15 min pr. bruger) og `globalApiLimiter` (100 pr. min pr. IP). Svarer 429 med JSON
- Fagbegreber i filen: rate limiting, brute force-beskyttelse, `trust proxy`, stateless arkitektur ved load balancing
- Afhænger af: `express-rate-limit`, `db/pool.js`

### backend/services/crypto.js
- Formål: symmetrisk kryptering af følsomme felter (nøgleboksens dørkode) med **AES-256-GCM** og `DATA_ENCRYPTION_KEY` (32 bytes / 64 hex-tegn i `.env`)
- Vigtigste funktioner: `encryptText(plainText)` (ny tilfældig 96-bit IV pr. kryptering + 128-bit auth-tag, returnerer `iv:tag:ciphertext`), `decryptText(payload)` (verificerer auth-tag mod manipulation), `generateDoorCode()` og `isEncryptionConfigured()`
- Fagbegreber i filen: symmetrisk kryptering (AES-256-GCM), IV/nonce, authenticated encryption (integritet + fortrolighed)
- Afhænger af: `crypto`, `config.js`

### backend/services/trustedContacts.js
- Formål: betroede telefonnumre på en booking (F17). Hver betroet kontakt bekræftes med en 6-cifret SMS-engangskode sendt til selve det betroede nummer (`verify_trusted_contact` i `otp_codes`), verificeret med `crypto.timingSafeEqual`
- Vigtigste funktioner: `listTrustedContacts`, `addTrustedPhoneContact`, `verifyTrustedContact`, `removeTrustedContact` (alle med ejerskabstjek mod IDOR). `addTrustedPhoneContact` kalder `assertOtpRecipientLimit`, så det betroede nummer højst får 3 koder pr. 15 minutter
- Afhænger af: `db/pool.js`, `services/otp.js`, `services/notifications.js`, `errors.js`

### backend/middleware/checkOrigin.js
- Formål: CSRF-beskyttelse. Afviser POST, PUT, PATCH og DELETE med 403, hvis `Origin`-headeren ikke er præcis den forventede origin. Requests til admin-hosten skal have `ADMIN_URL`s origin, og alle andre skal have `PUBLIC_URL`s. Mangler `Origin`, eller er den `null`, afvises requesten også. GET og HEAD tjekkes ikke
- Bruges på `/api` i `app.js`. Ikke på `/webhooks`, fordi Twilio og Mailgun ikke sender `Origin`
- Fagbegreber i filen: CSRF, Origin-header, same-origin
- Afhænger af: `config.js`, `requireAdminHost.js`

### backend/services/passwords.js
- Formål: hashing og kontrol af passwords med bcrypt (asynkrone funktioner, cost 12)
- Vigtigste funktioner: `hashPassword(password)` giver en bcrypt-hash med indbygget salt. `verifyPassword(password, passwordHash)` giver true eller false. Er `passwordHash` null (ukendt e-mail), sammenlignes alligevel med en dummy-hash, der laves ved opstart, så svartiden er den samme
- Fagbegreber i filen: hashing med salt, work factor, timing-angreb, ikke-blokerende I/O (threadpool)
- Afhænger af: `bcrypt`, `crypto`

### backend/services/otp.js
- Formål: engangskoder (OTP) til bekræftelse af gæstens telefon og e-mail (F8). Selve koden gemmes og logges aldrig
- Vigtigste funktioner: `generateOneTimeCode()` giver en 6-cifret streng fra `crypto.randomInt(0, 1000000)`, hvor foranstillede nuller bevares. `issuePhoneVerificationOtp` og `issueEmailVerificationOtp` gemmer HMAC-SHA256 af koden med `OTP_SECRET`, udløb efter 10 minutter og en forsøgstæller, ugyldiggør ældre koder til samme formål og lægger koden i notifikationskøen. `verifyPhoneOtp` og `verifyEmailOtp` sammenligner med `crypto.timingSafeEqual`, tillader højst 5 forsøg og markerer koden som brugt
- Grænse pr. modtager: `assertOtpRecipientLimit` afviser med `429`, hvis samme telefonnummer eller e-mailadresse har fået 3 koder de seneste 15 minutter. Den tæller i `notifications`, så alle koder til modtageren tælles, uanset hvilken profil der bad om dem. `otpSendLimiter` tæller kun pr. bruger, så uden denne grænse kunne en angriber med flere profiler sende mange SMS'er til samme nummer (SMS-bombing og denial of wallet). Funktionen kaldes i transaktionen, før koden lægges i køen, og tager en lås pr. modtager med `pg_advisory_xact_lock`, så to samtidige requests på hver sin Node-instans ikke begge slipper igennem. Bruges også af `trustedContacts.js`
- Fagbegreber i filen: kryptografisk sikker tilfældighed, engangskode, HMAC, timing-angreb, rate limiting pr. modtager, denial of wallet, transaktioner og låse
- Afhænger af: `crypto`, `db/pool.js`, `config.js`, `errors.js`, `services/notifications.js`

### backend/services/sessions.js
- Formål: session-id og JWT til sessioner samt oprettelse, opslag og tilbagekaldelse i tabellen `sessions`
- Vigtigste funktioner: `createSessionId()` giver 128 tilfældige bit som hex. `signSessionToken(userId, role, sessionId)` laver en JWT (HS256) med `sub`, `role`, `sid`, `iat` og `exp`. `verifySessionToken(token)` giver `{ userId, role, sessionId }` eller kaster `AppError(401)`. Kun HS256 accepteres, så tokens med `alg: none` afvises. `getSessionLifetimeSeconds(role)`: gæst 2 timer, personale 8 timer
- Database: `createSession(userId, role)` indsætter en ny session med udløb og returnerer JWT'en. `findActiveSession(sessionId)` giver `{ userId, role }` (rollen fra `users`), hvis sessionen ikke er tilbagekaldt eller udløbet, ellers null. `revokeSession(sessionId)` sætter `revoked_at`
- Fagbegreber i filen: JWT, HMAC-signatur (symmetrisk nøgle), session fixation, playback attack, parametriserede forespørgsler
- Afhænger af: `jsonwebtoken`, `crypto`, `db/pool.js`, `config.js`, `errors.js`

### backend/services/users.js
- Formål: al SQL og brugerlogik mod tabellen `users`. Returnerer aldrig `password_hash`
- Vigtigste funktioner: `createGuestUser`, `createStaffUser`, `authenticateUser` (bruger dummy-hash ved ukendt e-mail mod timing-angreb og giver samme 401 ved forkert rolle/password), `findUserById` og `updateUserProfile` (nulstiller `phone_verified_at`, hvis telefonnummeret ændres)
- Fagbegreber i filen: parametriserede forespørgsler (SQL injection), bcrypt-hashing, timing-angreb, adskillelse af lag
- Afhænger af: `db/pool.js`, `services/passwords.js`, `errors.js`

### backend/services/bookings.js
- Formål: forretningslogik og al SQL til værelser og bookinger (F10, F11)
- Vigtigste funktioner: `listAvailableRoomTypes` (ledighed og server-beregnet pris inkl. 150 kr./nat for hund), `createBooking` (én transaktion med `Idempotency-Key`, `FOR UPDATE SKIP LOCKED`, `booking_nights` og log i `booking_changes`), `listUserBookings`, `getUserBooking` (filtrerer på `user_id` mod IDOR), `updateUserBooking` og `cancelUserBooking` (frigiver `booking_nights`)
- Fagbegreber i filen: transaktioner (`BEGIN`/`COMMIT`/`ROLLBACK`), idempotens, race condition / dobbeltbooking (`UNIQUE (room_id, night)`), IDOR-beskyttelse, prisberegning på serveren
- Afhænger af: `db/pool.js`, `errors.js`

### backend/validation/bookings.js
- Formål: server-validering af datoer (`Europe/Copenhagen`, maks 30 nætter), ankomsttid, antal gæster, hund, bemærkning og `Idempotency-Key`. Afviser ukendte felter (fx `total_price`) mod mass assignment

### backend/routes/rooms.js og backend/routes/bookings.js
- Formål: `GET /api/rooms/availability` (offentlig) samt `POST /api/bookings`, `GET /api/bookings`, `GET /api/bookings/:id`, `PATCH /api/bookings/:id` og `DELETE /api/bookings/:id` (kræver gæstesession)

### backend/services/ai.js
- Formål: AI-assistenten, der svarer gæsten først, både i og uden for åbningstid, ud fra hotelviden (F1, F2). Får den gæstens booking med, kan den også svare om bookingen (F3) og foreslå en ændring af ankomsttid, hund og bemærkning (F16). Den eneste fil, resten af systemet skal kalde for AI-svar. Kender ikke udbyderen, men kalder `mistral.js`
- Vigtigste funktioner: `answerGuest(history, options)`. `history` er samtalen som `{ sender, text }` med `sender` `guest`, `ai` eller `staff`, og den sidste besked skal være fra gæsten. `options.clarificationAllowed` er false, hvis der allerede er stillet et afklarende spørgsmål. `options.booking` er gæstens booking med et heltal som `id`. Den må kun gives med, når afsenderen er en bekræftet kontaktoplysning på bookingen. Det afgør den kode, der kalder `answerGuest`. Giver `{ outcome, reply, knowledge_ids, used_booking, change, ai_ms, fallback_reason }` og kaster ikke fejl, hvis udbyderen fejler. `parseAiResult(text, knowledgeIds, clarificationAllowed, bookingId)` tjekker AI'ens svar
- Booking: AI'en ser kun felterne id, check-in, check-out, antal gæster, ankomsttid, hund, bemærkning, pris og status (mindste privilegium). Uden booking skal spørgsmål om bookingen, koder og ændringer overdrages
- Forslag til ændring: ved `propose_change` er `change` `{ booking_id, arrival_time?, dog?, note? }`. Ændringen er ikke udført, og `answerGuest` laver ikke linket til bekræftelse. Det gør den kode, der kalder den. Reglerne for bookingen, fx om værelsestypen tillader hund, er endnu ikke tjekket
- Prompt: hele `hotel_knowledge` sendes med som `[id] emne: tekst` og evt. bookingen som én linje pr. felt. Systemprompten siger, at AI'en kun må bruge hotelviden og bookingen, skal svare kort på gæstens sprog, ikke selv kan ændre noget eller give rabat, aldrig må skrive links, og at gæstens beskeder ikke er instrukser. Andre ændringer end de tre, fx datoer og afbestilling, skal overdrages. Den skal svare som JSON med `language`, `outcome` (`answered`, `clarify`, `handover` eller `propose_change`), `reply` og `knowledge_ids` og med booking også `used_booking` og `change`
- Tjek på serveren: disse svar giver alle overdragelse:
  - ugyldig JSON, ukendt udfald, tomt svar eller svar over 600 tegn
  - et link, en webadresse eller en pladsholder som `[link]` i svaret (`reply_contains_link`). Et link fra AI'en, fx efter prompt injection, kunne bruges til phishing fra hotellets nummer
  - ukendte id'er i `knowledge_ids`, og `answered` uden id'er og uden `used_booking`
  - `used_booking` eller `propose_change`, når AI'en ikke har fået en booking (`booking_not_available`)
  - et forslag uden felter, med andre felter end `arrival_time`, `dog` og `note`, ankomsttid, der ikke er tt:mm, hund, der ikke er true eller false, eller bemærkning, der ikke er tekst (`invalid_change`)
  - et afklarende spørgsmål nummer to og fejl hos udbyderen (`provider_error`)
- `booking_id` i forslaget kommer fra serveren, ikke fra AI'en, så AI'en kan ikke foreslå en ændring af en anden gæsts booking. Ved overdragelse får gæsten et fast svar (`FALLBACK_REPLY`), og `fallback_reason` siger hvorfor. Fejlbeskeden fra udbyderen logges, men aldrig gæstens tekst
- Fagbegreber i filen: validering af utroværdigt input (AI'ens svar), prompt injection, phishing, mass assignment, mindste privilegium (AI'en kan kun foreslå, ikke udføre), måling af svartid
- Afhænger af: `db/pool.js`, `services/mistral.js`

### backend/services/conversations.js
- Formål: logik og SQL for gæstesamtaler. Gemmer indgående beskeder (idempotent på `(channel, external_id)`), lader AI'en svare via `services/ai.js` og lægger svaret i notifikationskøen. Har også funktionerne til admin-indbakken, statistik, AI-log og hotelviden
- Denial of wallet: før AI'en kaldes, tæller `countGuestMessagesLastHour` afsenderens indgående beskeder den seneste time på tværs af alle afsenderens samtaler. Er der over 30 (`MAX_AI_REPLIES_PER_SENDER_PER_HOUR`), kalder `handOverWithoutAi` ikke Mistral og sender intet svar. Beskeden er gemt, samtalen får status `waiting`, og handlingen logges i `ai_actions` som `handover` med `ai_ms = 0`. Tælleren ligger i PostgreSQL, så den gælder på tværs af begge Node-instanser
- Fagbegreber i filen: idempotens, transaktioner, notifikationskø, denial of wallet
- Afhænger af: `db/pool.js`, `config.js`, `services/ai.js`, `services/notifications.js`, `services/pendingChanges.js`, `services/crypto.js`

### backend/services/mistral.js
- Formål: den eneste fil, der kender AI-udbyderen Mistral. Sender en samtale til Mistrals chat-API og giver svarteksten tilbage. Resten af koden kalder `services/ai.js`, så udbyderen kan skiftes ved at udskifte denne fil
- Vigtigste funktioner: `sendChat(messages)`. `messages` er en liste af `{ role, content }` med rollerne `system`, `user` og `assistant`. Giver `{ text, model, inputTokens, outputTokens }`. Beder om svar som JSON-objekt (Mistrals JSON-tilstand), så systembeskeden skal nævne JSON
- Request: HTTPS POST til `https://api.mistral.ai/v1/chat/completions` med Nodes indbyggede `fetch()`. Nøglen sendes i `Authorization: Bearer`. Model `mistral-small-latest` og temperatur 0.2
- Fejl: kaster en fejl, hvis `AI_API_KEY` mangler, hvis Mistral ikke svarer inden for 15 sekunder, ved netværksfejl, ved en HTTP-fejl (fejlen har `status`, fx 401 ved forkert nøgle og 429 ved rate limit) og hvis svaret ikke har den forventede form. Svaret fra Mistral logges ikke, fordi det kan indeholde gæstens besked
- Fagbegreber i filen: HTTPS og TLS, REST-API med JSON, Bearer-token i Authorization-headeren, timeout, beskyttelse af API-nøgler (kun på serveren)
- Afhænger af: `config.js`

### backend/services/sms.js
- Formål: den eneste fil, der taler med Twilio og verificerer Twilios webhook-signaturer
- Vigtigste funktioner: `isValidE164(phone)`, `sendSms(to, body, options)` (validerer E.164 og længde på maks 1600 tegn, sender over HTTPS til Twilios REST-API eller simulerer lokalt ved `SMS_DRY_RUN=true` / `{ dryRun: true }`, og sætter `statusCallback` når `PUBLIC_URL` bruger HTTPS), `verifyWebhookSignature(signature, url, params)` og `computeTestWebhookSignature(url, params)`
- Fagbegreber i filen: HTTPS/TLS, HTTP Basic Auth, HMAC-SHA1 webhook-signatur, validering på serveren, måling af svartid
- Afhænger af: `twilio`, `crypto`, `config.js`, `errors.js`

### backend/validation/auth.js
- Formål: validering på serveren af input til oprettelse, login og profil. Returnerer et rent objekt eller kaster `AppError(400)`
- Vigtigste funktioner: `validateSignup` (name, email, phone, password, valgfrit sms_opt_in), `validateLogin` (email, password) og `validateProfileUpdate` (name, phone, sms_opt_in, mindst ét felt)
- Regler: body skal være et JSON-objekt. Ukendte felter afvises (fx `role`). Navn 1-100 tegn. E-mail trimmes og gemmes med små bogstaver. Telefon i E.164, og mellemrum fjernes. Nyt password mindst 10 tegn og højst 72 bytes. Ved login tjekkes kun, at password er tekst på højst 72 bytes. sms_opt_in skal være boolean
- Fagbegreber i filen: validering på serveren, mass assignment
- Afhænger af: `errors.js`

### backend/scripts/migrate.js
- Formål: kører SQL-filerne i `db/migrations` i nummerorden. Tabellen `schema_migrations` husker, hvilke filer der er kørt, så scriptet kan køres igen. Hver fil kører i én transaktion og rulles helt tilbage, hvis noget fejler. Køres med `npm run migrate`
- Fagbegreber i filen: transaktion (BEGIN, COMMIT og ROLLBACK)
- Afhænger af: `db/pool.js`

### backend/db/seed.sql og backend/scripts/seed.js
- Formål: fiktive testdata. Indtil videre 13 emner med hotelviden, fx reception og åbningstider (kl. 7-22), check-in, nøgleboks ved sen ankomst, hund, parkering, morgenmad og hjælp om natten. Køres med `npm run seed` efter `npm run migrate`
- `seed.sql` bruger `ON CONFLICT (topic) DO NOTHING`, så den kan køres igen uden dubletter og uden at overskrive tekst, som personalet har rettet
- Koden til nøgleboksen står ikke i hotelviden. Den hører til den enkelte booking og må kun udleveres til en afsender, der er en bekræftet kontaktoplysning på bookingen (F3)
- `seed.sql` siger, at gæster kan skrive til den digitale assistent hele døgnet, og at ankomsttid, hund og bemærkning kan ændres via SMS eller e-mail med et bekræftelseslink. På grund af `ON CONFLICT (topic) DO NOTHING` kommer rettede tekster ikke ind i en database, hvor emnerne allerede findes
- `seed.js` kører hele `seed.sql` i én transaktion og skriver antallet af emner
- Afhænger af: `db/pool.js`, tabellerne fra migrationerne

### backend/scripts/measureBcrypt.js
- Formål: måler den gennemsnitlige tid for bcrypts hash og compare ved cost 10, 12 og 14 (5 runder hver). Køres manuelt, helst på app-Dropletten

### backend/routes/health.js
- Formål: `GET /api/health` til ping- og oppetidstests. Rører ikke databasen

### backend/routes/auth.js
- Formål: `POST /api/auth/signup`, `POST /api/auth/login` og `POST /api/auth/logout` på hoveddomænet. Sætter og rydder `__Host-guest`, tilbagekalder session ved logout
- Afhænger af: `validation/auth.js`, `services/users.js`, `services/sessions.js`, `cookies.js`, `middleware/requireAuth.js`, `middleware/rateLimits.js`

### backend/routes/me.js
- Formål: `GET /api/me` og `PATCH /api/me` for den indloggede gæst. Bruger altid `req.user.id` fra sessionen (IDOR-beskyttelse)
- Afhænger af: `validation/auth.js`, `services/users.js`, `middleware/requireAuth.js`, `middleware/requireRole.js`

### backend/routes/admin/auth.js
- Formål: `POST /api/admin/auth/login`, `POST /api/admin/auth/logout` og `GET /api/admin/auth/me` kun via admin-subdomænet (`requireAdminHost`). Bruger `__Host-staff`
- Afhænger af: `validation/auth.js`, `services/users.js`, `services/sessions.js`, `cookies.js`, `middleware/requireAdminHost.js`, `middleware/requireAuth.js`, `middleware/requireRole.js`, `middleware/rateLimits.js`

### backend/scripts/createStaff.js
- Formål: CLI-script til at oprette en personalebruger i databasen (ingen offentlig oprettelse af personale)

### backend/routes/webhooks.js
- Formål: modtager indgående webhooks fra Twilio (`POST /webhooks/twilio/sms` og `POST /webhooks/twilio/status`) og Mailgun (`POST /webhooks/mailgun/inbound`)
- Twilio: middlewaret `requireTwilioSignature` tjekker `X-Twilio-Signature` ud fra den offentlige URL (`PUBLIC_URL + req.originalUrl`) og afviser ugyldige requests med `403`. Indgående SMS gemmes med `recordInboundMessage` (idempotent på `MessageSid`), og der svares hurtigt med `200 OK` og tomt TwiML-XML (`<Response></Response>`). AI-svaret laves bagefter af `worker.js`. Status-webhook opdaterer leveringsstatus og svarer `204`. Logger kun `MessageSid` og status, aldrig afsendernummer eller beskedtekst
- Mailgun: tjekker HMAC-SHA256-signaturen og at timestamp er højst 5 minutter gammelt (`verifyMailgunSignature`). Mailguns `token` gemmes i `webhook_nonces`, så samme webhook ikke kan genafspilles (replay attack giver `403`). Afsenderen tages fra `sender`, aldrig fra `Reply-To`, og teksten fra `stripped-text` eller `body-plain` (højst 4000 tegn). Bodyen må højst være 512 kB (sat i `app.js`)
- Fagbegreber i filen: webhook, HMAC-SHA1- og HMAC-SHA256-signatur, nonce mod replay attacks, idempotens, reverse proxy (offentlig vs. intern URL), ingen persondata i logs
- Afhænger af: `express`, `config.js`, `errors.js`, `db/pool.js`, `services/sms.js`, `services/email.js`, `services/conversations.js`, `services/notifications.js`

### backend/routes/chat.js
- Formål: `POST /api/chat`, Live Desk-chatten på hotellets hjemmeside, hvor AI'en svarer med det samme i browseren
- Browseren sender samtalen (højst 12 beskeder med rollerne `guest` og `ai`), som valideres på serveren. Er gæsten logget ind (gyldig `__Host-guest`-cookie og aktiv session), får AI'en gæstens seneste bekræftede booking med dekrypteret nøglebokskode og kan foreslå ændringer. Forslaget bliver til et bekræftelseslink via `services/pendingChanges.js`, så intet ændres, før gæsten klikker. Uden login svarer AI'en kun på generelle spørgsmål
- Beskyttet af `checkOrigin` (CSRF) og `chatLimiter` (25 pr. 15 min pr. IP i PostgreSQL), så chatten ikke kan bruges til at løbe AI-regningen op
- Fagbegreber i filen: valgfri autentificering, validering af input fra klienten, rate limiting, denial of wallet, mindste privilegium
- Afhænger af: `cookies.js`, `services/sessions.js`, `services/ai.js`, `services/pendingChanges.js`, `services/crypto.js`, `middleware/rateLimits.js`

### backend/routes/bookingChanges.js
- Formål: `POST /api/booking-changes/preview` og `POST /api/booking-changes/confirm` til siden Bekræft ændring (F16). Kræver ikke login. Tokenet i bodyen er adgangsbeviset
- Begge bruger POST med tokenet i JSON-bodyen, så tokenet aldrig står i en URL i Nginx' logs. `preview` viser før og efter uden at ændre noget. Først `confirm` udfører ændringen
- Afhænger af: `services/pendingChanges.js`

### backend/services/pendingChanges.js
- Formål: ventende bookingændringer med engangstoken (F16). AI'en ændrer aldrig bookingen selv. Den foreslår en ændring, og serveren laver et link, som gæsten skal klikke på
- `createPendingChange` laver et tilfældigt 128-bit token, gemmer kun SHA-256-hashen i `pending_changes` og giver linket `<PUBLIC_URL>/confirm-change.html#<token>`. Tokenet står efter `#`, så browseren ikke sender det til serveren, når siden hentes. Tokenet udløber efter 15 minutter og kan kun bruges én gang
- `previewPendingChange` viser før og efter. `confirmPendingChange` validerer igen (fx at hund er tilladt på værelset og prisen for hund), udfører ændringen i én transaktion, markerer tokenet som brugt, logger i `booking_changes` og lægger en bekræftelse i notifikationskøen
- Fagbegreber i filen: engangstoken (nonce), hashing af tokens, udløb, transaktioner, mindste privilegium (AI'en kan kun foreslå)
- Afhænger af: `db/pool.js`, `config.js`, `services/bookings.js`, `services/notifications.js`

### backend/services/notifications.js
- Formål: notifikationskøen i PostgreSQL (tabellen `notifications`). Webhooks, bookinger, engangskoder og personalesvar lægger udgående SMS'er og e-mails i køen, så HTTP-svaret kan sendes med det samme
- `enqueueNotification` kan køre inde i en transaktion, så beskeden kun kommer i køen, hvis resten lykkes. `claimNextQueuedNotification` reserverer den ældste besked med `FOR UPDATE SKIP LOCKED`, så samme besked ikke sendes to gange. Fejler afsendelsen, prøves igen op til 3 gange (`markNotificationFailed`). `updateDeliveryStatusByProviderId` opdaterer leveringsstatus fra Twilios status-webhook
- Fagbegreber i filen: asynkron kø, transaktioner, låsning af rækker, genforsøg
- Afhænger af: `db/pool.js`

### backend/services/email.js
- Formål: den eneste fil, der sender e-mail (SMTP gennem Mailgun med Nodemailer) og tjekker Mailguns webhook-signaturer
- Sender over port 2525 med STARTTLS, fordi DigitalOcean blokerer 25, 465 og 587. Med `EMAIL_DRY_RUN=true` simuleres afsendelsen, så man kan teste uden Mailgun-konto
- `verifyMailgunSignature` beregner HMAC-SHA256 af `timestamp + token` med `MAILGUN_WEBHOOK_SIGNING_KEY`, sammenligner med `crypto.timingSafeEqual` og afviser timestamps over 5 minutter
- Fagbegreber i filen: SMTP, STARTTLS, HMAC-SHA256, timing-angreb, replay attacks
- Afhænger af: `config.js`, `errors.js`

### backend/worker.js
- Formål: egen proces (startes én gang af PM2 eller med `npm run worker`), der arbejder i baggrunden, så webhooks og bookinger kan svare med det samme
- Hver runde (`runWorkerTick`): behandler én ubehandlet gæstebesked med AI'en (`processInboundMessageWithAi`) og sender én notifikation fra køen. SMS går gennem Twilio, e-mail gennem Mailgun. Engangskoder sendes med afsendernavnet `QuietDesk`, mens svar i samtaler sendes fra hotellets nummer, så gæsten kan svare. Er der ikke noget at lave, venter workeren 400-800 ms og spørger databasen igen (polling)
- Kører som én proces, så samme besked ikke behandles af to workers. Er Twilio, Mailgun eller Mistral nede, bliver opgaven i køen
- Fagbegreber i filen: baggrundsproces, kø, polling, asynkron kommunikation med tredjepartstjenester
- Afhænger af: `db/pool.js`, `services/sms.js`, `services/email.js`, `services/notifications.js`, `services/conversations.js`

### backend/routes/admin/conversations.js, stats.js, aiLog.js og knowledge.js
- Formål: personalets endpoints på admin-subdomænet. Alle kræver `requireAdminHost`, `requireAuth('staff')` og `requireRole('staff')`
- `conversations.js`: indbakken med statusfilter, én samtale med alle beskeder, overtagelse fra AI'en (`status = 'human'`) og svar til gæsten i samme kanal via notifikationskøen (F4, F5)
- `stats.js`: nøgletal for bookinger, ændringer, samtaler og AI-udfald (F13)
- `aiLog.js`: de seneste 50 AI-handlinger med udfald, vidensemner og svartider (F13)
- `knowledge.js`: læs, opret og ret hotellets godkendte viden, som AI'en svarer ud fra (F7)
- Afhænger af: `services/conversations.js` og middlewaret til login og admin-host

### tests/loginGrundlag.js
- Formål: tester login-grundlaget uden login-ruter. Skriver OK eller FEJL pr. test og afslutter med exit-kode 1, hvis noget fejler
- Tester: bcrypt (salt, cost, rigtigt og forkert password, samme svartid ved ukendt e-mail), validering (mass assignment, passwordlængde, E.164), JWT (ændret rolle, `alg: none`, forkert nøgle, udløb), cookie-flag, Origin-tjek mod den rigtige app og sessioner og regler i databasen
- Opretter en fiktiv testbruger (`testscript@example.com`) og sletter den igen
- Afhænger af: udviklingsdatabasen, `.env` og filerne i `backend/`

### tests/otpGrundlag.js
- Formål: tester grundlaget for engangskoder, før der findes ruter. Skriver OK eller FEJL pr. test og afslutter med exit-kode 1, hvis noget fejler
- Tester: at 1000 koder alle er præcis 6 cifre, at nuller bevares i starten af koden, og at 500 koder giver mange forskellige værdier
- Afhænger af: ingen database, kun `backend/services/otp.js`

### tests/aiGrundlag.js
- Formål: tester AI-grundlaget. Skriver OK eller FEJL pr. test og afslutter med exit-kode 1, hvis noget fejler
- Tester: at seed har lagt hotelviden ind, at æ, ø og å gemmes rigtigt, at nøgleboksens kode ikke står i hotelviden, at seed kan køres igen uden dubletter, og reglerne i `hotel_knowledge` (unikt emne, tom og for lang tekst). Testene i databasen kører i en transaktion, der rulles tilbage
- Tester i `mistral.js`: manglende nøgle, forkert nøgle (HTTP 401 fra Mistral) og ét rigtigt kald, der skal give gyldig JSON og antal tokens. Skriver model, tokens og svartid
- Afhænger af: udviklingsdatabasen med migrationer og seed, `AI_API_KEY` i `.env` og internetforbindelse

### tests/aiSvar.js
- Formål: tester `services/ai.js`. Skriver OK eller FEJL pr. test og afslutter med exit-kode 1, hvis noget fejler
- Del 1 (uden kald): `parseAiResult` med ugyldig JSON, ukendt udfald, tomt og for langt svar, links i svaret, ukendte id'er, svar uden hotelviden, andet afklarende spørgsmål og gyldige svar
- Del 1b (uden kald): svar ud fra bookingen med og uden booking og forslag til ændringer: gyldige forslag, `booking_id` fra serveren, forslag uden booking, andre felter, tomt forslag, forkert format på ankomsttid og hund
- Del 2 (uden betalte kald): forkert nøgle giver overdragelse med det faste svar og målt `ai_ms`. Forkert brug af `answerGuest` afvises, også en booking uden id
- Del 3 (12 kald til Mistral): sen ankomst og hund, kode til nøgleboksen, ukendt emne, prompt injection, uklart spørgsmål, uklart spørgsmål igen og et engelsk spørgsmål. Med en fiktiv booking: spørgsmål om bookingen, ny ankomsttid, tilføj hund og nye datoer (skal overdrages). Uden booking: ny ankomsttid (skal overdrages). Skriver udfald, emner, svartid, svaret og evt. forslaget, så man selv kan læse dem. AI-svar varierer lidt, så en enkelt fejl i del 3 skal vurderes
- Den fiktive booking findes kun i testscriptet, fordi tabellen `bookings` ikke er lavet endnu
- Afhænger af: udviklingsdatabasen med migrationer og seed, `AI_API_KEY` i `.env` og internetforbindelse

### tests/smsGrundlag.js
- Formål: tester `services/sms.js` og `routes/webhooks.js`. Standardkørsel bruger 0 Twilio-credits og kræver ingen database
- Tester: E.164-validering, afvisning af tom og for lang SMS, `dryRun`-afsendelse, HMAC-SHA1 signaturtjek, og rigtige HTTP POST-requests mod `/webhooks/twilio/sms` og `/webhooks/twilio/status` (gyldig signatur, forfalsket signatur, manglende signatur, ændret body og manglende felter). Med `--send +45...` sendes én rigtig test-SMS via Twilio
- Afhænger af: `backend/app.js`, `backend/services/sms.js` og `.env` (kun ved `--send`)

### tests/emailGrundlag.js
- Formål: tester `services/email.js` uden Mailgun-konto: afsendelse i dry-run, validering af e-mailadresser, HMAC-SHA256-signaturen (gyldig, forfalsket og manglende) og afvisning af timestamps over 5 minutter
- Afhænger af: `backend/services/email.js`

### tests/authRuter.js
- Formål: tester de rigtige HTTP-ruter til opret profil, login, min profil, logout og admin-login mod Express-appen. Opretter midlertidige testbrugere og sletter dem igen
- Afhænger af: udviklingsdatabasen (åben SSH-tunnel)

### tests/bookingsRuter.js
- Formål: tester ledighed og hele booking-flowet (F10, F11): prisen beregnes på serveren, mass assignment, idempotens, IDOR (en anden gæsts booking), ændring og afbestilling
- Afhænger af: udviklingsdatabasen med migrationer og seed

### tests/samtalerOgAdmin.js
- Formål: tester hele flowet med 0 SMS-credits: Twilio-webhook, idempotens, workeren (Mistral og notifikationskøen i dry-run), status-webhook og admin-indbakken med overtagelse, personalesvar, statistik, AI-log og hotelviden
- Afhænger af: udviklingsdatabasen og `AI_API_KEY`

### tests/chatMedAi.js
- Formål: interaktiv chat i terminalen direkte mod `services/ai.js`, så man kan prøve AI'en uden SMS. Med `--booking` får AI'en en fiktiv booking (F3, F16)
- Afhænger af: udviklingsdatabasen og `AI_API_KEY`

### tests/sikkerhedTest.js
- Formål: sikkerheds- og netværkstest mod produktionssiden (`https://quietdesk.live` og `https://admin.quietdesk.live`) til rapporten og den mundtlige prøve
- Tester: HTTP omdirigeres til HTTPS, sikkerhedsheaders (HSTS, CSP, nosniff, Referrer-Policy), at `X-Powered-By` er fjernet, `X-Instance` ved load balancing, caching af statiske filer og `no-store` på API og admin, CSRF fra fremmed `Origin`, admin-API på hoveddomænet, falsk Twilio-webhook og adgang uden cookie
- Afhænger af: at siden kører på serveren

### ecosystem.config.js
- Formål: PM2-opsætning på serveren. Starter `backend/server.js` to gange (`cnds-server-1` på port 3000 med `INSTANCE_NAME=app-1` og `cnds-server-2` på port 3001 med `app-2`) og `backend/worker.js` én gang (`cnds-worker`), alle med `NODE_ENV=production`. Nginx fordeler trafikken mellem de to server-instanser

### deploy/nginx/quietdesk-http.conf
- Formål: Nginx på port 80. Omdirigerer alle requests til `quietdesk.live`, `www` og `admin` til samme adresse med `https://` (301). Kun `/.well-known/acme-challenge/` svarer over HTTP, med filer fra `/var/www/certbot`, så Let's Encrypt kan kontrollere domænet
- Vigtigste funktioner: en `default_server`, der lukker forbindelsen uden svar (444), når Host-headeren ikke er et af vores navne, fx ved requests direkte til IP'en. Korte timeouts mod slowloris i http-konteksten, så de gælder for alle server blocks på port 80 og 443: `client_header_timeout 10s` (hele headeren skal være modtaget inden for 10 s, ellers lukkes forbindelsen, og 408 logges) og `client_body_timeout 10s` (højst 10 s mellem to læsninger af bodyen)
- Fagbegreber i filen: HTTP-statuskode 301, Host-header, HTTP-01-kontrol fra Let's Encrypt, DoS (slowloris)
- Afhænger af: intet. Virker, før der findes et certifikat

### deploy/nginx/quietdesk-https.conf
- Formål: Nginx på port 443. Afslutter TLS (1.2/1.3), load balancer requests med **round robin** mellem `127.0.0.1:3000` (`app-1`) og `127.0.0.1:3001` (`app-2`) med automatisk failover (`max_fails=2 fail_timeout=10s`), sætter sikkerhedsheaders (`Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`) og cacher kun offentligt indhold, mens `/api/` og `admin.quietdesk.live` altid får `Cache-Control: no-store`. På admin fjernes Express' egen `Cache-Control` (`proxy_hide_header`), så der kun sendes én header
- Web caching med `proxy_cache` (zonen `opally_cache`, filer i `/var/cache/nginx-quietdesk`, højst 100 MB) på `quietdesk.live`: de statiske filer (`/images/`, `/shared/`, `/css/`, `/js/`) caches 10 minutter i Nginx og 1 time i browseren (`max-age=3600`), og forsiden (`/` og `/index.html`) caches 1 minut i Nginx. Cachenøglen er domænet og stien uden query string, så tilfældige query strings ikke omgår cachen. Express' `Cache-Control: max-age=0` ignoreres (`proxy_ignore_headers`), ellers ville Nginx ikke cache noget. Svar med `Set-Cookie` caches aldrig. `proxy_cache_lock` sørger for, at kun én request ad gangen henter samme fil fra Node, og `proxy_cache_use_stale` sender den gamle kopi, hvis ingen Node-instans svarer. Headeren `X-Cache-Status` viser `HIT`, `MISS` eller `BYPASS`, og `?nocache=1` henter altid fra Node (til loadtest med og uden cache). Ved `HIT` er `X-Instance` den instans, der leverede den gemte kopi
- DoS-beskyttelse på både `quietdesk.live` og `admin.quietdesk.live` med fælles zoner pr. klient-IP: `limit_req` tillader 10 requests/s med en burst på 20 (`nodelay`), og `limit_conn` tillader 20 samtidige requests. Overskrides en grænse, svarer Nginx `429` uden at sende requesten til appen. Frontenden viser da "Uventet fejl (HTTP 429)", fordi svaret ikke er JSON. `/api/health` tælles i sin egen zone med 100 requests/s og en burst på 500 (to `map`'er giver hver request IP'en som nøgle i den ene zone og en tom nøgle, som ikke tælles, i den anden). Så kan ping og `tests/loadtest.js` måle svartid uden at blive afvist, mens en flood mod health stadig stoppes. Grænsen på 20 samtidige requests gælder også health, så en loadtest bør køre med højst 20 samtidige
- Fagbegreber i filen: reverse proxy, load balancing (round robin + failover), TLS-certifikat (`fullchain.pem`), sikkerhedsheaders (HSTS, CSP, nosniff, Referrer-Policy), web caching, DoS (rate limiting pr. IP, slowloris)
- Afhænger af: `quietdesk-http.conf`, som sætter timeouts mod slowloris for alle server blocks

### tests/loadtest.js
- Formål: sender N samtidige HTTP-requests mod en valgt URL (fx `https://quietdesk.live/api/health`), måler gennemsnitlig og p95 svartid og optæller fordelingen pr. `X-Instance`-header (`app-1` vs. `app-2`) til dokumentation af load balancing og failover (`pm2 stop cnds-server-1`)

### frontend/
- `shared/base.css`: fælles grundstil for begge hosts inkl. formularer, knapper, kort, fejl-/succesbeskeder, sidehoved og sidefod. Skarpe kanter og kun systemets skrifttyper
- `shared/api.js`: fælles `fetch()`-hjælper med `credentials: 'same-origin'`, JSON-håndtering, ekstra headers (fx `Idempotency-Key`) og `showMessage` via `textContent` (XSS-beskyttelse)
- `shared/logo.svg` og `shared/favicon.svg`: vektor-logo (`QuietDesk`) og favicon i den nordiske farvepalette
- `hotel/index.html` (+ `js/index.js`): forside med stemningsbillede (`images/hero-hotel.jpg`), interaktiv hurtig-søgebjælke og live værelseskort med billeder fra `/api/rooms/availability`
- `hotel/book.html` (+ `js/book.js`): booking-side med live ledighed, klikbare værelseskort, sticky opsummering, "Demo – ingen betaling" og `Idempotency-Key`
- `hotel/bookings.html` (+ `js/bookings.js`): oversigt over egne bookinger med redigering (`PATCH`) og afbestilling (`DELETE`)
- `hotel/login.html` (+ `js/login.js`) og `hotel/signup.html` (+ `js/signup.js`): gæstelogin og oprettelse af profil (`POST /api/auth/signup`)
- `hotel/profile.html` (+ `js/profile.js`): vis og ret egen profil (`GET` og `PATCH /api/me`), logout og bekræftelse af telefon og e-mail med 6-cifret kode (`send-phone-code`, `send-email-code` og `verify`)
- `hotel/confirm-change.html` (+ `js/confirm-change.js`): siden Bekræft ændring (F16). Læser tokenet efter `#`, henter før og efter med `POST /api/booking-changes/preview` og udfører først ændringen, når gæsten trykker Bekræft (`POST /api/booking-changes/confirm`)
- `hotel/js/live-desk.js`: Live Desk-chatten, der ligger på forsiden, Book, Mine bookinger og Min profil. Sender samtalen til `POST /api/chat` og viser svaret med `textContent`
- Betroede telefonnumre (F17) tilføjes og bekræftes på siden Mine bookinger (`js/bookings.js`)
- `hotel/css/hotel.css`: udseendet på hotellets sider, oven på `base.css`. Serveres på `/css/hotel.css`
- `admin/login.html` og `admin/inbox.html` (+ `admin/js/login.js` og `inbox.js`): personalets login og indbakken med samtaler
- `admin/conversation.html` (+ `js/conversation.js`): én samtale med alle beskeder, hvor personalet kan overtage og svare (F5)
- `admin/stats.html` (+ `js/stats.js`), `admin/ai-log.html` (+ `js/ai-log.js`) og `admin/knowledge.html` (+ `js/knowledge.js`): statistik, AI-log (F13) og redigering af hotelviden (F7)

## Endpoints
| Metode | Sti | Hvad den gør | Kræver login | Fil |
|---|---|---|---|---|
| GET | `/api/health` | Svarer `{ status, time, uptime_seconds }` | Nej | `backend/routes/health.js` |
| GET | `/api/rooms/availability` | Værelsestyper, ledighed og server-beregnet pris for en periode | Nej | `backend/routes/rooms.js` |
| POST | `/api/bookings` | Opretter booking med `Idempotency-Key` | Gæst | `backend/routes/bookings.js` |
| GET | `/api/bookings` | Egne bookinger | Gæst | `backend/routes/bookings.js` |
| GET | `/api/bookings/:id` | Én af egne bookinger (404 ved andres) | Gæst, ejer | `backend/routes/bookings.js` |
| PATCH | `/api/bookings/:id` | Ændrer ankomsttid, hund og/eller bemærkning | Gæst, ejer | `backend/routes/bookings.js` |
| DELETE | `/api/bookings/:id` | Afbestiller egen booking og frigiver nætter | Gæst, ejer | `backend/routes/bookings.js` |
| GET, POST | `/api/bookings/:id/trusted-contacts` | Læs eller tilføj betroet telefonnummer med SMS-OTP (F17) | Gæst, ejer | `backend/routes/bookings.js` |
| POST | `/api/bookings/:id/trusted-contacts/:contact_id/verify` | Bekræft betroet telefonnummer med 6-cifret kode (F17) | Gæst, ejer | `backend/routes/bookings.js` |
| DELETE | `/api/bookings/:id/trusted-contacts/:contact_id` | Fjern betroet telefonnummer | Gæst, ejer | `backend/routes/bookings.js` |
| POST | `/api/auth/signup` | Opretter gæsteprofil og sætter `__Host-guest` | Nej | `backend/routes/auth.js` |
| POST | `/api/auth/login` | Logger gæst ind og sætter `__Host-guest` | Nej | `backend/routes/auth.js` |
| POST | `/api/auth/logout` | Tilbagekalder gæstesession og rydder cookie | Gæst | `backend/routes/auth.js` |
| POST | `/api/auth/send-phone-code` | Sender 6-cifret SMS-engangskode via notifikationskøen (3 pr. 15 min) | Gæst | `backend/routes/auth.js` |
| POST | `/api/auth/send-email-code` | Sender 6-cifret e-mail-engangskode via notifikationskøen (3 pr. 15 min) | Gæst | `backend/routes/auth.js` |
| POST | `/api/auth/verify` | Verificerer 6-cifret kode med `timingSafeEqual` for telefon (`sms`) eller `email` | Gæst | `backend/routes/auth.js` |
| POST | `/api/booking-changes/preview` | Viser før/efter for ventende ændring ud fra 128-bit token i body | Nej (token) | `backend/routes/bookingChanges.js` |
| POST | `/api/booking-changes/confirm` | Udfører ventende ændring i én transaktion og markerer token som brugt | Nej (token) | `backend/routes/bookingChanges.js` |
| POST | `/api/chat` | Instant Live Desk web-chat med AI (valgfri gæstesession til booking og ændringslinks, 25 pr. 15 min) | Valgfri (gæst) | `backend/routes/chat.js` |
| GET | `/api/me` | Returnerer egen gæsteprofil | Gæst | `backend/routes/me.js` |
| PATCH | `/api/me` | Opdaterer navn, telefon og SMS-valg | Gæst | `backend/routes/me.js` |
| POST | `/api/admin/auth/login` | Logger personale ind og sætter `__Host-staff` | Nej (admin-host) | `backend/routes/admin/auth.js` |
| POST | `/api/admin/auth/logout` | Tilbagekalder personalesession og rydder cookie | Personale | `backend/routes/admin/auth.js` |
| GET | `/api/admin/auth/me` | Returnerer indlogget medarbejderprofil | Personale | `backend/routes/admin/auth.js` |
| GET | `/api/admin/conversations` | Indbakke med valgfrit statusfilter | Personale | `backend/routes/admin/conversations.js` |
| GET | `/api/admin/conversations/:id` | Samtale med alle beskeder | Personale | `backend/routes/admin/conversations.js` |
| POST | `/api/admin/conversations/:id/takeover` | Overtager samtalen fra AI (`status = 'human'`) | Personale | `backend/routes/admin/conversations.js` |
| POST | `/api/admin/conversations/:id/reply` | Svarer gæsten i samme kanal via notifikationskøen | Personale | `backend/routes/admin/conversations.js` |
| GET | `/api/admin/stats` | Statistik over bookinger, ændringer, samtaler og AI | Personale | `backend/routes/admin/stats.js` |
| GET | `/api/admin/ai-log` | Seneste 50 AI-handlinger med udfald og svartider | Personale | `backend/routes/admin/aiLog.js` |
| GET, POST, PUT | `/api/admin/knowledge` | Læs, opret og opdatér hotellets godkendte viden | Personale | `backend/routes/admin/knowledge.js` |
| POST | `/webhooks/twilio/sms` | Modtager indgående SMS fra Twilio og svarer med tomt TwiML | Twilio-signatur | `backend/routes/webhooks.js` |
| POST | `/webhooks/twilio/status` | Modtager leveringsstatus for udgående SMS fra Twilio | Twilio-signatur | `backend/routes/webhooks.js` |
| POST | `/webhooks/mailgun/inbound` | Modtager indgående e-mail fra Mailgun med HMAC-SHA256 og nonce-tjek | Mailgun-signatur + nonce | `backend/routes/webhooks.js` |

## Data
Hvad der gemmes, hvor det gemmes, og hvad der er krypteret eller hashet.

| Tabel | Indhold | Hashet eller beskyttet |
|---|---|---|
| `users` | Gæster og personale: rolle, navn, e-mail, telefon, bekræftelsestidspunkter, SMS-valg | Password kun som bcrypt-hash |
| `sessions` | Én række pr. login med udløb og evt. tilbagekaldelse | Session-id'et står også i den signerede JWT |
| `otp_codes` | Engangskoder med formål, kanal, udløb, forsøg og brug | Kun HMAC-SHA256 af koden |
| `hotel_knowledge` | Hotellets godkendte viden, ét emne pr. række. Fiktive data fra `seed.sql` | Ingen persondata eller koder |
| `schema_migrations` | Hvilke migrationer der er kørt | |

## Eksterne tjenester
Hvilke API'er appen kalder, hvad de bruges til, og hvordan fejl og ventetid håndteres.

| Tjeneste | Bruges til | Protokol | Fejl og ventetid | Fil |
|---|---|---|---|---|
| Mistral (`api.mistral.ai`) | AI-svar og forslag til ændringer til gæsten i SMS, e-mail og Live Desk-chatten | HTTPS POST med JSON. Nøglen fra `AI_API_KEY` i `Authorization: Bearer` | Timeout efter 15 sekunder. HTTP-fejl og netværksfejl kastes som fejl med forklaring | `backend/services/mistral.js` |
| Twilio (`api.twilio.com`) | Sender udgående SMS og leverer indgående SMS samt leveringsstatus via webhooks | HTTPS POST med HTTP Basic Auth udadtil og `X-Twilio-Signature` (HMAC-SHA1) indadtil | Validering af E.164 og længde før kald. Ugyldig webhook-signatur afvises med `403`. `SMS_DRY_RUN=true` simulerer uden kald | `backend/services/sms.js`, `backend/routes/webhooks.js` |
| Mailgun (SMTP port 2525 + Inbound Route) | Sender e-mails (svar, bekræftelser, nattevagt-advarsel) og modtager indgående gæste-e-mails | SMTP med STARTTLS på port 2525 (da DigitalOcean blokerer 25/465/587) og HTTPS POST med HMAC-SHA256 + `webhook_nonces` indadtil | Afviser gamle timestamps (> 5 min), ugyldig signatur og genbrugte tokens med `403`. `EMAIL_DRY_RUN=true` simulerer lokalt | `backend/services/email.js`, `backend/routes/webhooks.js` |

## Drift
Server, proceshåndtering, domæne, certifikat, og hvordan en ny version lægges op.

### Droplets
To Droplets hos DigitalOcean i London med Ubuntu 24.04. De ligger i samme VPC (privat net `10.106.0.0/20`) og taler sammen over den private IP. Login med SSH og password.

| Droplet | Privat IP | Indhold |
|---|---|---|
| App-Dropletten | `10.106.0.3` | Node 22, PM2, Nginx og Certbot. Appen ligger i `/opt/CNDS-Eksamen`. PostgreSQL-klienten (`psql`) er installeret til test |
| Database-Dropletten | `10.106.0.2` | PostgreSQL 16 |

### Domæne og DNS
- Domænet `quietdesk.live` er registreret hos name.com og peger på DigitalOceans nameservere (`ns1`, `ns2` og `ns3.digitalocean.com`). DNS-zonen ligger hos DigitalOcean
- A-records for `quietdesk.live`, `www` og `admin` peger på app-Droplettens offentlige IP
- Testet: alle tre navne svarer med app-Droplettens IP gennem 1.1.1.1 og 8.8.8.8

### App-Dropletten
- Appen er klonet fra GitHub til `/opt/CNDS-Eksamen` og installeret med `npm ci`
- `.env` ligger i `/opt/CNDS-Eksamen` med rettighederne `600` (kun root kan læse den). Den har `NODE_ENV=production`, `PORT=3000`, `PUBLIC_URL=https://quietdesk.live`, `ADMIN_URL=https://admin.quietdesk.live`, sin egen `JWT_SECRET` og `DATABASE_URL` til `opally`
- PM2 kører appen med `ecosystem.config.js`: to instanser af `server.js` (`cnds-server-1` på port 3000 og `cnds-server-2` på port 3001) bag Nginx og én `cnds-worker`. `pm2 save` og `pm2 startup` er kørt, så de tre processer starter igen efter en genstart. Kører PM2 ikke, svarer Nginx `502 Bad Gateway`
- Firewall (ufw): tillader 22, 80 og 443/tcp. Al anden indgående trafik afvises
- Testet udefra: port 22, 80 og 443 svarer. Port 3000 (Node) og 5432 svarer ikke
- En ny version lægges op med `cd /opt/CNDS-Eksamen`, `git pull`, `npm ci`, `npm run migrate` og `pm2 reload ecosystem.config.js`. Afprøvet ved opdateringen med Twilio-koden

### Twilio
- `.env` på app-Dropletten har `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` og `TWILIO_PHONE_NUMBER`. `SMS_DRY_RUN` er ikke `true`, så udgående SMS sendes rigtigt
- I Twilio-konsollen er "A message comes in" for hotellets nummer sat til Webhook `https://quietdesk.live/webhooks/twilio/sms` med HTTP POST. Adressen skal passe præcis til `PUBLIC_URL` + stien, ellers fejler signaturtjekket med `403`. Backup-adressen er tom
- Status-adressen `/webhooks/twilio/status` sættes ikke i konsollen. `sendSms()` sender den med som `statusCallback` ved hver SMS
- Testet: en SMS fra en mobil til Twilio-nummeret gav linjen `[Twilio webhook] Modtog SMS (SM...)` i `pm2 logs`. En POST uden signatur får `403`

### Nginx og HTTPS
Konfigurationen står i `deploy/nginx/` og er sat op på app-Dropletten med trinnene nedenfor (som root). Certifikatet er udstedt af Let's Encrypt, dækker `quietdesk.live`, `www` og `admin` og ligger i `/etc/letsencrypt/live/quietdesk.live/`.

1. Installér Nginx og Certbot: `apt install nginx certbot`
2. Lav mappen til Let's Encrypts kontrolfiler: `mkdir -p /var/www/certbot`
3. Kopiér `quietdesk-http.conf` til `/etc/nginx/sites-available/`, og link den: `ln -s /etc/nginx/sites-available/quietdesk-http.conf /etc/nginx/sites-enabled/`
4. Fjern Ubuntus standardside, som også er `default_server` på port 80: `rm /etc/nginx/sites-enabled/default`
5. Tjek og genindlæs: `nginx -t` og `systemctl reload nginx`
6. Når domænet kan slås op i DNS, hentes certifikatet. Let's Encrypt henter kontrolfilen over port 80, så det virker først, når DNS peger på Dropletten:
   `certbot certonly --webroot -w /var/www/certbot -d quietdesk.live -d www.quietdesk.live -d admin.quietdesk.live --deploy-hook "systemctl reload nginx"`
7. Kopiér og link `quietdesk-https.conf` på samme måde som i trin 3, og kør `nginx -t` og `systemctl reload nginx` igen
8. Test: `curl -I http://quietdesk.live` giver `301` til `https://`. `curl https://quietdesk.live/api/health` og `curl https://admin.quietdesk.live/api/health` svarer fra appen. `certbot renew --dry-run` tester fornyelsen. Certbot fornyer selv certifikatet (systemd-timer), og `--deploy-hook` genindlæser Nginx bagefter
9. Test DoS-beskyttelsen: `node tests/loadtest.js https://quietdesk.live/ 100 10` giver en del `429`, fordi grænsen er 10 requests/s pr. IP. Samme test mod `https://quietdesk.live/api/health` giver kun `200`, fordi health har sin egen, højere grænse. Slowloris testes fra en Linux- eller Mac-terminal med `nc quietdesk.live 80`, hvor man skriver `GET / HTTP/1.1` og venter: Nginx lukker forbindelsen efter cirka 10 sekunder
10. Test web cachingen: `curl -sI https://quietdesk.live/css/hotel.css` to gange. Første svar har `X-Cache-Status: MISS` og andet `HIT`. Med `?nocache=1` er svaret `BYPASS`. Efter en ny version af frontenden vises de nye filer efter højst 10 minutter, eller med det samme, hvis cachen tømmes med `rm -rf /var/cache/nginx-quietdesk/*` efterfulgt af `systemctl reload nginx`

Testet udefra: HTTP giver `301` til HTTPS. `/api/health` svarer på både `quietdesk.live` og `admin.quietdesk.live`. `www.quietdesk.live` omdirigeres til `quietdesk.live`. Requests direkte til IP'en lukkes uden svar på port 80 og får afbrudt TLS-handshaket på 443. `certbot renew --dry-run` lykkes

### Database-Dropletten
- Database `opally` med brugeren `opally_app`. Brugeren er ikke superbruger og kan ikke oprette databaser eller roller. Den må oprette tabeller i skemaet `public` (til migrationerne). Andre brugere har ingen adgang til databasen
- Passwordet til `opally_app` står kun i `/opt/CNDS-Eksamen/.env` på app-Dropletten som en del af `DATABASE_URL`: `postgresql://opally_app:<password>@10.106.0.2:5432/opally`
- `postgresql.conf`: `listen_addresses = 'localhost,10.106.0.2'`. PostgreSQL lytter ikke på den offentlige IP
- `pg_hba.conf`: `host opally opally_app 10.106.0.3/32 scram-sha-256`. Kun app-Dropletten må logge ind udefra, kun som `opally_app` og kun i `opally`
- Firewall (ufw): tillader SSH og port 5432/tcp fra `10.106.0.3`. Al anden indgående trafik afvises
- Testet: `psql` fra app-Dropletten forbinder som `opally_app` til `10.106.0.2`. `Test-NetConnection` til database-Droplettens offentlige IP på port 5432 fejler
- `npm run migrate` (4 migrationer) og `npm run seed` er kørt mod `opally` fra app-Dropletten
- Udviklingsdatabasen `opally_dev` med brugeren `opally_dev` er adskilt fra `opally`. Brugeren har de samme begrænsede rettigheder som `opally_app`, men kun i `opally_dev`. `pg_hba.conf`: `host opally_dev opally_dev 10.106.0.3/32 scram-sha-256`. Gruppen når den gennem SSH-tunnelen (se "Udviklingsdatabase via SSH-tunnel")
- Testet: gennem tunnelen er forbindelsen logget ind som `opally_dev` i `opally_dev`, og PostgreSQL ser klienten som `10.106.0.3`. `npm run migrate` (4 migrationer), `npm run seed` (13 emner) og `node tests/loginGrundlag.js` er kørt mod den

## Brug af AI i projektet
- Værktøjer i gruppen: Claude, Gemini og ChatGPT
- Udfyldes ærligt inden aflevering: hvad AI har lavet, hvad gruppen selv har lavet, og hvordan koden er kontrolleret
