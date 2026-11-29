// Formål: admin-endpoints til at læse og redigere hotellets godkendte viden (F7).

const express = require('express');
const { requireAdminHost } = require('../../middleware/requireAdminHost');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { AppError } = require('../../errors');
const { listKnowledge, createKnowledge, updateKnowledge } = require('../../services/conversations');

const router = express.Router();

router.use(requireAdminHost, requireAuth('staff'), requireRole('staff'));

// GET /api/admin/knowledge – returnerer alle vidensemner.
router.get('/', async (req, res, next) => {
  try {
    const items = await listKnowledge();
    res.status(200).json({ items });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/knowledge – opretter et nyt vidensemne (F7).
router.post('/', async (req, res, next) => {
  try {
    const topic = req.body && req.body.topic;
    const text = req.body && req.body.text;
    const item = await createKnowledge(topic, text);
    res.status(201).json({ item });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/knowledge/:id – opdaterer teksten for ét vidensemne.
router.put('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      throw new AppError(400, 'Ugyldigt emne-id');
    }
    const text = req.body && req.body.text;
    const item = await updateKnowledge(id, text);
    res.status(200).json({ item });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
