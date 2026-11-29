// Formål: enkelt loadtest- og failover-script til at måle svartid og se
// fordelingen mellem app-1 og app-2 via headeren X-Instance (læringsmål b).
//
// Eksempler:
//   node tests/loadtest.js https://quietdesk.live/api/health 100 10
//   node tests/loadtest.js https://quietdesk.live/api/rooms/availability 60 6
//
// Under testen kan man køre `pm2 stop cnds-server-1` på app-Dropletten for at
// dokumentere failover (Nginx sender automatisk al trafik videre til app-2).

const targetUrl = process.argv[2] || 'https://quietdesk.live/api/health';
const totalRequests = Number(process.argv[3]) || 60;
const concurrency = Number(process.argv[4]) || 6;

async function main() {
  console.log(`Starter loadtest: ${totalRequests} requests (${concurrency} samtidige) mod ${targetUrl}\n`);

  const durations = [];
  const instances = {};
  const statuses = {};
  let nextIndex = 0;
  let errors = 0;

  const startedAll = Date.now();

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= totalRequests) break;

      const t0 = Date.now();
      try {
        const res = await fetch(targetUrl);
        await res.text();
        durations.push(Date.now() - t0);

        const inst = res.headers.get('x-instance') || 'ukendt';
        instances[inst] = (instances[inst] || 0) + 1;
        statuses[res.status] = (statuses[res.status] || 0) + 1;
      } catch (err) {
        errors++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const totalMs = Date.now() - startedAll;
  durations.sort((a, b) => a - b);
  const avg = durations.length ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : 0;
  const p95 = durations.length ? durations[Math.floor(durations.length * 0.95)] : 0;

  console.log('Resultat:');
  console.log(`  Samlet tid:      ${totalMs} ms (${(totalRequests / (totalMs / 1000)).toFixed(1)} req/sek)`);
  console.log(`  Gns. svartid:    ${avg} ms (p95: ${p95} ms)`);
  console.log(`  Statuskoder:     ${JSON.stringify(statuses)} (netværksfejl: ${errors})`);
  console.log(`  X-Instance:      ${JSON.stringify(instances)}`);
}

main().catch((err) => {
  console.error('Loadtest fejlede:', err.message);
  process.exit(1);
});
