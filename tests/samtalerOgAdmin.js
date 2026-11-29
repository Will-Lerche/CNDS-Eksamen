// Formål: tester hele Opally-kerneflowet med 0 SMS-credits:
// Twilio SMS webhook -> idempotens -> worker (Mistral AI + notifikationskø i dry-run)
// -> leveringsstatus webhook -> admin-indbakke, overtagelse, personalesvar, stats, AI-log og viden.
//
// Kør: node tests/samtalerOgAdmin.js (kræver åben SSH-tunnel, migration 006 og AI_API_KEY).

const http = require('http');
const pool = require('../backend/db/pool');
const { config } = require('../backend/config');
const app = require('../backend/app');
const { computeTestWebhookSignature } = require('../backend/services/sms');
const { createStaffUser } = require('../backend/services/users');
const { runWorkerTick } = require('../backend/worker');

const TEST_PHONE = '+4599887766';
const TEST_STAFF_EMAIL = 'test-admin-flow@example.com';
const TEST_SID = 'SM_TEST_E2E_00000000000000000001';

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

function request(port, { method, path, host, origin, cookie, contentType, headers: extraHeaders, body }) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({}, extraHeaders || {});
    if (host) headers.Host = host;
    if (origin) headers.Origin = origin;
    if (cookie) headers.Cookie = cookie;

    let payload = null;
    if (body !== undefined) {
      if (contentType === 'application/x-www-form-urlencoded') {
        payload = new URLSearchParams(body).toString();
        headers['Content-Type'] = contentType;
      } else {
        payload = JSON.stringify(body);
        headers['Content-Type'] = 'application/json';
      }
      headers['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, text: raw, json });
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

async function cleanup() {
  await pool.query('DELETE FROM conversations WHERE contact = $1', [TEST_PHONE]);
  await pool.query('DELETE FROM notifications WHERE recipient = $1', [TEST_PHONE]);
  await pool.query('DELETE FROM users WHERE email = $1', [TEST_STAFF_EMAIL]);
}

async function main() {
  await cleanup();

  // Tving dry-run under testen, så der bruges 0 Twilio-credits!
  const prevDryRun = config.smsDryRun;
  const prevToken = config.twilio.authToken;
  config.smsDryRun = true;
  if (!config.twilio.authToken) {
    config.twilio.authToken = 'test-auth-token-til-e2e';
  }

  const { server, port } = await startServer();
  const publicUrl = new URL(config.publicUrl);
  const adminUrl = new URL(config.adminUrl);
  const publicBase = config.publicUrl.replace(/\/+$/, '');

  try {
    console.log('Del 1: Indgående Twilio SMS-webhook og idempotens (0 credits)');

    const smsParams = {
      MessageSid: TEST_SID,
      From: TEST_PHONE,
      To: '+4593706967',
      Body: 'Hej! Vi lander først kl. 23.30. Kan vi stadig checke ind, og må vi have hund med?',
    };
    const smsUrl = `${publicBase}/webhooks/twilio/sms`;
    const sig = computeTestWebhookSignature(smsUrl, smsParams);

    const hook1 = await request(port, {
      method: 'POST',
      path: '/webhooks/twilio/sms',
      host: publicUrl.host,
      contentType: 'application/x-www-form-urlencoded',
      headers: { 'X-Twilio-Signature': sig },
      body: smsParams,
    });
    check('POST /webhooks/twilio/sms gemmer SMS og svarer 200 TwiML', hook1.status === 200 && hook1.text.includes('<Response></Response>'));

    // Send nøjagtig samme webhook igen -> må ikke oprette en dublet
    await request(port, {
      method: 'POST',
      path: '/webhooks/twilio/sms',
      host: publicUrl.host,
      contentType: 'application/x-www-form-urlencoded',
      headers: { 'X-Twilio-Signature': sig },
      body: smsParams,
    });
    const msgCount = await pool.query('SELECT COUNT(*)::int AS n FROM messages WHERE external_id = $1', [TEST_SID]);
    check('Samme MessageSid to gange gemmes kun én gang (idempotens)', msgCount.rows[0].n === 1);

    console.log('\nDel 2: Worker kører Mistral AI og sender via notifikationskø (dry-run)');

    // Kør workeren 2 ticks: tick 1 behandler med AI + lægger i kø og sender (eller tick 2 sender)
    await runWorkerTick();
    await runWorkerTick();

    const notifRes = await pool.query(
      'SELECT * FROM notifications WHERE recipient = $1 ORDER BY id DESC LIMIT 1',
      [TEST_PHONE]
    );
    const notif = notifRes.rows[0];
    check('Notifikation oprettet og sendt i dry-run med simuleret provider_id', Boolean(notif && notif.status === 'sent' && notif.provider_id.startsWith('SM_DRYRUN_')));

    // Simuler leveringsstatus-webhook fra Twilio ('delivered')
    const statusParams = { MessageSid: notif.provider_id, MessageStatus: 'delivered' };
    const statusUrl = `${publicBase}/webhooks/twilio/status`;
    const statusSig = computeTestWebhookSignature(statusUrl, statusParams);
    const statusHook = await request(port, {
      method: 'POST',
      path: '/webhooks/twilio/status',
      host: publicUrl.host,
      contentType: 'application/x-www-form-urlencoded',
      headers: { 'X-Twilio-Signature': statusSig },
      body: statusParams,
    });
    check('POST /webhooks/twilio/status giver 204', statusHook.status === 204);

    const deliveredCheck = await pool.query('SELECT status FROM notifications WHERE id = $1', [notif.id]);
    check('Leveringsstatus opdateret til delivered i databasen', deliveredCheck.rows[0].status === 'delivered');

    console.log('\nDel 3: Admin-indbakke, overtagelse, personalesvar, stats, AI-log og viden');

    await createStaffUser({ name: 'Test Admin', email: TEST_STAFF_EMAIL, password: 'AdminPassword123' });
    const staffLogin = await request(port, {
      method: 'POST',
      path: '/api/admin/auth/login',
      host: adminUrl.host,
      origin: adminUrl.origin,
      body: { email: TEST_STAFF_EMAIL, password: 'AdminPassword123' },
    });
    const staffCookie = extractCookie(staffLogin.headers['set-cookie'], '__Host-staff');
    check('Personale kan logge ind i admin (200)', staffLogin.status === 200 && Boolean(staffCookie));

    const inbox = await request(port, {
      method: 'GET',
      path: '/api/admin/conversations',
      host: adminUrl.host,
      cookie: staffCookie,
    });
    const conv = inbox.json && inbox.json.conversations.find((c) => c.contact === TEST_PHONE);
    check('Samtalen vises i GET /api/admin/conversations', inbox.status === 200 && Boolean(conv));

    const takeover = await request(port, {
      method: 'POST',
      path: `/api/admin/conversations/${conv.id}/takeover`,
      host: adminUrl.host,
      origin: adminUrl.origin,
      cookie: staffCookie,
    });
    check('POST /takeover sætter status til human', takeover.status === 200 && takeover.json.conversation.status === 'human');

    const reply = await request(port, {
      method: 'POST',
      path: `/api/admin/conversations/${conv.id}/reply`,
      host: adminUrl.host,
      origin: adminUrl.origin,
      cookie: staffCookie,
      body: { text: 'Hej! Vi har noteret jeres sene ankomst. Velkommen!' },
    });
    check('POST /reply opretter personalebesked og lægger i køen (201)', reply.status === 201);

    const stats = await request(port, { method: 'GET', path: '/api/admin/stats', host: adminUrl.host, cookie: staffCookie });
    check('GET /api/admin/stats svarer 200 med nøgletal', stats.status === 200 && Boolean(stats.json.stats.ai));

    const aiLog = await request(port, { method: 'GET', path: '/api/admin/ai-log', host: adminUrl.host, cookie: staffCookie });
    check('GET /api/admin/ai-log indeholder AI-handlingen', aiLog.status === 200 && aiLog.json.actions.some((a) => a.conversation_id === conv.id));

    const knowledge = await request(port, { method: 'GET', path: '/api/admin/knowledge', host: adminUrl.host, cookie: staffCookie });
    check('GET /api/admin/knowledge returnerer hotelviden', knowledge.status === 200 && knowledge.json.items.length >= 10);
  } finally {
    config.smsDryRun = prevDryRun;
    config.twilio.authToken = prevToken;
    await cleanup();
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }

  console.log();
  if (failures > 0) {
    console.log(`${failures} test(er) fejlede.`);
    process.exit(1);
  }
  console.log('Alle samtale-, worker- og admin-tests er kørt uden fejl (0 SMS-credits brugt).');
}

main().catch((err) => {
  console.error('Fejl i testen:', err.message);
  process.exit(1);
});
