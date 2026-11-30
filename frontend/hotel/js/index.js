// Formål: gør forsiden interaktiv. Sætter standarddatoer i hurtig-søgningen,
// henter værelsestyper live fra GET /api/rooms/availability og tilpasser
// topmenuen, hvis gæsten allerede er logget ind.

const quickForm = document.getElementById('quick-search-form');
const checkInInput = document.getElementById('qs-checkin');
const checkOutInput = document.getElementById('qs-checkout');
const guestsSelect = document.getElementById('qs-guests');
const roomsGrid = document.getElementById('rooms-grid');
const navBookings = document.getElementById('nav-bookings');
const navAccount = document.getElementById('nav-account');

// Formaterer en dato til YYYY-MM-DD ud fra lokal tid.
function formatDateOffset(daysFromToday) {
  const d = new Date();
  d.setDate(d.getDate() + daysFromToday);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function initQuickSearch() {
  const today = formatDateOffset(0);
  checkInInput.min = today;
  checkInInput.value = formatDateOffset(1);
  checkOutInput.min = formatDateOffset(1);
  checkOutInput.value = formatDateOffset(3);

  checkInInput.addEventListener('change', () => {
    if (checkOutInput.value <= checkInInput.value) {
      const next = new Date(`${checkInInput.value}T00:00:00`);
      next.setDate(next.getDate() + 1);
      checkOutInput.value = next.toISOString().slice(0, 10);
    }
    checkOutInput.min = checkInInput.value;
  });

  quickForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const params = new URLSearchParams({
      check_in: checkInInput.value,
      check_out: checkOutInput.value,
      guests: guestsSelect.value,
    });
    window.location.href = `/book.html?${params.toString()}`;
  });
}

// Bygger et værelseskort med DOM-noder og textContent (aldrig innerHTML mod XSS).
function buildRoomCard(roomType) {
  const card = document.createElement('article');
  card.className = 'room-card';

  const media = document.createElement('div');
  media.className = 'room-card-media';

  const img = document.createElement('img');
  img.src = roomType.image_path;
  img.alt = roomType.name;
  media.appendChild(img);

  const badge = document.createElement('span');
  badge.className = 'room-card-badge';
  const sizePart = roomType.size_sqm ? `${roomType.size_sqm} m² · ` : '';
  badge.textContent = `${sizePart}Op til ${roomType.capacity} ${roomType.capacity === 1 ? 'gæst' : 'gæster'}`;
  media.appendChild(badge);

  const body = document.createElement('div');
  body.className = 'room-card-body';

  const title = document.createElement('h3');
  title.textContent = roomType.name;
  body.appendChild(title);

  const desc = document.createElement('p');
  desc.textContent = roomType.description;
  body.appendChild(desc);

  const tags = document.createElement('div');
  tags.className = 'room-card-tags';

  if (roomType.dogs_allowed) {
    const dogTag = document.createElement('span');
    dogTag.className = 'tag';
    dogTag.textContent = 'Hund tilladt';
    tags.appendChild(dogTag);
  }

  const countTag = document.createElement('span');
  countTag.className = 'tag';
  countTag.textContent = `${roomType.total_rooms} værelser`;
  tags.appendChild(countTag);
  body.appendChild(tags);

  const footer = document.createElement('div');
  footer.className = 'room-card-footer';

  const priceWrap = document.createElement('div');
  priceWrap.className = 'room-card-price';
  const priceStrong = document.createElement('strong');
  priceStrong.textContent = `${roomType.price_per_night.toLocaleString('da-DK')} kr.`;
  const priceSub = document.createElement('span');
  priceSub.textContent = 'pr. nat';
  priceWrap.appendChild(priceStrong);
  priceWrap.appendChild(priceSub);

  const cta = document.createElement('a');
  cta.className = 'button';
  cta.href = `/book.html?room_type_id=${encodeURIComponent(roomType.id)}`;
  cta.textContent = 'Vælg';

  footer.appendChild(priceWrap);
  footer.appendChild(cta);
  body.appendChild(footer);

  card.appendChild(media);
  card.appendChild(body);
  return card;
}

async function loadRooms() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/rooms/availability');
    roomsGrid.textContent = '';
    for (const roomType of data.room_types) {
      roomsGrid.appendChild(buildRoomCard(roomType));
    }
  } catch (err) {
    roomsGrid.textContent = 'Kunne ikke hente værelser lige nu.';
  }
}

async function updateNavForLoggedInGuest() {
  try {
    await window.OpallyApi.apiRequest('GET', '/api/me');
    navBookings.hidden = false;
    navAccount.href = '/profile.html';
    navAccount.textContent = 'Min profil';
  } catch (_) {
    // Ikke logget ind – behold standardlinks.
  }
}

const DAYCYCLE_MOODS = [
  {
    clock: '07:30',
    title: 'Morgenlys over gården',
    sub: 'Friskbrygget filterkaffe i lobbyen, stille gader og lyst egetræ i morgensolen.',
    orbX: 76,
    orbY: 112,
  },
  {
    clock: '12:00',
    title: 'Byen lige udenfor',
    sub: 'Ti minutters gang til Hovedbanegården, kaffebarer og Vesterbros små butikker.',
    orbX: 210,
    orbY: 42,
  },
  {
    clock: '16:30',
    title: 'Gylden eftermiddag i gårdhaven',
    sub: 'Et roligt pusterum mellem murstensfacaderne med varme nuancer og et glas i lobbybaren.',
    orbX: 332,
    orbY: 96,
  },
  {
    clock: '21:00',
    title: 'Aftenro og cedertræssauna',
    sub: 'Vinduerne tænder mod gården, byens lyd dæmpes, og skumringen sænker sig over tagene.',
    orbX: 344,
    orbY: 64,
  },
  {
    clock: '23:30',
    title: 'Sen ankomst uden stress',
    sub: 'Byen sover – nøgleboksen lyser ved indgangen, og du får altid svar med det samme.',
    orbX: 356,
    orbY: 50,
  },
];

function initDayCycle() {
  const section = document.getElementById('daycycle-section');
  const slider = document.getElementById('dc-slider');
  const clockEl = document.getElementById('dc-clock');
  const titleEl = document.getElementById('dc-title');
  const subEl = document.getElementById('dc-sub');
  const orbEl = document.getElementById('dc-orb');
  const stopBtns = document.querySelectorAll('.dc-stop');

  if (!section || !slider) return;

  function applyStep(stepIndex) {
    const idx = Math.max(0, Math.min(DAYCYCLE_MOODS.length - 1, Number(stepIndex)));
    const mood = DAYCYCLE_MOODS[idx];

    section.dataset.mood = String(idx);
    slider.value = String(idx);
    clockEl.textContent = mood.clock;
    titleEl.textContent = mood.title;
    subEl.textContent = mood.sub;
    orbEl.setAttribute('cx', String(mood.orbX));
    orbEl.setAttribute('cy', String(mood.orbY));

    for (const btn of stopBtns) {
      btn.classList.toggle('is-active', Number(btn.dataset.step) === idx);
    }
  }

  slider.addEventListener('input', () => applyStep(slider.value));
  for (const btn of stopBtns) {
    btn.addEventListener('click', () => applyStep(btn.dataset.step));
  }
  applyStep(0);
}

initQuickSearch();
initDayCycle();
loadRooms();
updateNavForLoggedInGuest();
