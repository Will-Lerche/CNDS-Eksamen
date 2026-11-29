// Formål: håndterer gæstelogin på /login.html.
// Sender e-mail og password til POST /api/auth/login som JSON over HTTPS/HTTP
// og sender gæsten videre til /profile.html ved succes.

const form = document.getElementById('login-form');
const messageEl = document.getElementById('login-message');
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
    await window.OpallyApi.apiRequest('POST', '/api/auth/login', { email, password });
    window.location.href = '/profile.html';
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    submitBtn.disabled = false;
  }
});
