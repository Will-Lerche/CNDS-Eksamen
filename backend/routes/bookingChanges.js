// Formål: offentlige endpoints til at se og bekræfte en ventende bookingændring
// via det 128-bit engangstoken, som gæsten modtog i en SMS eller e-mail (F16).
// Begge bruger POST med token i JSON-body, så tokenet aldrig står i URL'en på serveren.
// preview ændrer aldrig noget; ændringen udføres først ved confirm.

const express = require('express');
const { previewPendingChange, confirmPendingChange } = require('../services/pendingChanges');

const router = express.Router();

// POST /api/booking-changes/preview – viser før/efter uden at ændre databasen.
router.post('/preview', async (req, res, next) => {
  try {
    const token = req.body && req.body.token;
    const preview = await previewPendingChange(token);
    res.set('Cache-Control', 'no-store');
    res.status(200).json(preview);
  } catch (err) {
    next(err);
  }
});

// POST /api/booking-changes/confirm – udfører ændringen og markerer tokenet som brugt.
router.post('/confirm', async (req, res, next) => {
  try {
    const token = req.body && req.body.token;
    const result = await confirmPendingChange(token);
    res.set('Cache-Control', 'no-store');
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
