// Formål: henter den indloggede medarbejders profil på /inbox.html og håndterer logout.

const staffNameEl = document.getElementById('staff-name');
const logoutBtn = document.getElementById('logout-btn');

async function loadStaff() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/admin/auth/me');
    staffNameEl.textContent = `${data.user.name} (${data.user.email})`;
  } catch (err) {
    window.location.href = '/login.html';
  }
}

logoutBtn.addEventListener('click', async () => {
  logoutBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', '/api/admin/auth/logout');
    window.location.href = '/login.html';
  } catch (err) {
    logoutBtn.disabled = false;
  }
});

loadStaff();
