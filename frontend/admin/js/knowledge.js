// Formål: henter og redigerer hotellets godkendte viden på /knowledge.html (F7).

const listEl = document.getElementById('knowledge-list');
const messageEl = document.getElementById('knowledge-message');
const logoutBtn = document.getElementById('logout-btn');
const newForm = document.getElementById('new-knowledge-form');
const newTopicInput = document.getElementById('new-topic');
const newTextInput = document.getElementById('new-text');
const addBtn = document.getElementById('add-knowledge-btn');

function buildKnowledgeCard(item) {
  const card = document.createElement('form');
  card.className = 'card knowledge-card';

  const body = document.createElement('div');
  body.className = 'card-body';

  const title = document.createElement('h3');
  title.style.marginBottom = '0.25rem';
  title.textContent = `[#${item.id}] ${item.topic}`;

  const textarea = document.createElement('textarea');
  textarea.rows = 3;
  textarea.maxLength = 2000;
  textarea.value = item.text;
  textarea.required = true;

  const btn = document.createElement('button');
  btn.type = 'submit';
  btn.className = 'button';
  btn.textContent = 'Gem ændring';

  body.append(title, textarea, btn);
  card.appendChild(body);

  card.addEventListener('submit', async (event) => {
    event.preventDefault();
    window.OpallyApi.hideMessage(messageEl);
    btn.disabled = true;
    try {
      await window.OpallyApi.apiRequest('PUT', `/api/admin/knowledge/${encodeURIComponent(item.id)}`, {
        text: textarea.value.trim(),
      });
      window.OpallyApi.showMessage(messageEl, `Emnet "${item.topic}" er opdateret.`, 'success');
    } catch (err) {
      window.OpallyApi.showMessage(messageEl, err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  return card;
}

async function loadKnowledge() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/admin/knowledge');
    listEl.textContent = '';
    for (const item of data.items) {
      listEl.appendChild(buildKnowledgeCard(item));
    }
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      window.location.href = '/login.html';
      return;
    }
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  }
}

newForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);
  addBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/admin/knowledge', {
      topic: newTopicInput.value.trim(),
      text: newTextInput.value.trim(),
    });
    newTopicInput.value = '';
    newTextInput.value = '';
    window.OpallyApi.showMessage(messageEl, `Emnet "${data.item.topic}" er tilføjet.`, 'success');
    await loadKnowledge();
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    addBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  await window.OpallyApi.apiRequest('POST', '/api/admin/auth/logout');
  window.location.href = '/login.html';
});

loadKnowledge();
