// Formål: henter og opdaterer gæstens profil på /profile.html samt håndterer logout.
// Alle data fra serveren indsættes med textContent (aldrig innerHTML) mod XSS.

const form = document.getElementById('profile-form');
const emailEl = document.getElementById('profile-email');
const emailStatusEl = document.getElementById('email-status');
const phoneStatusEl = document.getElementById('phone-status');
const messageEl = document.getElementById('profile-message');
const saveBtn = document.getElementById('save-btn');
const logoutBtn = document.getElementById('logout-btn');
const verifyBox = document.getElementById('phone-verify-box');
const sendCodeBtn = document.getElementById('send-code-btn');
const verifyCodeForm = document.getElementById('verify-code-form');
const otpCodeInput = document.getElementById('otp-code');
const verifyCodeBtn = document.getElementById('verify-code-btn');

const emailVerifyBox = document.getElementById('email-verify-box');
const sendEmailCodeBtn = document.getElementById('send-email-code-btn');
const verifyEmailForm = document.getElementById('verify-email-form');
const emailOtpInput = document.getElementById('email-otp-code');
const verifyEmailBtn = document.getElementById('verify-email-btn');

// Fylder formularen og statuslinjerne ud fra brugerobjektet.
function renderProfile(user) {
  emailEl.textContent = `Logget ind som ${user.email}`;
  emailStatusEl.textContent = user.email_verified_at ? 'Bekræftet' : 'Ikke bekræftet endnu';
  phoneStatusEl.textContent = user.phone_verified_at ? 'Bekræftet' : 'Ikke bekræftet endnu';

  // Vis kun bekræftelsesboksene, når e-mail eller telefon ikke er bekræftet endnu.
  emailVerifyBox.hidden = Boolean(user.email_verified_at || !user.email);
  verifyBox.hidden = Boolean(user.phone_verified_at || !user.phone);

  form.name.value = user.name || '';
  form.phone.value = user.phone || '';
  form.sms_opt_in.checked = Boolean(user.sms_opt_in);
}

// Henter gæstens profil ved sideindlæsning. 401 sender brugeren til login.
async function loadProfile() {
  try {
    const data = await window.OpallyApi.apiRequest('GET', '/api/me');
    renderProfile(data.user);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      window.location.href = '/login.html';
      return;
    }
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  }
}

// Gemmer ændringer med PATCH /api/me.
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);

  const payload = {
    name: form.name.value.trim(),
    phone: form.phone.value.trim(),
    sms_opt_in: form.sms_opt_in.checked,
  };

  saveBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('PATCH', '/api/me', payload);
    renderProfile(data.user);
    window.OpallyApi.showMessage(messageEl, 'Din profil er opdateret.', 'success');
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    saveBtn.disabled = false;
  }
});

// Logger gæsten ud ved at tilbagekalde sessionen på serveren og rydde cookien.
logoutBtn.addEventListener('click', async () => {
  logoutBtn.disabled = true;
  try {
    await window.OpallyApi.apiRequest('POST', '/api/auth/logout');
    window.location.href = '/login.html';
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
    logoutBtn.disabled = false;
  }
});

// Sender en 6-cifret SMS-kode via notifikationskøen.
sendCodeBtn.addEventListener('click', async () => {
  window.OpallyApi.hideMessage(messageEl);
  sendCodeBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/auth/send-phone-code');
    verifyCodeForm.hidden = false;
    otpCodeInput.focus();
    window.OpallyApi.showMessage(
      messageEl,
      `Vi har sendt en 6-cifret SMS-kode til dit telefonnummer (gyldig i ${data.expires_in_minutes} min.).`,
      'success'
    );
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    sendCodeBtn.disabled = false;
  }
});

// Verificerer den 6-cifrede kode og markerer telefonnummeret som bekræftet.
verifyCodeForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);
  verifyCodeBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/auth/verify', {
      code: otpCodeInput.value.trim(),
    });
    renderProfile(data.user);
    verifyCodeForm.hidden = true;
    otpCodeInput.value = '';
    window.OpallyApi.showMessage(messageEl, 'Dit telefonnummer er nu bekræftet!', 'success');
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    verifyCodeBtn.disabled = false;
  }
});

// Sender en 6-cifret e-mail-kode via notifikationskøen.
sendEmailCodeBtn.addEventListener('click', async () => {
  window.OpallyApi.hideMessage(messageEl);
  sendEmailCodeBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/auth/send-email-code');
    verifyEmailForm.hidden = false;
    emailOtpInput.focus();
    window.OpallyApi.showMessage(
      messageEl,
      `Vi har sendt en 6-cifret kode til din e-mail (gyldig i ${data.expires_in_minutes} min.).`,
      'success'
    );
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    sendEmailCodeBtn.disabled = false;
  }
});

// Verificerer den 6-cifrede e-mail-kode og markerer e-mailadressen som bekræftet.
verifyEmailForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  window.OpallyApi.hideMessage(messageEl);
  verifyEmailBtn.disabled = true;
  try {
    const data = await window.OpallyApi.apiRequest('POST', '/api/auth/verify', {
      code: emailOtpInput.value.trim(),
      channel: 'email',
    });
    renderProfile(data.user);
    verifyEmailForm.hidden = true;
    emailOtpInput.value = '';
    window.OpallyApi.showMessage(messageEl, 'Din e-mailadresse er nu bekræftet!', 'success');
  } catch (err) {
    window.OpallyApi.showMessage(messageEl, err.message, 'error');
  } finally {
    verifyEmailBtn.disabled = false;
  }
});

loadProfile();
