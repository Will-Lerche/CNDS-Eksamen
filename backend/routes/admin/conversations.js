// Formål: admin-endpoints til personalets indbakke, samtalevisning, overtagelse
// og svar til gæsten (F4, F5). Må kun nås via admin-subdomænet af indlogget personale.

const express = require('express');
const { requireAdminHost } = require('../../middleware/requireAdminHost');
const requireAuth = require('../../middleware/requireAuth');
const requireRole = require('../../middleware/requireRole');
const { AppError } = require('../../errors');
const {
  listConversations,
  getConversationWithMessages,
  takeoverConversation,
  replyAsStaff,
} = require('../../services/conversations');

const router = express.Router();

// Alle ruter her kræver admin-subdomænet og en aktiv personalesession.
router.use(requireAdminHost, requireAuth('staff'), requireRole('staff'));

function parseId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) {
    throw new AppError(400, 'Ugyldigt samtale-id');
  }
  return id;
}

// GET /api/admin/conversations?status=waiting – personalets indbakke.
router.get('/', async (req, res, next) => {
  try {
    const conversations = await listConversations(req.query.status);
    res.status(200).json({ conversations });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/conversations/:id – én samtale med alle beskeder.
router.get('/:id', async (req, res, next) => {
  try {
    const data = await getConversationWithMessages(parseId(req.params.id));
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/conversations/:id/takeover – personalet overtager samtalen fra AI.
router.post('/:id/takeover', async (req, res, next) => {
  try {
    const conversation = await takeoverConversation(parseId(req.params.id));
    res.status(200).json({ conversation });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/conversations/:id/reply – personalet svarer gæsten i samme kanal.
router.post('/:id/reply', async (req, res, next) => {
  try {
    const text = req.body && req.body.text;
    const message = await replyAsStaff(parseId(req.params.id), text);
    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
