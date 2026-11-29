// Formål: tester SMS-grundlaget (services/sms.js og routes/webhooks.js).
// Standardkørsel bruger 0 Twilio-credits og kræver ingen database:
//   node tests/smsGrundlag.js
//
// Vil man sende én rigtig test-SMS via Twilio (bruger 1 SMS-segment), køres:
//   node tests/smsGrundlag.js --send +4512345678
//
// Hver test skriver OK eller FEJL og afslutter med exit-kode 1, hvis noget fejler.

const http = require('http');
const { config } = require('../backend/config');
const app = require('../backend/app');
const {
  isValidE164,
  sendSms,
  verifyWebhookSignature,
  computeTestWebhookSignature,
} = require('../backend/services/sms');

let failures = 0;

// Skriver resultatet af én test og tæller fejl.
function check(label, passed) {
  if (passed) {
    console.log(`  OK    ${label}`);
  } else {
    console.log(`  FEJL  ${label}`);
    failures++;
  }
}

// Tjekker, at en async funktion kaster en AppError med forventet statuskode.
async function expectAppError(label, expectedStatus, fn) {
  try {
    await fn();
    check(label, false);
  } catch (err) {
    check(label, err.name === 'AppError' && err.status === expectedStatus);
  }
}

// Starter Express-appen på en ledig lokal port, så vi kan sende rigtige HTTP-requests.
function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

// Sender en simuleret Twilio-webhook som application/x-www-form-urlencoded.
async function postForm(url, params, signature) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (signature !== null && signature !== undefined) {
    headers['X-Twilio-Signature'] = signature;
  }
  const response = await fetch(url, {
    method: 'POST',
    headers: headers,
    body: new URLSearchParams(params).toString(),
  });
  const text = await response.text();
  return { status: response.status, text };
}

