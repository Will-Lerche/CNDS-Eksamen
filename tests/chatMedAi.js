// Formål: interaktiv terminal-chat direkte mod services/ai.js (Mistral + hotelviden
// fra PostgreSQL), så man kan skrive frit til AI-assistenten med 0 SMS-credits.
//
// Kræver: åben SSH-tunnel til udviklingsdatabasen og AI_API_KEY i .env.
// Kør uden booking:  node tests/chatMedAi.js
// Kør med booking:   node tests/chatMedAi.js --booking
// Skriv "ny" for at nulstille samtalen, eller "exit" for at afslutte.

const readline = require('readline/promises');
const { stdin: input, stdout: output } = require('process');
const pool = require('../backend/db/pool');
const { answerGuest } = require('../backend/services/ai');

// Fiktiv booking til test af F3 (oplysninger) og F16 (forslag til ændringer).
const SAMPLE_BOOKING = {
  id: 101,
  check_in: '2026-12-05',
  check_out: '2026-12-07',
  guests: 2,
  arrival_time: '21:00',
  dog: false,
  note: 'Stille værelse hvis muligt',
  total_price: 2400,
  status: 'confirmed',
};

async function main() {
  const useBooking = process.argv.includes('--booking');
  const rl = readline.createInterface({ input, output });
  let history = [];
  let clarificationUsed = false;

  console.log('--- QuietDesk AI-chat (0 SMS-credits) ---');
  console.log(useBooking ? 'Tilstand: Genkendt gæst MED fiktiv booking (#101)' : 'Tilstand: Ukendt afsender UDEN booking (brug --booking for at teste med booking)');
  console.log('Skriv en besked til hotellet. Skriv "ny" for ny samtale eller "exit" for at stoppe.\n');

  try {
    while (true) {
      const text = (await rl.question('Gæst > ')).trim();
      if (!text) {
        continue;
      }
      if (text.toLowerCase() === 'exit' || text.toLowerCase() === 'quit') {
        break;
      }
      if (text.toLowerCase() === 'ny') {
        history = [];
        clarificationUsed = false;
        console.log('--- Samtale nulstillet ---\n');
        continue;
      }

      history.push({ sender: 'guest', text });

      const result = await answerGuest(history, {
        clarificationAllowed: !clarificationUsed,
        booking: useBooking ? SAMPLE_BOOKING : undefined,
      });

      if (result.outcome === 'clarify') {
        clarificationUsed = true;
      }

      history.push({ sender: 'ai', text: result.reply });

      console.log(`\nAI   > ${result.reply}`);
      console.log(`       [udfald: ${result.outcome} | emner: ${JSON.stringify(result.knowledge_ids)} | tid: ${result.ai_ms} ms${result.fallback_reason ? ` | grund: ${result.fallback_reason}` : ''}]`);
      if (result.change) {
        console.log(`       [forslag til ændring: ${JSON.stringify(result.change)}]`);
      }
      console.log();
    }
  } finally {
    rl.close();
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Fejl i AI-chatten:', err.message);
  process.exit(1);
});
