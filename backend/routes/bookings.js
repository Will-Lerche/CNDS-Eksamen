// Formål: endpoints til gæstens egne bookinger (F10, F11).
// Alle ruter her kræver en indlogget gæst (requireAuth + requireRole).
// Ejerskab håndhæves på serveren ud fra req.user.id – forsøg på at læse eller
// ændre en anden gæsts booking giver 404 (IDOR-beskyttelse).

const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const requireRole = require('../middleware/requireRole');
const {
  validateCreateBooking,
  validateUpdateBooking,
  validateBookingId,
} = require('../validation/bookings');
const {
  createBooking,
  listUserBookings,
  getUserBooking,
  updateUserBooking,
  cancelUserBooking,
} = require('../services/bookings');

const router = express.Router();

// Alle booking-endpoints kræver en aktiv gæstesession.
router.use(requireAuth('guest'), requireRole('guest'));

// POST /api/bookings – opretter en booking (kræver headeren Idempotency-Key).
// Samme nøgle to gange giver den samme booking (200) i stedet for en dublet (201).
router.post('/', async (req, res, next) => {
  try {
    const input = validateCreateBooking(req.body, req.get('Idempotency-Key'));
    const { booking, created } = await createBooking(req.user.id, input);
    res.status(created ? 201 : 200).json({ booking });
  } catch (err) {
    next(err);
  }
});

// GET /api/bookings – returnerer alle gæstens egne bookinger.
router.get('/', async (req, res, next) => {
  try {
    const bookings = await listUserBookings(req.user.id);
    res.status(200).json({ bookings });
  } catch (err) {
    next(err);
  }
});

// GET /api/bookings/:id – returnerer én af gæstens egne bookinger (404 ved andres).
router.get('/:id', async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const booking = await getUserBooking(req.user.id, bookingId);
    res.status(200).json({ booking });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/bookings/:id – ændrer ankomsttid, hund og/eller bemærkning.
router.patch('/:id', async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const changes = validateUpdateBooking(req.body);
    const booking = await updateUserBooking(req.user.id, bookingId, changes);
    res.status(200).json({ booking });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/bookings/:id – afbestiller egen booking (sætter status til cancelled).
router.delete('/:id', async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const booking = await cancelUserBooking(req.user.id, bookingId);
    res.status(200).json({ booking });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