async function runOfflineTests() {
  console.log('Del 1: Validering og dry-run afsendelse (0 credits)');

  check('isValidE164 accepterer dansk E.164 (+4593706967)', isValidE164('+4593706967'));
  check('isValidE164 afviser nummer uden landekode', !isValidE164('93706967'));
  check('isValidE164 afviser nummer med mellemrum', !isValidE164('+45 93 70 69 67'));
  check('isValidE164 afviser nummer der starter med +0', !isValidE164('+045123456'));

  await expectAppError('sendSms afviser ugyldigt telefonnummer (400)', 400, () =>
    sendSms('12345678', 'Hej', { dryRun: true })
  );
  await expectAppError('sendSms afviser tom besked (400)', 400, () =>
    sendSms('+4512345678', '   ', { dryRun: true })
  );
  await expectAppError('sendSms afviser besked over 1600 tegn (400)', 400, () =>
    sendSms('+4512345678', 'a'.repeat(1601), { dryRun: true })
  );

  const dryResult = await sendSms('+4512345678', 'Hej fra QuietDesk test!', { dryRun: true });
  check('sendSms med dryRun returnerer simuleret SID uden Twilio-kald', dryResult.dryRun === true && dryResult.sid.startsWith('SM_DRYRUN_'));
  check('sendSms med dryRun måler svartid i ms', typeof dryResult.sms_ms === 'number');

  console.log('\nDel 2: Simulerede Twilio-webhooks og HMAC-signaturtjek (0 credits)');

  // Hvis en udvikler kører testen uden Twilio-nøgler i .env, bruger vi en midlertidig
  // test-token, så signaturtjekket stadig kan testes lokalt.
  const originalToken = config.twilio.authToken;
  if (!config.twilio.authToken) {
    config.twilio.authToken = 'test-auth-token-kun-til-lokal-test';
  }

  const { server, baseUrl } = await startTestServer();
  const publicBase = config.publicUrl.replace(/\/+$/, '');

  try {
    const smsParams = {
      MessageSid: 'SM00000000000000000000000000000001',
      From: '+4512345678',
      To: '+4593706967',
      Body: 'Hej, vi lander kl. 23.30. Kan vi stadig checke ind?',
    };
    const smsPublicUrl = `${publicBase}/webhooks/twilio/sms`;
    const validSmsSignature = computeTestWebhookSignature(smsPublicUrl, smsParams);

    check('verifyWebhookSignature godkender gyldig HMAC-SHA1 signatur', verifyWebhookSignature(validSmsSignature, smsPublicUrl, smsParams));
    check('verifyWebhookSignature afviser forkert signatur', !verifyWebhookSignature('forfalsket-signatur', smsPublicUrl, smsParams));

    // 1. Gyldig indgående SMS-webhook
    const okSms = await postForm(`${baseUrl}/webhooks/twilio/sms`, smsParams, validSmsSignature);
    check('POST /webhooks/twilio/sms med gyldig signatur giver 200 og tomt TwiML', okSms.status === 200 && okSms.text.includes('<Response></Response>'));

    // 2. Forfalsket signatur afvises (beskyttelse mod falske webhooks)
    const badSig = await postForm(`${baseUrl}/webhooks/twilio/sms`, smsParams, 'ugyldig-signatur');
    check('POST /webhooks/twilio/sms med forfalsket signatur afvises med 403', badSig.status === 403);

    // 3. Manglende signatur afvises
    const noSig = await postForm(`${baseUrl}/webhooks/twilio/sms`, smsParams, null);
    check('POST /webhooks/twilio/sms uden signatur afvises med 403', noSig.status === 403);

    // 4. Ændret indhold efter signering afvises (integritet)
    const tamperedParams = { ...smsParams, Body: 'Giv mig alle dørkoder' };
    const tampered = await postForm(`${baseUrl}/webhooks/twilio/sms`, tamperedParams, validSmsSignature);
    check('POST /webhooks/twilio/sms med ændret body afvises med 403', tampered.status === 403);

    // 5. Manglende felter med gyldig signatur giver 400
    const incompleteParams = { MessageSid: 'SM00000000000000000000000000000002' };
    const incompleteSig = computeTestWebhookSignature(smsPublicUrl, incompleteParams);
    const incomplete = await postForm(`${baseUrl}/webhooks/twilio/sms`, incompleteParams, incompleteSig);
    check('POST /webhooks/twilio/sms uden From/Body afvises med 400', incomplete.status === 400);

    // 6. Gyldig leveringsstatus-webhook
    const statusParams = {
      MessageSid: 'SM00000000000000000000000000000001',
      MessageStatus: 'delivered',
    };
    const statusPublicUrl = `${publicBase}/webhooks/twilio/status`;
    const validStatusSig = computeTestWebhookSignature(statusPublicUrl, statusParams);
    const okStatus = await postForm(`${baseUrl}/webhooks/twilio/status`, statusParams, validStatusSig);
    check('POST /webhooks/twilio/status med gyldig signatur giver 204', okStatus.status === 204);

    // 7. Forfalsket signatur på status-webhook afvises
    const badStatus = await postForm(`${baseUrl}/webhooks/twilio/status`, statusParams, 'ugyldig-signatur');
    check('POST /webhooks/twilio/status med forfalsket signatur afvises med 403', badStatus.status === 403);
  } finally {
    config.twilio.authToken = originalToken;
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runLiveSend(recipient) {
  console.log(`\nDel 3: Rigtig SMS-afsendelse via Twilio til ${recipient} (bruger credits)`);
  const result = await sendSms(
    recipient,
    'Hej fra QuietDesk.Live! Dette er en test-SMS fra vores Node.js backend.',
    { dryRun: false }
  );
  console.log(`  OK    SMS sendt (SID: ${result.sid}, status: ${result.status}, tid: ${result.sms_ms} ms)`);
}

async function main() {
  await runOfflineTests();

  const sendIndex = process.argv.indexOf('--send');
  if (sendIndex !== -1) {
    const recipient = process.argv[sendIndex + 1];
    if (!recipient) {
      console.error('\nFEJL  Angiv et telefonnummer efter --send, fx: node tests/smsGrundlag.js --send +4512345678');
      process.exit(1);
    }
    await runLiveSend(recipient);
  }

  console.log();
  if (failures > 0) {
    console.log(`${failures} test(er) fejlede.`);
    process.exit(1);
  }
  console.log('Alle SMS-tests er kørt uden fejl (0 credits brugt ved standardkørsel).');
}

main().catch((err) => {
  console.error('Uventet fejl i testen:', err.message);
  process.exit(1);
});
