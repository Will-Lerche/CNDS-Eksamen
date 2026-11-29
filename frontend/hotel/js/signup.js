// Formål: håndterer oprettelse af gæsteprofil på /signup.html.
// Sender navn, e-mail, telefon, password og sms_opt_in til POST /api/auth/signup
// og sender gæsten videre til /profile.html ved succes.

const form = document.getElementById('signup-form');
const messageEl = document.getElementById('signup-message');
const submitBtn = document.getElementById('submit-btn');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);

  const payload = {
    name: form.name.value.trim(),
    email: form.email.value.trim(),
    phone: form.phone.value.trim(),
    password: form.password.value,
    sms_opt_in: form.sms_opt_in.checked,
  };

  submitBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', '/api/auth/signup', payload);
    window.location.href = '/profile.html';
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    submitBtn.disabled = false;
  }
});
