// Formål: interaktiv booking-side på /book.html.
// Henter live ledighed og server-beregnet pris fra GET /api/rooms/availability
// og sender POST /api/bookings med en unik Idempotency-Key-header.

const checkInInput = document.getElementById('check-in');
const checkOutInput = document.getElementById('check-out');
const guestsSelect = document.getElementById('guests');
const dogCheckbox = document.getElementById('dog');
const roomsList = document.getElementById('rooms-list');
const messageEl = document.getElementById('booking-message');

const summaryRoomName = document.getElementById('summary-room-name');
const summaryDates = document.getElementById('summary-dates');
const summaryMeta = document.getElementById('summary-meta');
const summaryDogRow = document.getElementById('summary-dog-row');
const summaryDogFee = document.getElementById('summary-dog-fee');
const summaryTotal = document.getElementById('summary-total');

const bookingForm = document.getElementById('booking-form');
const arrivalInput = document.getElementById('arrival-time');
const noteInput = document.getElementById('note');
const confirmBtn = document.getElementById('confirm-btn');
const loginNotice = document.getElementById('login-notice');

const workspaceEl = document.getElementById('booking-workspace');
const confirmationEl = document.getElementById('confirmation-section');
const confirmTitle = document.getElementById('confirm-title');
const confirmDetails = document.getElementById('confirm-details');

const navBookings = document.getElementById('nav-bookings');
const navAccount = document.getElementById('nav-account');

let isLoggedIn = false;
let currentAvailability = null;
let selectedRoomTypeId = null;
let idempotencyKey = createIdempotencyKey();

