// Formål: henter og viser statistik på /stats.html fra GET /api/admin/stats (F13).

const bookingStatsEl = document.getElementById('booking-stats');
const aiStatsEl = document.getElementById('ai-stats');
const messageEl = document.getElementById('stats-message');
const logoutBtn = document.getElementById('logout-btn');

function addStatBox(container, value, label) {
  const box = document.createElement('div');
  box.className = 'stat-box';
  const val = document.createElement('span');
  val.className = 'stat-value';
  val.textContent = String(value);
  const lbl = document.createElement('span');
  lbl.className = 'stat-label';
  lbl.textContent = label;
  box.appendChild(val);
  box.appendChild(lbl);
  container.appendChild(box);
}

async function loadStats() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/admin/stats');
    const { bookings, booking_changes: changes, conversations, ai } = data.stats;

    bookingStatsEl.textContent = '';
    addStatBox(bookingStatsEl, bookings.confirmed, 'Bekræftede bookinger');
    addStatBox(bookingStatsEl, bookings.cancelled, 'Afbestilte bookinger');
    addStatBox(bookingStatsEl, changes.changed, 'Bookingændringer');
    addStatBox(bookingStatsEl, `${bookings.confirmed_revenue.toLocaleString('da-DK')} kr.`, 'Bekræftet omsætning');

    aiStatsEl.textContent = '';
    addStatBox(aiStatsEl, conversations.total, 'Samtaler i alt');
    addStatBox(aiStatsEl, conversations.waiting, 'Venter på personale');
    addStatBox(aiStatsEl, ai.answered, 'Besvaret af AI');
    addStatBox(aiStatsEl, `${ai.avg_ai_ms} ms`, 'Gns. AI-svartid');
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      window.location.href = '/login.html';
      return;
    }
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  }
}

logoutBtn.addEventListener('click', async () => {
  await window.OpallyApi.apiRequest('POST', '/api/admin/auth/logout');
  window.location.href = '/login.html';
});

loadStats();
