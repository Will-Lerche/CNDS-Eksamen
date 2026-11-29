// Formål: manuelt script til at oprette en personalebruger i databasen.
// Der er ingen offentlig oprettelse af personale i API'et, så nye medarbejdere
// oprettes herfra (lokalt gennem SSH-tunnelen eller direkte på app-Dropletten).
// Kør: node backend/scripts/createStaff.js "Navn" "email@quietdesk.live" "HemmeligtPassword123"

const pool = require('../db/pool');
const { createStaffUser } = require('../services/users');

async function main() {
  const [, , rawName, rawEmail, password] = process.argv;

  if (!rawName || !rawEmail || !password) {
    console.error('Brug: node backend/scripts/createStaff.js "Navn" "email@quietdesk.live" "PasswordMindst10Tegn"');
    process.exit(1);
  }

  const name = rawName.trim();
  const email = rawEmail.trim().toLowerCase();

  if (name.length === 0 || name.length > 100) {
    console.error('Fejl: Navn skal være mellem 1 og 100 tegn.');
    process.exit(1);
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    console.error('Fejl: Ugyldig e-mailadresse.');
    process.exit(1);
  }
  if (password.length < 10 || Buffer.byteLength(password, 'utf8') > 72) {
    console.error('Fejl: Password skal være mindst 10 tegn og højst 72 bytes.');
    process.exit(1);
  }

  const staff = await createStaffUser({ name, email, password });
  console.log(`Personalebruger oprettet (id: ${staff.id}, rolle: ${staff.role}).`);
}

main()
  .catch((err) => {
    console.error('Kunne ikke oprette personalebruger:', err.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
