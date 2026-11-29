// Formål: viser gæstens egne bookinger på /bookings.html med mulighed for at ændre
// ankomsttid, hund og bemærkning (PATCH /api/bookings/:id) eller afbestille (DELETE).
// Al bruger- og servertekst indsættes med textContent (aldrig innerHTML) mod XSS.

const listEl = document.getElementById('bookings-list');
const messageEl = document.getElementById('bookings-message');
const logoutBtn = document.getElementById('logout-btn');

function buildBookingCard(booking) {
  const card = document.createElement('article');
  card.className = 'booking-item';

  const img = document.createElement('img');
  img.src = booking.room_image_path;
  img.alt = booking.room_type_name;
  card.appendChild(img);

  const body = document.createElement('div');
  body.className = 'booking-item-body';

  const head = document.createElement('div');
  head.className = 'booking-item-head';

  const title = document.createElement('h2');
  title.style.margin = '0';
  title.style.fontSize = '1.45rem';
  title.textContent = `${booking.room_type_name} · Værelse ${booking.room_number}`;

  const statusTag = document.createElement('span');
  statusTag.className = booking.status === 'confirmed' ? 'tag' : 'tag tag-cancelled';
  statusTag.textContent = booking.status === 'confirmed' ? 'Bekræftet' : 'Afbestilt';

  head.appendChild(title);
  head.appendChild(statusTag);
  body.appendChild(head);

  const subtitle = document.createElement('p');
  subtitle.className = 'muted';
  subtitle.style.marginBottom = '0';
  subtitle.textContent = `Booking #${booking.id} · ${booking.check_in} til ${booking.check_out} (${booking.nights} nat${booking.nights === 1 ? '' : 'ter'})`;
  body.appendChild(subtitle);

  const meta = document.createElement('div');
  meta.className = 'booking-meta-grid';

  const col1 = document.createElement('div');
  col1.textContent = `Gæster: ${booking.guests} · Ankomst: kl. ${booking.arrival_time}`;

  const col2 = document.createElement('div');
  col2.textContent = `Hund: ${booking.dog ? 'Ja' : 'Nej'}`;

  const col3 = document.createElement('div');
  col3.textContent = `Totalpris: ${booking.total_price.toLocaleString('da-DK')} kr.`;

  meta.appendChild(col1);
  meta.appendChild(col2);
  meta.appendChild(col3);
  body.appendChild(meta);

  if (booking.note) {
    const noteP = document.createElement('p');
    noteP.className = 'muted';
    noteP.textContent = `Bemærkning: ${booking.note}`;
    body.appendChild(noteP);
  }

  if (booking.status === 'confirmed') {
    const actions = document.createElement('div');
    actions.className = 'form-actions';
    actions.style.marginTop = '1rem';

    const editToggleBtn = document.createElement('button');
    editToggleBtn.type = 'button';
    editToggleBtn.className = 'button button-outline';
    editToggleBtn.textContent = 'Ændr booking';

    const trustedToggleBtn = document.createElement('button');
    trustedToggleBtn.type = 'button';
    trustedToggleBtn.className = 'button button-outline';
    trustedToggleBtn.textContent = 'Betroede telefonnumre';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'button button-outline';
    cancelBtn.textContent = 'Afbestil';

    actions.appendChild(editToggleBtn);
    actions.appendChild(trustedToggleBtn);
    actions.appendChild(cancelBtn);
    body.appendChild(actions);

    // Panel til betroede telefonnumre (F17) med 6-cifret SMS-bekræftelse
    const trustedPanel = document.createElement('div');
    trustedPanel.className = 'booking-edit-panel';
    trustedPanel.hidden = true;

    const trustedIntro = document.createElement('p');
    trustedIntro.className = 'muted';
    trustedIntro.style.fontSize = '0.9rem';
    trustedIntro.textContent =
      'Tilføj en medrejsendes telefonnummer. De modtager en 6-cifret SMS-kode, og derefter kan de også spørge om bookingen på SMS.';
    trustedPanel.appendChild(trustedIntro);

    const trustedListEl = document.createElement('div');
    trustedListEl.style.display = 'grid';
    trustedListEl.style.gap = '0.5rem';
    trustedListEl.style.marginBottom = '0.85rem';
    trustedPanel.appendChild(trustedListEl);

    const addTrustedForm = document.createElement('form');
    addTrustedForm.style.display = 'flex';
    addTrustedForm.style.flexWrap = 'wrap';
    addTrustedForm.style.gap = '0.5rem';

    const phoneInput = document.createElement('input');
    phoneInput.type = 'tel';
    phoneInput.placeholder = '+4512345678';
    phoneInput.required = true;
    phoneInput.style.flex = '1';
    phoneInput.style.minWidth = '180px';
    phoneInput.style.padding = '0.55rem 0.75rem';
    phoneInput.style.border = '1px solid var(--color-border)';

    const addPhoneBtn = document.createElement('button');
    addPhoneBtn.type = 'submit';
    addPhoneBtn.className = 'button';
    addPhoneBtn.textContent = 'Tilføj & send kode';

    addTrustedForm.append(phoneInput, addPhoneBtn);
    trustedPanel.appendChild(addTrustedForm);
    body.appendChild(trustedPanel);

    async function loadTrustedList() {
      trustedListEl.textContent = 'Henter...';
      try {
        const res = await window.OpallyApi.apiRequest('GET', `/api/bookings/${booking.id}/trusted-contacts`);
        trustedListEl.textContent = '';
        if (res.contacts.length === 0) {
          const empty = document.createElement('span');
          empty.className = 'muted';
          empty.style.fontSize = '0.88rem';
          empty.textContent = 'Ingen betroede telefonnumre tilføjet endnu.';
          trustedListEl.appendChild(empty);
          return;
        }
        for (const c of res.contacts) {
          const row = document.createElement('div');
          row.style.display = 'flex';
          row.style.flexWrap = 'wrap';
          row.style.alignItems = 'center';
          row.style.justifyContent = 'space-between';
          row.style.gap = '0.5rem';
          row.style.padding = '0.55rem 0.75rem';
          row.style.background = 'var(--color-bg)';
          row.style.border = '1px solid var(--color-border)';

          const left = document.createElement('span');
          left.textContent = `${c.contact} · ${c.verified_at ? 'Bekræftet' : 'Afventer kode'}`;
          row.appendChild(left);

          const right = document.createElement('div');
          right.style.display = 'flex';
          right.style.gap = '0.4rem';
          right.style.alignItems = 'center';

          if (!c.verified_at) {
            const codeInput = document.createElement('input');
            codeInput.type = 'text';
            codeInput.inputMode = 'numeric';
            codeInput.maxLength = 6;
            codeInput.placeholder = '6-cifret kode';
            codeInput.style.width = '115px';
            codeInput.style.padding = '0.35rem 0.5rem';
            codeInput.style.border = '1px solid var(--color-border)';

            const verifyBtn = document.createElement('button');
            verifyBtn.type = 'button';
            verifyBtn.className = 'button';
            verifyBtn.style.padding = '0.35rem 0.7rem';
            verifyBtn.textContent = 'Bekræft';
            verifyBtn.addEventListener('click', async () => {
              window.OpallyApi.hideMessage(messageEl);
              try {
                await window.OpallyApi.apiRequest(
                  'POST',
                  `/api/bookings/${booking.id}/trusted-contacts/${c.id}/verify`,
                  { code: codeInput.value.trim() }
                );
                window.OpallyApi.showMessage(messageEl, `${c.contact} er nu bekræftet!`, 'success');
                await loadTrustedList();
              } catch (err) {
                window.OpallyApi.showMessage(messageEl, err.message, 'error');
              }
            });
            right.append(codeInput, verifyBtn);
          }

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'button button-outline';
          delBtn.style.padding = '0.35rem 0.7rem';
          delBtn.textContent = 'Fjern';
          delBtn.addEventListener('click', async () => {
            window.OpallyApi.hideMessage(messageEl);
            try {
              await window.OpallyApi.apiRequest('DELETE', `/api/bookings/${booking.id}/trusted-contacts/${c.id}`);
              await loadTrustedList();
            } catch (err) {
              window.OpallyApi.showMessage(messageEl, err.message, 'error');
            }
          });
          right.appendChild(delBtn);

          row.appendChild(right);
          trustedListEl.appendChild(row);
        }
      } catch (err) {
        trustedListEl.textContent = err.message;
      }
    }

    trustedToggleBtn.addEventListener('click', () => {
      trustedPanel.hidden = !trustedPanel.hidden;
      if (!trustedPanel.hidden) {
        loadTrustedList();
      }
    });

    addTrustedForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      window.OpallyApi.hideMessage(messageEl);
      addPhoneBtn.disabled = true;
      try {
        await window.OpallyApi.apiRequest('POST', `/api/bookings/${booking.id}/trusted-contacts`, {
          contact: phoneInput.value.trim(),
        });
        phoneInput.value = '';
        window.OpallyApi.showMessage(messageEl, 'Betroet nummer tilføjet – 6-cifret SMS-kode er sendt!', 'success');
        await loadTrustedList();
      } catch (err) {
        window.OpallyApi.showMessage(messageEl, err.message, 'error');
      } finally {
        addPhoneBtn.disabled = false;
      }
    });

    // Inline redigeringsformular (ankomsttid, hund, bemærkning)
    const editPanel = document.createElement('form');
    editPanel.className = 'booking-edit-panel';
    editPanel.hidden = true;

    const timeGroup = document.createElement('div');
    timeGroup.className = 'form-group';
    const timeLabel = document.createElement('label');
    timeLabel.textContent = 'Forventet ankomsttid';
    const timeInput = document.createElement('input');
    timeInput.type = 'time';
    timeInput.value = booking.arrival_time;
    timeInput.required = true;
    timeGroup.appendChild(timeLabel);
    timeGroup.appendChild(timeInput);
    editPanel.appendChild(timeGroup);

    const dogRow = document.createElement('label');
    dogRow.className = 'checkbox-row';
    const dogInput = document.createElement('input');
    dogInput.type = 'checkbox';
    dogInput.checked = Boolean(booking.dog);
    dogInput.disabled = !booking.dogs_allowed;
    const dogText = document.createElement('span');
    dogText.textContent = booking.dogs_allowed
      ? 'Medbringer hund (+150 kr./nat)'
      : 'Hund er ikke tilladt på denne værelsestype';
    dogRow.appendChild(dogInput);
    dogRow.appendChild(dogText);
    editPanel.appendChild(dogRow);

    const noteGroup = document.createElement('div');
    noteGroup.className = 'form-group';
    const noteLabel = document.createElement('label');
    noteLabel.textContent = 'Bemærkning';
    const noteInput = document.createElement('textarea');
    noteInput.rows = 2;
    noteInput.maxLength = 500;
    noteInput.value = booking.note || '';
    noteGroup.appendChild(noteLabel);
    noteGroup.appendChild(noteInput);
    editPanel.appendChild(noteGroup);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'button';
    saveBtn.textContent = 'Gem ændringer';
    editPanel.appendChild(saveBtn);

    body.appendChild(editPanel);

    editToggleBtn.addEventListener('click', () => {
      editPanel.hidden = !editPanel.hidden;
    });

    editPanel.addEventListener('submit', async (event) => {
      event.preventDefault();
      window.OpallyApi.hideMessage(messageEl);
      saveBtn.disabled = true;
      try {
        const patchBody = {
          arrival_time: timeInput.value,
          note: noteInput.value.trim(),
        };
        if (booking.dogs_allowed) {
          patchBody.dog = dogInput.checked;
        }
        await window.OpallyApi.apiRequest('PATCH', `/api/bookings/${booking.id}`, patchBody);
        window.OpallyApi.showMessage(messageEl, `Booking #${booking.id} er opdateret.`, 'success');
        await loadBookings();
      } catch (err) {
        window.OpallyApi.showMessage(messageEl, err.message, 'error');
        saveBtn.disabled = false;
      }
    });

    cancelBtn.addEventListener('click', async () => {
      if (!window.confirm(`Vil du afbestille booking #${booking.id}?`)) {
        return;
      }
      window.OpallyApi.hideMessage(messageEl);
      cancelBtn.disabled = true;
      try {
        await window.OpallyApi.apiRequest('DELETE', `/api/bookings/${booking.id}`);
        window.OpallyApi.showMessage(messageEl, `Booking #${booking.id} er afbestilt.`, 'success');
        await loadBookings();
      } catch (err) {
        window.OpallyApi.showMessage(messageEl, err.message, 'error');
        cancelBtn.disabled = false;
      }
    });
  }

  card.appendChild(body);
  return card;
}

async function loadBookings() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/bookings');
    listEl.textContent = '';

    if (data.bookings.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'card';
      const inner = document.createElement('div');
      inner.className = 'card-body';
      const p = document.createElement('p');
      p.textContent = 'Du har ingen bookinger endnu.';
      const link = document.createElement('a');
      link.className = 'button';
      link.href = '/book.html';
      link.textContent = 'Book dit første værelse';
      inner.appendChild(p);
      inner.appendChild(link);
      empty.appendChild(inner);
      listEl.appendChild(empty);
      return;
    }

    for (const booking of data.bookings) {
      listEl.appendChild(buildBookingCard(booking));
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
  logoutBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', '/api/auth/logout');
    window.location.href = '/login.html';
  } catch (_) {
    logoutBtn.disabled = false;
  }
});

loadBookings();
