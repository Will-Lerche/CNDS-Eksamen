// Formål: læsning og opdatering af den indloggede gæsts egen profil (F8).
// Kræver en aktiv gæstesession (requireAuth + requireRole). Bruger-id'et tages
// altid fra sessionen (req.user.id), aldrig fra requesten, så ingen kan se eller
// ændre en anden gæsts profil (IDOR-beskyttelse).

const express = require('express');
const { validateProfileUpdate } = require('../validation/auth');
const { findUserById, updateUserProfile } = require('../services/users');
const { AppError } = require('../errors');
const requireAuth = require('../middleware/requireAuth');
const requireRole = require('../middleware/requireRole');

const router = express.Router();

// Alle endpoints her kræver en indlogget gæst.
router.use(requireAuth('guest'), requireRole('guest'));

// GET /api/me – returnerer den indloggede gæsts profiloplysninger.
router.get('/', async (req, res, next) => {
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

// PATCH /api/me – ændrer navn, telefonnummer og/eller SMS-valg.
// Ændres telefonnummeret, nulstilles phone_verified_at i services/users.js.
router.patch('/', async (req, res, next) => {
  try {
    const changes = validateProfileUpdate(req.body);
    const user = await updateUserProfile(req.user.id, changes);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
