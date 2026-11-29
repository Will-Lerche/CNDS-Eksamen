// Formål: henter personalets indbakke på /inbox.html med filter på status (F4).

const staffNameEl = document.getElementById('staff-name');
const logoutBtn = document.getElementById('logout-btn');
const listEl = document.getElementById('inbox-list');
const messageEl = document.getElementById('inbox-message');
const filterBtns = document.querySelectorAll('.filter-tab');

let currentStatus = '';

const STATUS_LABELS = {
  ai: { text: 'AI svarer', cls: 'tag' },
  waiting: { text: 'Venter på personale', cls: 'tag tag-waiting' },
  human: { text: 'Overtaget', cls: 'tag tag-human' },
  closed: { text: 'Lukket', cls: 'tag' },
};

function buildRow(conv) {
  const link = document.createElement('a');
  link.className = 'inbox-row';
  link.href = `/conversation.html?id=${encodeURIComponent(conv.id)}`;

  const left = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = conv.guest_name
    ? `${conv.guest_name} (${conv.contact})`
    : conv.contact;

  const summary = document.createElement('p');
  summary.className = 'muted';
  summary.style.margin = '0.25rem 0 0';
  summary.textContent = conv.summary || 'Ingen forhåndsvisning';

  left.appendChild(title);
  left.appendChild(summary);

  const right = document.createElement('div');
  right.style.textAlign = 'right';

  const statusInfo = STATUS_LABELS[conv.status] || { text: conv.status, cls: 'tag' };
  const badge = document.createElement('span');
  badge.className = statusInfo.cls;
  badge.textContent = statusInfo.text;

  const meta = document.createElement('div');
  meta.className = 'muted';
  meta.style.fontSize = '0.8rem';
  meta.style.marginTop = '0.35rem';
  const delivery = conv.last_delivery_status ? ` · ${conv.last_delivery_status}` : '';
  meta.textContent = `${conv.channel.toUpperCase()} · ${conv.message_count} besked${conv.message_count === 1 ? '' : 'er'}${delivery}`;

  right.appendChild(badge);
  right.appendChild(meta);

  link.appendChild(left);
  link.appendChild(right);
  return link;
}

async function loadInbox() {
  window.OpallyApi.hideMessage(messageEl);
  const query = currentStatus ? `?status=${encodeURIComponent(currentStatus)}` : '';
  try {
    const data = await window.OpallyApi.apiRequest('GET', `/api/admin/conversations${query}`);
    listEl.textContent = '';

    if (data.conversations.length === 0) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Ingen samtaler i denne kategori endnu.';
      listEl.appendChild(p);
      return;
    }

    for (const conv of data.conversations) {
      listEl.appendChild(buildRow(conv));
    }
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      window.location.href = '/login.html';
      return;
    }
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  }
}

async function init() {
  try {
    const me = await window.OpallyApi.apiRequest('GET', '/api/admin/auth/me');
    staffNameEl.textContent = me.user.name;
  } catch (_) {
    window.location.href = '/login.html';
    return;
  }
  await loadInbox();
}

for (const btn of filterBtns) {
  btn.addEventListener('click', () => {
    for (const other of filterBtns) other.classList.remove('is-active');
    btn.classList.add('is-active');
    currentStatus = btn.dataset.status || '';
    loadInbox();
  });
}

logoutBtn.addEventListener('click', async () => {
  await window.OpallyApi.apiRequest('POST', '/api/admin/auth/logout');
  window.location.href = '/login.html';
});

init();
