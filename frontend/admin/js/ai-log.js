// Formål: henter og viser AI-loggen på /ai-log.html fra GET /api/admin/ai-log (F13).

const tbody = document.getElementById('log-body');
const messageEl = document.getElementById('log-message');
const logoutBtn = document.getElementById('logout-btn');

function formatTime(iso) {
  return new Date(iso).toLocaleString('da-DK', {
    timeZone: 'Europe/Copenhagen',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function loadLog() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/admin/ai-log');
    tbody.textContent = '';

    if (data.actions.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'muted';
      td.textContent = 'Ingen AI-handlinger logget endnu.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const a of data.actions) {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      tdTime.textContent = formatTime(a.created_at);

      const tdConv = document.createElement('td');
      const link = document.createElement('a');
      link.href = `/conversation.html?id=${encodeURIComponent(a.conversation_id)}`;
      link.textContent = `#${a.conversation_id} (${a.channel.toUpperCase()})`;
      tdConv.appendChild(link);

      const tdMsg = document.createElement('td');
      tdMsg.textContent = a.guest_message;

      const tdOut = document.createElement('td');
      const tag = document.createElement('span');
      tag.className = a.outcome === 'handover' ? 'tag tag-waiting' : 'tag';
      tag.textContent = a.outcome;
      tdOut.appendChild(tag);

      const tdIds = document.createElement('td');
      tdIds.textContent = (a.knowledge_ids || []).join(', ') || '–';

      const tdMs = document.createElement('td');
      tdMs.textContent = `${a.ai_ms} ms (total ${a.total_ms} ms)`;

      tr.append(tdTime, tdConv, tdMsg, tdOut, tdIds, tdMs);
      tbody.appendChild(tr);
    }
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

loadLog();
