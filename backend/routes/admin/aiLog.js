// Formål: admin-endpoint for AI-loggen (F13) – viser hvad AI'en har svaret,
// hvilke vidensemner den brugte, udfald og svartider.

const express = require('express');
const { requireAdminHost } = require('../../middleware/requireAdminHost');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { listAiActions } = require('../../services/conversations');

const router = express.Router();

router.use(requireAdminHost, requireAuth('staff'), requireRole('staff'));

// GET /api/admin/ai-log – seneste 50 AI-handlinger.
router.get('/', async (req, res, next) => {
  try {
    const actions = await listAiActions(50);
    res.status(200).json({ actions });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
