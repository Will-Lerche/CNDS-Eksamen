// Formål: viser før/efter-oversigt for en ventende bookingændring på /confirm-change.html
// og udfører først ændringen, når gæsten klikker "Bekræft ændring" (F16).

const titleEl = document.getElementById('page-title');
const subtitleEl = document.getElementById('booking-subtitle');
const messageEl = document.getElementById('change-message');
const diffEl = document.getElementById('diff-container');
const confirmActions = document.getElementById('confirm-actions');
const doneActions = document.getElementById('done-actions');
const confirmBtn = document.getElementById('confirm-btn');

// Læs tokenet fra fragmentet (#<token>), som browseren aldrig sender ved GET.
const token = window.location.hash ? window.location.hash.slice(1).trim() : '';

function addDiffRow(label, beforeVal, afterVal) {
  const row = document.createElement('div');
  const changed = beforeVal !== afterVal;

  const strong = document.createElement('strong');
  strong.textContent = `${label}: `;
  row.appendChild(strong);

  const text = document.createElement('span');
  if (changed) {
    text.textContent = `${beforeVal}  →  ${afterVal}`;
    text.style.color = 'var(--color-accent)';
    text.style.fontWeight = '600';
  } else {
    text.textContent = `${beforeVal} (uændret)`;
    text.className = 'muted';
  }
  row.appendChild(text);
  diffEl.appendChild(row);
}

function renderDiff(before, after) {
  diffEl.textContent = '';
  addDiffRow('Ankomsttid', `kl. ${before.arrival_time}`, `kl. ${after.arrival_time}`);
  addDiffRow('Hund', before.dog ? 'Ja' : 'Nej', after.dog ? 'Ja' : 'Nej');
  addDiffRow('Bemærkning', before.note || 'Ingen', after.note || 'Ingen');
  addDiffRow(
    'Totalpris',
    `${before.total_price.toLocaleString('da-DK')} kr.`,
    `${after.total_price.toLocaleString('da-DK')} kr.`
  );
  diffEl.hidden = false;
}

async function loadPreview() {
  if (!token) {
    subtitleEl.textContent = '';
    window.OpallyApi.showMessage(messageEl, 'Linket mangler et bekræftelsestoken.', 'error');
    return;
  }

  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/booking-changes/preview', { token });
    const b = data.booking;
    subtitleEl.textContent = `Booking #${b.id} · ${b.room_type_name} (værelse ${b.room_number}) · ${b.check_in} til ${b.check_out}`;
    renderDiff(data.before, data.after);
    confirmActions.hidden = false;
  } catch (err) {
    subtitleEl.textContent = '';
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  }
}

confirmBtn.addEventListener('click', async () => {
  window.OpallyApi.hideMessage(messageEl);
  confirmBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/booking-changes/confirm', { token });
    titleEl.textContent = 'Ændringen er foretaget';
    renderDiff(data.before, data.after);
    window.OpallyApi.showMessage(
      messageEl,
      `Booking #${data.booking_id} er nu opdateret.`,
      'success'
    );
    confirmActions.hidden = true;
    doneActions.hidden = false;
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
    confirmBtn.disabled = false;
  }
});

loadPreview();
