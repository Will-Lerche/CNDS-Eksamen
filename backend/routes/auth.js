// Formål: login, oprettelse af gæsteprofil og logout på hoveddomænet (F8, F9).
// Ruterne håndterer HTTP (req, res, cookies og statuskoder) og delegerer
// validering til validation/auth.js og al database- og sikkerhedslogik til services/.

const express = require('express');
const { validateSignup, validateLogin } = require('../validation/auth');
const { createGuestUser, authenticateUser } = require('../services/users');
const { createSession, revokeSession } = require('../services/sessions');
const {
  issuePhoneVerificationOtp,
  verifyPhoneOtp,
  issueEmailVerificationOtp,
  verifyEmailOtp,
} = require('../services/otp');
const { setSessionCookie, clearSessionCookie } = require('../cookies');
const requireAuth = require('../middleware/requireAuth');
const { loginLimiter, signupLimiter, otpSendLimiter } = require('../middleware/rateLimits');

const router = express.Router();

// POST /api/auth/signup – opretter en ny gæsteprofil og logger gæsten ind.
// Sætter sessionscookien __Host-guest (HttpOnly, Secure, SameSite=Lax).
router.post('/signup', signupLimiter, async (req, res, next) => {
  try {
    const input = validateSignup(req.body);
    const user = await createGuestUser(input);
    const token = await createSession(user.id, 'guest');

    res.set('Cache-Control', 'no-store');
    setSessionCookie(res, 'guest', token);
    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/login – logger en gæst ind med e-mail og password.
// Opretter altid et nyt tilfældigt session-id i databasen (beskyttelse mod session fixation).
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { email, password } = validateLogin(req.body);
    const user = await authenticateUser(email, password, 'guest');
    const token = await createSession(user.id, 'guest');

    res.set('Cache-Control', 'no-store');
    setSessionCookie(res, 'guest', token);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/logout – tilbagekalder sessionen i databasen og rydder cookien.
// Efter logout kan en kopi af den gamle JWT ikke bruges igen (playback attack).
router.post('/logout', requireAuth('guest'), async (req, res, next) => {
  try {
    await revokeSession(req.user.sessionId);
    clearSessionCookie(res, 'guest');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/send-phone-code – sender en 6-cifret engangskode på SMS til
// gæstens telefonnummer gennem notifikationskøen (F8).
router.post('/send-phone-code', requireAuth('guest'), otpSendLimiter, async (req, res, next) => {
  try {
    const info = await issuePhoneVerificationOtp(req.user.id);
    res.status(200).json({ sent: true, ...info });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/send-email-code – sender en 6-cifret engangskode på e-mail til
// gæstens e-mailadresse gennem notifikationskøen (F8).
router.post('/send-email-code', requireAuth('guest'), otpSendLimiter, async (req, res, next) => {
  try {
    const info = await issueEmailVerificationOtp(req.user.id);
    res.status(200).json({ sent: true, ...info });
  } catch (err) {
    next(err);
  }
});

// POST /api/auth/verify – bekræfter gæstens telefonnummer (standard) eller e-mailadresse
// med den 6-cifrede engangskode (F8).
router.post('/verify', requireAuth('guest'), async (req, res, next) => {
  try {
    const code = req.body && req.body.code;
    const channel = (req.body && req.body.channel) || 'sms';
    const user =
      channel === 'email'
        ? await verifyEmailOtp(req.user.id, code)
        : await verifyPhoneOtp(req.user.id, code);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
