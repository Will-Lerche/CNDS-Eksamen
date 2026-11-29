// Formål: tester Mailgun e-mail-grundlaget uden at bruge en rigtig Mailgun-konto:
// dry-run afsendelse, validering af e-mailadresse, HMAC-SHA256 signaturverifikation
// og afvisning af gamle timestamps (> 5 min).
// Kør: node tests/emailGrundlag.js

const { config } = require('../backend/config');
const {
  isValidEmail,
  sendEmail,
  computeMailgunSignature,
  verifyMailgunSignature,
} = require('../backend/services/email');

let failures = 0;

function check(label, passed) {
  if (passed) {
    console.log(`  OK    ${label}`);
  } else {
    console.log(`  FEJL  ${label}`);
    failures++;
  }
}

async function main() {
  const prevKey = config.mailgun.webhookSigningKey;
  config.mailgun.webhookSigningKey = 'test-mailgun-signing-key-til-lokal-test';

  try {
    check('isValidEmail accepterer gyldig e-mail', isValidEmail('gaest@example.com'));
    check('isValidEmail afviser ugyldig e-mail', !isValidEmail('ikke-en-mail'));

    const res = await sendEmail('gaest@example.com', 'Test', 'Hej fra QuietDesk!', { dryRun: true });
    check('sendEmail med dryRun returnerer simuleret messageId', res.dryRun === true && res.messageId.includes('@quietdesk.live'));

    const nowTs = String(Math.floor(Date.now() / 1000));
    const token = 'tilfaeldig-mailgun-token-12345';
    const validSig = computeMailgunSignature(nowTs, token);

    check('verifyMailgunSignature godkender gyldig HMAC-SHA256', verifyMailgunSignature(nowTs, token, validSig));
    check('verifyMailgunSignature afviser forfalsket signatur', !verifyMailgunSignature(nowTs, token, '0'.repeat(64)));

    // 10 minutter gammelt timestamp skal afvises mod replay attacks
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const oldSig = computeMailgunSignature(oldTs, token);
    check('verifyMailgunSignature afviser udløbet timestamp (> 5 min)', !verifyMailgunSignature(oldTs, token, oldSig));
  } finally {
    config.mailgun.webhookSigningKey = prevKey;
  }

  console.log();
  if (failures > 0) {
    console.log(`${failures} test(er) fejlede.`);
    process.exit(1);
  }
  console.log('Alle e-mail-grundlagstests er kørt uden fejl.');
}

main().catch((err) => {
  console.error('Fejl i e-mail-testen:', err.message);
  process.exit(1);
});
