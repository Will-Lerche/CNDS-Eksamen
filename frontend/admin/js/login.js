// Formål: håndterer personalets login på admin-subdomænet (/login.html).
// Sender POST /api/admin/auth/login som JSON og sender personalet videre til /inbox.html.

const form = document.getElementById('admin-login-form');
const messageEl = document.getElementById('admin-login-message');
const submitBtn = document.getElementById('submit-btn');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);

  const email = form.email.value.trim();
  const password = form.password.value;

  if (!email || !password) {
    window.OpallyApi.showMessage(messageEl, 'Indtast både e-mail og password.', 'error');
    return;
  }

  submitBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', '/api/admin/auth/login', { email, password });
    window.location.href = '/inbox.html';
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    submitBtn.disabled = false;
  }
});
