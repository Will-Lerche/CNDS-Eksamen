// Formål: flydende Live Desk chat-widget ude i siden på hotellets sider.
// Giver instant AI-svar via POST /api/chat. Er gæsten logget ind, kender serveren
// automatisk gæstens booking (via __Host-guest-cookien) og kan generere klikbare
// bekræftelseslinks til ændringer. Al tekst indsættes med textContent (mod XSS).

(function initLiveDesk() {
  if (!window.OpallyApi) return;

  const history = [];
  let isBusy = false;

  // 1. Flydende åbn/luk-knap nederst til højre
  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'live-desk-toggle';
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.setAttribute('aria-controls', 'live-desk-panel');

  const dot = document.createElement('span');
  dot.className = 'live-desk-dot';
  const btnText = document.createElement('span');
  btnText.textContent = 'Live Desk';
  toggleBtn.append(dot, btnText);

  // 2. Selve chat-panelet
  const panel = document.createElement('section');
  panel.id = 'live-desk-panel';
  panel.className = 'live-desk-panel';
  panel.setAttribute('aria-label', 'Live Desk chat');
  panel.hidden = true;

  const head = document.createElement('div');
  head.className = 'live-desk-head';
  const headInfo = document.createElement('div');
  const headTitle = document.createElement('strong');
  headTitle.textContent = 'QuietDesk Live Desk';
  const statusEl = document.createElement('span');
  statusEl.className = 'live-desk-status';
  statusEl.textContent = 'Instant svar · Log ind for din booking';
  headInfo.append(headTitle, statusEl);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'live-desk-close';
  closeBtn.setAttribute('aria-label', 'Luk Live Desk');
  closeBtn.textContent = '×';
  head.append(headInfo, closeBtn);

  const messagesEl = document.createElement('div');
  messagesEl.className = 'live-desk-messages';

  // Hurtig-chips
  const chipsEl = document.createElement('div');
  chipsEl.className = 'live-desk-chips';
  const quickQuestions = [
    'Hvornår er der morgenmad?',
    'Har I sauna eller cykler?',
    'Må man have hund med?',
  ];

  // Input-formular
  const form = document.createElement('form');
  form.className = 'live-desk-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.maxLength = 600;
  input.placeholder = 'Skriv et spørgsmål...';
  input.setAttribute('aria-label', 'Skriv besked til Live Desk');
  input.required = true;

  const sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'button';
  sendBtn.textContent = 'Send';
  form.append(input, sendBtn);

  panel.append(head, messagesEl, chipsEl, form);
  document.body.append(toggleBtn, panel);

  function appendBubble(sender, text, confirmUrl) {
    const bubble = document.createElement('div');
    bubble.className = `ld-msg is-${sender}`;
    bubble.textContent = text;

    if (confirmUrl) {
      const br = document.createElement('br');
      const link = document.createElement('a');
      link.className = 'ld-confirm-link';
      link.href = confirmUrl;
      link.textContent = 'Gennemgå og bekræft ændring →';
      bubble.append(br, link);
    }

    messagesEl.appendChild(bubble);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return bubble;
  }

  // Velkomstbesked
  appendBubble('ai', 'Hej! Spørg mig om alt vedrørende QuietDesk Hotel – jeg svarer med det samme.');

  async function sendMessage(rawText) {
    const text = rawText.trim();
    if (!text || isBusy) return;

    isBusy = true;
    input.value = '';
    sendBtn.disabled = true;
    chipsEl.hidden = true;

    appendBubble('guest', text);
    history.push({ sender: 'guest', text });

    const typingBubble = appendBubble('ai', 'Skriver...');

    try {
      const data = await window.OpallyApi.apiRequest('POST', '/api/chat', {
        messages: history.slice(-12),
      });
      typingBubble.remove();
      appendBubble('ai', data.reply, data.confirm_url || null);
      history.push({ sender: 'ai', text: data.reply });

      if (data.logged_in) {
        statusEl.textContent = data.has_booking
          ? 'Logget ind · Din booking er tilknyttet'
          : 'Logget ind · Instant svar';
      }
    } catch (err) {
      typingBubble.remove();
      appendBubble('ai', err.message || 'Kunne ikke hente svar lige nu. Prøv igen.');
      history.pop();
    } finally {
      isBusy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  for (const q of quickQuestions) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'ld-chip';
    chip.textContent = q;
    chip.addEventListener('click', () => sendMessage(q));
    chipsEl.appendChild(chip);
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage(input.value);
  });

  function setOpen(open) {
    panel.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      input.focus();
    }
  }

  toggleBtn.addEventListener('click', () => setOpen(panel.hidden));
  closeBtn.addEventListener('click', () => setOpen(false));

  // Tjek diskret om gæsten er logget ind, så statuslinjen viser det med det samme.
  window.OpallyApi.apiRequest('GET', '/api/me')
    .then((data) => {
      if (data && data.user) {
        statusEl.textContent = `Logget ind som ${data.user.name} · Instant svar`;
      }
    })
    .catch(() => {});
})();
