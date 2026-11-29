// Formål: offentligt endpoint til værelsestyper, ledighed og prisberegning (F10).
// Prisen beregnes altid på serveren ud fra databasen.

const express = require('express');
const { validateAvailabilityQuery } = require('../validation/bookings');
const { listAvailableRoomTypes } = require('../services/bookings');

const router = express.Router();

// GET /api/rooms/availability – viser værelsestyper samt ledighed og totalpris
// for den valgte periode (check_in, check_out, guests, dog).
router.get('/availability', async (req, res, next) => {
  try {
    const query = validateAvailabilityQuery(req.query);
    const data = await listAvailableRoomTypes(query);
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
