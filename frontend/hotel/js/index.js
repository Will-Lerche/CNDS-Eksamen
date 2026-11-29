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

const EXPERIENCE_DATA = {
  neighborhood: {
    title: 'Lige ved byen – og alligevel helt stille',
    text: 'Træd ud ad hoveddøren til kaffebarer, små bagerier og Vesterbros livlige gader, eller gå ti minutter til Hovedbanegården og Kødbyen. Når du vender tilbage, lukker gården byens lyd ude.',
    points: [
      'Gåafstand til Hovedbanegården, Tivoli og Kødbyen',
      'Stille beliggenhed vendt mod en grøn baggård',
      'Let adgang fra både tog og lufthavn',
    ],
  },
  courtyard: {
    title: 'Et pusterum i den grønne baggård',
    text: 'Mellem de gamle københavnske murstensfacader gemmer sig en rolig gårdhave med bænke i varmt træ og dæmpet aftenbelysning – perfekt til en kop kaffe om morgenen eller et stille øjeblik efter en lang dag.',
    points: [
      'Ugenert gårdhave kun for hotellets gæster',
      'Varm aftenbelysning og rolige omgivelser',
      'Kort vej til grønne områder i nærheden',
    ],
  },
  atmosphere: {
    title: 'Naturlige materialer og god nattesøvn',
    text: 'Alle 24 værelser er indrettet med fokus på ro for øjet: lyst egetræ, tungt hør, behagelig belysning og mørklægningsgardiner, så du sover uforstyrret uanset hvornår du ankommer.',
    points: [
      'Danske kvalitetssenge og blødt linned',
      'Varme messinglamper og naturlig akustik',
      'Indrettet til både korte arbejdsrejser og weekendophold',
    ],
  },
};

function initExperienceTabs() {
  const tabs = document.querySelectorAll('.exp-tab');
  const panel = document.getElementById('experience-panel');
  const titleEl = document.getElementById('exp-title');
  const textEl = document.getElementById('exp-text');
  const pointsEl = document.getElementById('exp-points');

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      const key = tab.dataset.exp;
      const item = EXPERIENCE_DATA[key];
      if (!item) return;

      for (const other of tabs) {
        other.classList.remove('is-active');
        other.setAttribute('aria-selected', 'false');
      }
      tab.classList.add('is-active');
      tab.setAttribute('aria-selected', 'true');

      titleEl.textContent = item.title;
      textEl.textContent = item.text;
      pointsEl.textContent = '';
      for (const point of item.points) {
        const li = document.createElement('li');
        li.textContent = point;
        pointsEl.appendChild(li);
      }

      // Genstart den bløde fade-animation ved tab-skift.
      panel.style.animation = 'none';
      void panel.offsetWidth;
      panel.style.animation = '';
    });
  }
}

initQuickSearch();
initExperienceTabs();
loadRooms();
updateNavForLoggedInGuest();