function createIdempotencyKey() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return `bk-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatDateOffset(daysFromToday) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function initFromQueryParams() {
  const params = new URLSearchParams(window.location.search);
  const today = formatDateOffset(0);

  checkInInput.min = today;
  checkInInput.value = params.get('check_in') || formatDateOffset(1);
  checkOutInput.min = formatDateOffset(1);
  checkOutInput.value = params.get('check_out') || formatDateOffset(3);

  const guestsParam = params.get('guests');
  if (guestsParam && ['1', '2', '3', '4'].includes(guestsParam)) {
    guestsSelect.value = guestsParam;
  }

  const roomTypeParam = params.get('room_type_id');
  if (roomTypeParam) {
    selectedRoomTypeId = Number(roomTypeParam);
  }
}

async function checkLoginStatus() {
  try {
    await window.OpallyApi.apiRequest('GET', '/api/me');
    isLoggedIn = true;
    navBookings.hidden = false;
    navAccount.href = '/profile.html';
    navAccount.textContent = 'Min profil';
    loginNotice.hidden = true;
  } catch (_) {
    isLoggedIn = false;
    loginNotice.hidden = false;
  }
  updateSummary();
}

function buildSelectableRoomCard(rt) {
  const card = document.createElement('article');
  card.className = 'select-room-card';
  if (!rt.bookable) {
    card.classList.add('is-unavailable');
  }
  if (rt.id === selectedRoomTypeId && rt.bookable) {
    card.classList.add('is-selected');
  }

  const img = document.createElement('img');
  img.src = rt.image_path;
  img.alt = rt.name;
  card.appendChild(img);

  const body = document.createElement('div');
  body.className = 'select-room-body';

  const top = document.createElement('div');
  top.className = 'select-room-top';

  const info = document.createElement('div');
  const title = document.createElement('h3');
  title.textContent = rt.name;
  info.appendChild(title);

  const desc = document.createElement('p');
  desc.className = 'muted';
  desc.style.fontSize = '0.9rem';
  desc.textContent = rt.description;
  info.appendChild(desc);

  const priceBox = document.createElement('div');
  priceBox.className = 'select-room-price';
  const totalStrong = document.createElement('strong');
  totalStrong.textContent = `${rt.total_price.toLocaleString('da-DK')} kr.`;
  const perNight = document.createElement('span');
  perNight.className = 'muted';
  perNight.style.fontSize = '0.82rem';
  perNight.textContent = `${rt.price_per_night.toLocaleString('da-DK')} kr./nat`;
  priceBox.appendChild(totalStrong);
  priceBox.appendChild(perNight);

  top.appendChild(info);
  top.appendChild(priceBox);
  body.appendChild(top);

  const tags = document.createElement('div');
  tags.className = 'room-card-tags';
  tags.style.marginBottom = '0';

  if (rt.size_sqm) {
    const sizeTag = document.createElement('span');
    sizeTag.className = 'tag';
    sizeTag.textContent = `${rt.size_sqm} m²`;
    tags.appendChild(sizeTag);
  }

  const capTag = document.createElement('span');
  capTag.className = 'tag';
  capTag.textContent = `Maks ${rt.capacity} gæst${rt.capacity === 1 ? '' : 'er'}`;
  tags.appendChild(capTag);

  const availTag = document.createElement('span');
  availTag.className = 'tag';
  if (!rt.bookable) {
    availTag.classList.add('tag-cancelled');
    if (rt.available_rooms === 0) {
      availTag.textContent = 'Udsolgt i perioden';
    } else if (dogCheckbox.checked && !rt.dogs_allowed) {
      availTag.textContent = 'Hund ikke tilladt';
    } else {
      availTag.textContent = 'For mange gæster';
    }
  } else if (rt.id === selectedRoomTypeId) {
    availTag.textContent = `Valgt · ${rt.available_rooms} ledige`;
  } else {
    availTag.textContent = `${rt.available_rooms} ledige`;
  }
  tags.appendChild(availTag);

  if (rt.dogs_allowed) {
    const dogTag = document.createElement('span');
    dogTag.className = 'tag';
    dogTag.textContent = 'Hund tilladt';
    tags.appendChild(dogTag);
  }

  body.appendChild(tags);
  card.appendChild(body);

  if (rt.bookable) {
    card.addEventListener('click', () => {
      selectedRoomTypeId = rt.id;
      idempotencyKey = createIdempotencyKey();
      renderRooms();
      updateSummary();
    });
  }

  return card;
}

function renderRooms() {
  roomsList.textContent = '';
  if (!currentAvailability || currentAvailability.room_types.length === 0) {
    roomsList.textContent = 'Ingen værelser fundet.';
    return;
  }

  // Hvis det valgte værelse ikke længere kan bookes, nulstilles valget.
  const selectedObj = currentAvailability.room_types.find((rt) => rt.id === selectedRoomTypeId);
  if (!selectedObj || !selectedObj.bookable) {
    const firstBookable = currentAvailability.room_types.find((rt) => rt.bookable);
    selectedRoomTypeId = firstBookable ? firstBookable.id : null;
  }

  for (const rt of currentAvailability.room_types) {
    roomsList.appendChild(buildSelectableRoomCard(rt));
  }
}

function updateSummary() {
  if (!currentAvailability) {
    confirmBtn.disabled = true;
    return;
  }

  const selected = currentAvailability.room_types.find((rt) => rt.id === selectedRoomTypeId && rt.bookable);
  summaryDates.textContent = `${currentAvailability.check_in} → ${currentAvailability.check_out}`;
  summaryMeta.textContent = `${currentAvailability.nights} nat${currentAvailability.nights === 1 ? '' : 'ter'} · ${guestsSelect.value} gæst${guestsSelect.value === '1' ? '' : 'er'}`;

  if (!selected) {
    summaryRoomName.textContent = 'Intet ledigt værelse valgt';
    summaryDogRow.hidden = true;
    summaryTotal.textContent = '–';
    confirmBtn.disabled = true;
    return;
  }

  summaryRoomName.textContent = selected.name;
  if (selected.dog_fee_total > 0) {
    summaryDogRow.hidden = false;
    summaryDogFee.textContent = `${selected.dog_fee_total.toLocaleString('da-DK')} kr.`;
  } else {
    summaryDogRow.hidden = true;
  }
  summaryTotal.textContent = `${selected.total_price.toLocaleString('da-DK')} kr.`;
  confirmBtn.disabled = !isLoggedIn;
}

async function fetchAvailability() {
  window.OpallyApi.hideMessage(messageEl);

  if (checkOutInput.value <= checkInInput.value) {
    const next = new Date(`${checkInInput.value}T00:00:00`);
    next.setDate(next.getDate() + 1);
    checkOutInput.value = next.toISOString().slice(0, 10);
  }

  const params = new URLSearchParams({
    check_in: checkInInput.value,
    check_out: checkOutInput.value,
    guests: guestsSelect.value,
    dog: String(dogCheckbox.checked),
  });

  idempotencyKey = createIdempotencyKey();

  try {
    currentAvailability = await window.OpallyApi.apiRequest('GET', `/api/rooms/availability?${params.toString()}`);
    renderRooms();
    updateSummary();
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
    currentAvailability = null;
    updateSummary();
  }
}

bookingForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);

  if (!isLoggedIn) {
    window.location.href = '/login.html';
    return;
  }
  if (!selectedRoomTypeId) {
    window.OpallyApi.showMessage(messageEl, 'Vælg et ledigt værelse først.', 'error');
    return;
  }

  const payload = {
    room_type_id: selectedRoomTypeId,
    check_in: checkInInput.value,
    check_out: checkOutInput.value,
    guests: Number(guestsSelect.value),
    arrival_time: arrivalInput.value,
    dog: dogCheckbox.checked,
    note: noteInput.value.trim(),
  };

  confirmBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest(
      'POST',
      '/api/bookings',
      payload,
      { 'Idempotency-Key': idempotencyKey }
    );
    const b = data.booking;
    confirmTitle.textContent = `Booking #${b.id} er bekræftet`;
    confirmDetails.textContent =
      `${b.room_type_name} (værelse ${b.room_number}) fra ${b.check_in} til ${b.check_out} ` +
      `· Forventet ankomst kl. ${b.arrival_time} · Totalpris ${b.total_price.toLocaleString('da-DK')} kr.`;
    workspaceEl.hidden = true;
    confirmationEl.hidden = false;
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
    confirmBtn.disabled = false;
  }
});

checkInInput.addEventListener('change', fetchAvailability);
checkOutInput.addEventListener('change', fetchAvailability);
guestsSelect.addEventListener('change', fetchAvailability);
dogCheckbox.addEventListener('change', fetchAvailability);

initFromQueryParams();
checkLoginStatus();
fetchAvailability();
