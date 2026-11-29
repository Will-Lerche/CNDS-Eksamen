// Formål: personalets login, logout og eget profilopslag på admin-subdomænet.
// Alle ruter her må kun nås via admin-subdomænet (requireAdminHost) og bruger
// den separate cookie __Host-staff (HttpOnly, Secure, SameSite=Strict).
// Der findes ingen offentlig oprettelse af personale – personale oprettes med
// backend/scripts/createStaff.js på serveren.

const express = require('express');
const { validateLogin } = require('../../validation/auth');
const { authenticateUser, findUserById } = require('../../services/users');
const { createSession, revokeSession } = require('../../services/sessions');
const { setSessionCookie, clearSessionCookie } = require('../../cookies');
const { requireAdminHost } = require('../../middleware/requireAdminHost');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { loginLimiter } = require('../../middleware/rateLimits');
const { AppError } = require('../../errors');

const router = express.Router();

// Afvis alle requests, der ikke kommer ind via admin.<domæne> (lokalt admin.localhost).
router.use(requireAdminHost);

// POST /api/admin/auth/login – logger personale ind med e-mail og password.
router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { email, password } = validateLogin(req.body);
    const user = await authenticateUser(email, password, 'staff');
    const token = await createSession(user.id, 'staff');

    res.set('Cache-Control', 'no-store');
    setSessionCookie(res, 'staff', token);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/auth/logout – tilbagekalder personalesessionen og rydder cookien.
router.post('/logout', requireAuth('staff'), requireRole('staff'), async (req, res, next) => {
  try {
    await revokeSession(req.user.sessionId);
    clearSessionCookie(res, 'staff');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/auth/me – returnerer den indloggede medarbejders profil.
router.get('/me', requireAuth('staff'), requireRole('staff'), async (req, res, next) => {
  try {
    const user = await findUserById(req.user.id);
    if (!user) {
      throw new AppError(404, 'Brugeren findes ikke');
    }
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
