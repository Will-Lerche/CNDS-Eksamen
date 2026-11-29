// Formål: admin-endpoint for statistik over bookinger, ændringer, afbestillinger,
// samtaler og AI-udfald (F13).

const express = require('express');
const { requireAdminHost } = require('../../middleware/requireAdminHost');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { getAdminStats } = require('../../services/conversations');

const router = express.Router();

router.use(requireAdminHost, requireAuth('staff'), requireRole('staff'));

// GET /api/admin/stats – samlet nøgletalsoversigt til personalet.
router.get('/', async (req, res, next) => {
  try {
    const stats = await getAdminStats();
    res.status(200).json({ stats });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
