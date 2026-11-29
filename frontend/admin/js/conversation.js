// Formål: viser beskedtråden for én samtale og lader personalet overtage og svare (F5).

const convId = new URLSearchParams(window.location.search).get('id');
const channelEl = document.getElementById('conv-channel');
const titleEl = document.getElementById('conv-title');
const statusEl = document.getElementById('conv-status');
const messageEl = document.getElementById('conv-message');
const threadEl = document.getElementById('chat-thread');
const takeoverBtn = document.getElementById('takeover-btn');
const replyForm = document.getElementById('reply-form');
const replyText = document.getElementById('reply-text');
const replyBtn = document.getElementById('reply-btn');
const logoutBtn = document.getElementById('logout-btn');

const SENDER_LABELS = { guest: 'Gæst', ai: 'AI-assistent', staff: 'Personale' };

function formatTime(iso) {
  return new Date(iso).toLocaleString('da-DK', {
    timeZone: 'Europe/Copenhagen',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function loadConversation() {
  if (!convId) {
    window.location.href = '/inbox.html';
    return;
  }

  try {
    const data = await window.OpallyApi.apiRequest('GET', `/api/admin/conversations/${encodeURIComponent(convId)}`);
    const c = data.conversation;

    channelEl.textContent = `${c.channel.toUpperCase()} · Samtale #${c.id}`;
    titleEl.textContent = c.guest_name ? `${c.guest_name} (${c.contact})` : c.contact;
    statusEl.textContent = c.status;
    takeoverBtn.hidden = c.status === 'human';

    threadEl.textContent = '';
    for (const m of data.messages) {
      const bubble = document.createElement('article');
      bubble.className = `chat-bubble is-${m.sender}`;

      const meta = document.createElement('div');
      meta.className = 'chat-meta';
      const senderSpan = document.createElement('strong');
      senderSpan.textContent = SENDER_LABELS[m.sender] || m.sender;
      const timeSpan = document.createElement('span');
      timeSpan.textContent = `${formatTime(m.created_at)} · ${m.delivery_status}`;
      meta.appendChild(senderSpan);
      meta.appendChild(timeSpan);

      const textP = document.createElement('p');
      textP.style.margin = '0';
      textP.textContent = m.text;

      bubble.appendChild(meta);
      bubble.appendChild(textP);
      threadEl.appendChild(bubble);
    }
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      window.location.href = '/login.html';
      return;
    }
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  }
}

takeoverBtn.addEventListener('click', async () => {
  window.OpallyApi.hideMessage(messageEl);
  takeoverBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', `/api/admin/conversations/${encodeURIComponent(convId)}/takeover`);
    window.OpallyApi.showMessage(messageEl, 'Du har nu overtaget samtalen fra AI.', 'success');
    await loadConversation();
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    takeoverBtn.disabled = false;
  }
});

replyForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);
  const text = replyText.value.trim();
  if (!text) return;

  replyBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', `/api/admin/conversations/${encodeURIComponent(convId)}/reply`, { text });
    replyText.value = '';
    window.OpallyApi.showMessage(messageEl, 'Svaret er lagt i notifikationskøen til afsendelse.', 'success');
    await loadConversation();
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    replyBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  await window.OpallyApi.apiRequest('POST', '/api/admin/auth/logout');
  window.location.href = '/login.html';
});

loadConversation();
