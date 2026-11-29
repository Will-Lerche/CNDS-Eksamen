// Formål: endpoints til gæstens egne bookinger (F10, F11).
// Alle ruter her kræver en indlogget gæst (requireAuth + requireRole).
// Ejerskab håndhæves på serveren ud fra req.user.id – forsøg på at læse eller
// ændre en anden gæsts booking giver 404 (IDOR-beskyttelse).

const express = require('express');
const requireAuth = require('../middleware/requireAuth');
const requireRole = require('../middleware/requireRole');
const { otpSendLimiter } = require('../middleware/rateLimits');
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
const {
  listTrustedContacts,
  addTrustedPhoneContact,
  verifyTrustedContact,
  removeTrustedContact,
} = require('../services/trustedContacts');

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

// GET /api/bookings/:id/trusted-contacts – henter betroede kontakter på egen booking (F17).
router.get('/:id/trusted-contacts', async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const contacts = await listTrustedContacts(req.user.id, bookingId);
    res.status(200).json({ contacts });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/trusted-contacts – tilføjer et betroet telefonnummer og sender OTP (F17).
router.post('/:id/trusted-contacts', otpSendLimiter, async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const contact = await addTrustedPhoneContact(req.user.id, bookingId, req.body && req.body.contact);
    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
});

// POST /api/bookings/:id/trusted-contacts/:contact_id/verify – bekræfter med 6-cifret kode (F17).
router.post('/:id/trusted-contacts/:contact_id/verify', async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const contactId = validateBookingId(req.params.contact_id);
    const contact = await verifyTrustedContact(req.user.id, bookingId, contactId, req.body && req.body.code);
    res.status(200).json({ contact });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/bookings/:id/trusted-contacts/:contact_id – fjerner en betroet kontakt (F17).
router.delete('/:id/trusted-contacts/:contact_id', async (req, res, next) => {
  try {
    const bookingId = validateBookingId(req.params.id);
    const contactId = validateBookingId(req.params.contact_id);
    await removeTrustedContact(req.user.id, bookingId, contactId);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
