// Formål: tester de rigtige HTTP-ruter til login, opret profil, min profil, logout
// og admin-login mod Express-appen og udviklingsdatabasen.
// Kør: node tests/authRuter.js (kræver åben SSH-tunnel til opally_dev).
// Opretter midlertidige testbrugere og sletter dem igen til sidst.

const http = require('http');
const pool = require('../backend/db/pool');
const { config } = require('../backend/config');
const app = require('../backend/app');
const { createStaffUser } = require('../backend/services/users');

const GUEST_EMAIL = 'test-auth-ruter-guest@example.com';
const STAFF_EMAIL = 'test-auth-ruter-staff@example.com';

let failures = 0;

function check(label, passed) {
  if (passed) {
    console.log(`  OK    ${label}`);
  } else {
    console.log(`  FEJL  ${label}`);
    failures++;
  }
}

// Starter appen på en tilfældig lokal port til testen.
function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

// Sender en HTTP-request med valgfrit Host, Origin, Cookie og JSON-body.
function request(port, { method, path, host, origin, cookie, body }) {
  return new Promise((resolve, reject) => {
    const headers = {};
    if (host) headers.Host = host;
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;

    let payload = null;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// Henter "navn=værdi" ud af Set-Cookie-headeren.
function extractCookiePair(setCookieHeaders, cookieName) {
  if (!Array.isArray(setCookieHeaders)) return null;
  const match = setCookieHeaders.find((h) => h.startsWith(`${cookieName}=`));
  if (!match) return null;
  return match.split(';')[0];
}

async function cleanup() {
  await pool.query('DELETE FROM users WHERE email IN ($1, $2)', [GUEST_EMAIL, STAFF_EMAIL]);
}

async function main() {
  await cleanup();
  const { server, port } = await startServer();

  const publicUrl = new URL(config.publicUrl);
  const adminUrl = new URL(config.adminUrl);

  try {
    console.log('Del 1: Gæste-signup, profil, opdatering og logout');

    // 1. Signup med mass assignment ('role': 'staff') skal afvises med 400
    const badSignup = await request(port, {
      method: 'POST',
      path: '/api/auth/signup',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: {
        name: 'Test Gæst',
        email: GUEST_EMAIL,
        phone: '+4512345678',
        password: 'HemmeligtPassword123',
        role: 'staff',
      },
    });
    check('POST /api/auth/signup afviser ekstra feltet role (400)', badSignup.status === 400);

    // 2. Gyldig signup giver 201 og sætter __Host-guest
    const signup = await request(port, {
      method: 'POST',
      path: '/api/auth/signup',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: {
        name: 'Test Gæst',
        email: GUEST_EMAIL,
        phone: '+4512345678',
        password: 'HemmeligtPassword123',
        sms_opt_in: true,
      },
    });
    const guestCookie = extractCookiePair(signup.headers['set-cookie'], '__Host-guest');
    check('POST /api/auth/signup opretter gæst (201) uden password_hash', signup.status === 201 && signup.json.user.role === 'guest' && !signup.json.user.password_hash);
    check('POST /api/auth/signup sætter __Host-guest cookie', Boolean(guestCookie));

    // 3. GET /api/me uden cookie afvises (401)
    const meNoCookie = await request(port, { method: 'GET', path: '/api/me', host: publicUrl.host });
    check('GET /api/me uden cookie giver 401', meNoCookie.status === 401);

    // 4. GET /api/me med cookie giver 200 og Cache-Control: no-store
    const meOk = await request(port, { method: 'GET', path: '/api/me', host: publicUrl.host, cookie: guestCookie });
    check('GET /api/me med gyldig cookie giver 200 og no-store', meOk.status === 200 && meOk.json.user.email === GUEST_EMAIL && meOk.headers['cache-control'] === 'no-store');

    // 5. PATCH /api/me opdaterer navn og sms_opt_in
    const patchMe = await request(port, {
      method: 'PATCH',
      path: '/api/me',
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: guestCookie,
      body: { name: 'Opdateret Gæst', sms_opt_in: false },
    });
    check('PATCH /api/me opdaterer navn og sms_opt_in (200)', patchMe.status === 200 && patchMe.json.user.name === 'Opdateret Gæst' && patchMe.json.user.sms_opt_in === false);

    // 6. Logout tilbagekalder sessionen, så gammel cookie ikke virker bagefter
    const logout = await request(port, {
      method: 'POST',
      path: '/api/auth/logout',
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: guestCookie,
    });
    check('POST /api/auth/logout giver 204', logout.status === 204);

    const replayAfterLogout = await request(port, { method: 'GET', path: '/api/me', host: publicUrl.host, cookie: guestCookie });
    check('Gammel cookie afvises efter logout med 401 (playback attack)', replayAfterLogout.status === 401);

    // 7. Login med forkert password og gyldigt password
    const wrongPass = await request(port, {
      method: 'POST',
      path: '/api/auth/login',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: { email: GUEST_EMAIL, password: 'ForkertPassword123' },
    });
    check('POST /api/auth/login med forkert password giver 401', wrongPass.status === 401);

    const loginOk = await request(port, {
      method: 'POST',
      path: '/api/auth/login',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: { email: GUEST_EMAIL, password: 'HemmeligtPassword123' },
    });
    check('POST /api/auth/login med rigtigt password giver 200', loginOk.status === 200 && Boolean(extractCookiePair(loginOk.headers['set-cookie'], '__Host-guest')));

    console.log('\nDel 2: Admin-host og personalelogin');

    await createStaffUser({ name: 'Nattevagt Test', email: STAFF_EMAIL, password: 'StaffPassword1234' });

    // 8. Admin-login via hoveddomænet skal afvises med 403
    const adminWrongHost = await request(port, {
      method: 'POST',
      path: '/api/admin/auth/login',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: { email: STAFF_EMAIL, password: 'StaffPassword1234' },
    });
    check('POST /api/admin/auth/login på hoveddomænet afvises med 403', adminWrongHost.status === 403);

    // 9. Gæst kan ikke logge ind i admin (401)
    const guestInAdmin = await request(port, {
      method: 'POST',
      path: '/api/admin/auth/login',
      host: adminUrl.host,
      origin: adminUrl.origin,
      body: { email: GUEST_EMAIL, password: 'HemmeligtPassword123' },
    });
    check('Gæst kan ikke logge ind på /api/admin/auth/login (401)', guestInAdmin.status === 401);

    // 10. Personale kan logge ind på admin-hosten og kalde /api/admin/auth/me
    const staffLogin = await request(port, {
      method: 'POST',
      path: '/api/admin/auth/login',
      host: adminUrl.host,
      origin: adminUrl.origin,
      body: { email: STAFF_EMAIL, password: 'StaffPassword1234' },
    });
    const staffCookie = extractCookiePair(staffLogin.headers['set-cookie'], '__Host-staff');
    check('POST /api/admin/auth/login sætter __Host-staff (200)', staffLogin.status === 200 && Boolean(staffCookie));

    const staffMe = await request(port, {
      method: 'GET',
      path: '/api/admin/auth/me',
      host: adminUrl.host,
      cookie: staffCookie,
    });
    check('GET /api/admin/auth/me med __Host-staff giver 200', staffMe.status === 200 && staffMe.json.user.role === 'staff');

    // 11. Personale-logout
    const staffLogout = await request(port, {
      method: 'POST',
      path: '/api/admin/auth/logout',
      host: adminUrl.host,
      origin: adminUrl.origin,
      cookie: staffCookie,
    });
    check('POST /api/admin/auth/logout giver 204', staffLogout.status === 204);

    const staffReplay = await request(port, {
      method: 'GET',
      path: '/api/admin/auth/me',
      host: adminUrl.host,
      cookie: staffCookie,
    });
    check('Gammel __Host-staff cookie afvises efter logout (401)', staffReplay.status === 401);
  } finally {
    await cleanup();
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }

  console.log();
  if (failures > 0) {
    console.log(`${failures} test(er) fejlede.`);
    process.exit(1);
  }
  console.log('Alle auth-rutetests er kørt uden fejl.');
}

main().catch((err) => {
  console.error('Fejl i auth-rutetesten:', err.message);
  process.exit(1);
});
