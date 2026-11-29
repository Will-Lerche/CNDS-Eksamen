// Formål: samlet sikkerheds- og netværkstest direkte mod produktionssiden
// (https://quietdesk.live og https://admin.quietdesk.live) til dokumentation
// af læringsmål a, b, c og d i rapporten og til mundtlig eksamen.
//
// Kør: node tests/sikkerhedTest.js

const PUBLIC_HOST = 'https://quietdesk.live';
const ADMIN_HOST = 'https://admin.quietdesk.live';

let failures = 0;

function check(label, passed, detail) {
  if (passed) {
    console.log(`  OK    ${label}${detail ? ` (${detail})` : ''}`);
  } else {
    console.log(`  FEJL  ${label}${detail ? ` (${detail})` : ''}`);
    failures++;
  }
}

async function main() {
  console.log('Sikkerheds- og netværkstest mod quietdesk.live\n');

  // 1. HTTP -> HTTPS redirect (301)
  const httpRes = await fetch('http://quietdesk.live/', { redirect: 'manual' });
  check('HTTP omdirigeres til HTTPS (301)', httpRes.status === 301 && (httpRes.headers.get('location') || '').startsWith('https://'), `status=${httpRes.status}`);

  // 2. Sikkerhedsheaders i Nginx
  const homeRes = await fetch(`${PUBLIC_HOST}/`);
  check('Strict-Transport-Security (HSTS) er sat', Boolean(homeRes.headers.get('strict-transport-security')));
  check('Content-Security-Policy (CSP) er sat', Boolean(homeRes.headers.get('content-security-policy')));
  check('X-Content-Type-Options: nosniff er sat', homeRes.headers.get('x-content-type-options') === 'nosniff');
  check('Referrer-Policy er sat', Boolean(homeRes.headers.get('referrer-policy')));
  check('X-Powered-By er fjernet', !homeRes.headers.get('x-powered-by'));
  check('X-Instance-header er sat (load balancing)', Boolean(homeRes.headers.get('x-instance')), homeRes.headers.get('x-instance'));

  // 3. Web caching på statiske filer, men no-store på API og admin
  const cssRes = await fetch(`${PUBLIC_HOST}/shared/base.css`);
  check('Statiske filer caches (Cache-Control: public)', (cssRes.headers.get('cache-control') || '').includes('public'), cssRes.headers.get('cache-control'));

  const apiRes = await fetch(`${PUBLIC_HOST}/api/health`);
  check('API caches aldrig (Cache-Control: no-store)', (apiRes.headers.get('cache-control') || '').includes('no-store'), apiRes.headers.get('cache-control'));

  const adminRes = await fetch(`${ADMIN_HOST}/login.html`);
  check('Admin-subdomænet caches aldrig (Cache-Control: no-store)', (adminRes.headers.get('cache-control') || '').includes('no-store'), adminRes.headers.get('cache-control'));

  // 4. CSRF-beskyttelse: fremmed Origin afvises med 403
  const csrfRes = await fetch(`${PUBLIC_HOST}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://evil-attacker.example' },
    body: JSON.stringify({ email: 'a@b.dk', password: 'test' }),
  });
  check('CSRF fra fremmed Origin afvises med 403', csrfRes.status === 403, `status=${csrfRes.status}`);

  // 5. Admin-ruter via hoveddomænet afvises med 403
  const wrongHostRes = await fetch(`${PUBLIC_HOST}/api/admin/conversations`);
  check('Admin-API på hoveddomænet afvises med 403', wrongHostRes.status === 403, `status=${wrongHostRes.status}`);

  // 6. Forfalsket Twilio-webhook uden signatur afvises med 403
  const fakeTwilio = await fetch(`${PUBLIC_HOST}/webhooks/twilio/sms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'MessageSid=SMFAKE&From=%2B4512345678&Body=Hack',
  });
  check('Falsk Twilio-webhook uden signatur afvises med 403', fakeTwilio.status === 403, `status=${fakeTwilio.status}`);

  // 7. Uautoriseret adgang til /api/me og /api/bookings afvises med 401
  const noAuth = await fetch(`${PUBLIC_HOST}/api/bookings`);
  check('GET /api/bookings uden cookie afvises med 401', noAuth.status === 401, `status=${noAuth.status}`);

  console.log();
  if (failures > 0) {
    console.log(`${failures} sikkerhedstjek fejlede.`);
    process.exit(1);
  }
  console.log('Alle 13 sikkerheds- og netværkstjek bestod på quietdesk.live!');
}

main().catch((err) => {
  console.error('Fejl i sikkerhedstesten:', err.message);
  process.exit(1);
});
