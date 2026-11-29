// Formål: tester værelsesledighed og hele booking-flowet (F10, F11):
// server-beregnet pris, mass assignment, idempotens, IDOR (anden gæsts booking),
// ændring (PATCH) og afbestilling (DELETE) med frigivelse af booking_nights.
// Kør: node tests/bookingsRuter.js (kræver åben SSH-tunnel, migration 005 og seed).

const http = require('http');
const pool = require('../backend/db/pool');
const { config } = require('../backend/config');
const app = require('../backend/app');

const GUEST_A = 'test-booking-a@example.com';
const GUEST_B = 'test-booking-b@example.com';

let failures = 0;

function check(label, passed) {
  if (passed) {
    console.log(`  OK    ${label}`);
  } else {
    console.log(`  FEJL  ${label}`);
    failures++;
  }
}

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function request(port, { method, path, host, origin, cookie, headers: extraHeaders, body }) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({}, extraHeaders || {});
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

function extractCookie(setCookie, name) {
  if (!Array.isArray(setCookie)) return null;
  const hit = setCookie.find((h) => h.startsWith(`${name}=`));
  return hit ? hit.split(';')[0] : null;
}

function futureDate(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function cleanup() {
  await pool.query('DELETE FROM users WHERE email IN ($1, $2)', [GUEST_A, GUEST_B]);
}

async function main() {
  await cleanup();
  const { server, port } = await startServer();
  const publicUrl = new URL(config.publicUrl);

  const checkIn = futureDate(5);
  const checkOut = futureDate(7); // 2 nætter

  try {
    console.log('Del 1: Værelsesledighed og server-beregnet pris');

    const avail = await request(port, {
      method: 'GET',
      path: `/api/rooms/availability?check_in=${checkIn}&check_out=${checkOut}&guests=2&dog=false`,
      host: publicUrl.host,
    });
    check('GET /api/rooms/availability svarer 200 med 3 værelsestyper', avail.status === 200 && avail.json.room_types.length === 3);

    const singleRoom = avail.json.room_types.find((r) => r.name === 'Enkeltværelse');
    const doubleRoom = avail.json.room_types.find((r) => r.name === 'Dobbeltværelse');
    check('Dobbeltværelse beregner 2 nætter korrekt på serveren (2390 kr.)', doubleRoom && doubleRoom.total_price === 2390);

    // Opret to testgæster
    const signupA = await request(port, {
      method: 'POST',
      path: '/api/auth/signup',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: { name: 'Gæst A', email: GUEST_A, phone: '+4511111111', password: 'TestPassword123' },
    });
    const cookieA = extractCookie(signupA.headers['set-cookie'], '__Host-guest');

    const signupB = await request(port, {
      method: 'POST',
      path: '/api/auth/signup',
      host: publicUrl.host,
      origin: publicUrl.origin,
      body: { name: 'Gæst B', email: GUEST_B, phone: '+4522222222', password: 'TestPassword123' },
    });
    const cookieB = extractCookie(signupB.headers['set-cookie'], '__Host-guest');

    console.log('\nDel 2: Oprettelse, sikkerhed og idempotens');

    // Pris sendt fra klienten skal afvises (mass assignment)
    const fakePrice = await request(port, {
      method: 'POST',
      path: '/api/bookings',
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: cookieA,
      headers: { 'Idempotency-Key': 'key-fake-price' },
      body: {
        room_type_id: doubleRoom.id,
        check_in: checkIn,
        check_out: checkOut,
        guests: 2,
        arrival_time: '18:00',
        total_price: 1,
      },
    });
    check('POST /api/bookings afviser total_price sendt fra klienten (400)', fakePrice.status === 400);

    // Hund på enkeltværelse afvises
    const dogOnSingle = await request(port, {
      method: 'POST',
      path: '/api/bookings',
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: cookieA,
      headers: { 'Idempotency-Key': 'key-dog-single' },
      body: {
        room_type_id: singleRoom.id,
        check_in: checkIn,
        check_out: checkOut,
        guests: 1,
        arrival_time: '18:00',
        dog: true,
      },
    });
    check('POST /api/bookings afviser hund på enkeltværelse (400)', dogOnSingle.status === 400);

    // Gyldig booking
    const createRes = await request(port, {
      method: 'POST',
      path: '/api/bookings',
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: cookieA,
      headers: { 'Idempotency-Key': 'key-valid-1' },
      body: {
        room_type_id: doubleRoom.id,
        check_in: checkIn,
        check_out: checkOut,
        guests: 2,
        arrival_time: '22:30',
        dog: false,
        note: 'Ankommer sent med tog',
      },
    });
    const bookingId = createRes.json && createRes.json.booking && createRes.json.booking.id;
    check('POST /api/bookings opretter booking (201) med server-beregnet pris 2390', createRes.status === 201 && createRes.json.booking.total_price === 2390);

    // Idempotens: samme nøgle giver 200 og samme booking-id
    const replayRes = await request(port, {
      method: 'POST',
      path: '/api/bookings',
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: cookieA,
      headers: { 'Idempotency-Key': 'key-valid-1' },
      body: {
        room_type_id: doubleRoom.id,
        check_in: checkIn,
        check_out: checkOut,
        guests: 2,
        arrival_time: '22:30',
        dog: false,
      },
    });
    check('Samme Idempotency-Key giver 200 og samme booking-id (idempotens)', replayRes.status === 200 && replayRes.json.booking.id === bookingId);

    console.log('\nDel 3: IDOR, ændring og afbestilling');

    // Gæst B må ikke se eller ændre Gæst A's booking
    const idorGet = await request(port, {
      method: 'GET',
      path: `/api/bookings/${bookingId}`,
      host: publicUrl.host,
      cookie: cookieB,
    });
    check('Anden gæst får 404 på GET /api/bookings/:id (IDOR)', idorGet.status === 404);

    // Gæst A tilføjer hund -> pris stiger med 2 * 150 = 300 kr. til 2690 kr.
    const patchRes = await request(port, {
      method: 'PATCH',
      path: `/api/bookings/${bookingId}`,
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: cookieA,
      body: { arrival_time: '23:15', dog: true, note: 'Tager hunden med' },
    });
    check('PATCH /api/bookings/:id opdaterer og genberegner totalpris til 2690 kr.', patchRes.status === 200 && patchRes.json.booking.total_price === 2690 && patchRes.json.booking.dog === true);

    // Afbestil booking -> frigiver booking_nights
    const delRes = await request(port, {
      method: 'DELETE',
      path: `/api/bookings/${bookingId}`,
      host: publicUrl.host,
      origin: publicUrl.origin,
      cookie: cookieA,
    });
    check('DELETE /api/bookings/:id sætter status til cancelled', delRes.status === 200 && delRes.json.booking.status === 'cancelled');

    const nightsLeft = await pool.query('SELECT COUNT(*)::int AS n FROM booking_nights WHERE booking_id = $1', [bookingId]);
    check('Afbestilling frigiver rækkerne i booking_nights', nightsLeft.rows[0].n === 0);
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
  console.log('Alle booking-rutetests er kørt uden fejl.');
}

main().catch((err) => {
  console.error('Fejl i booking-rutetesten:', err.message);
  process.exit(1);
});
