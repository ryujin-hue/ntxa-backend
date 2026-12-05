const router = require('express').Router();
const db = require('../database/db');
const groups = require('../services/groups');
const { HttpError, wrap } = require('../utils/errors');
const v = require('../utils/validate');

/** Senarai kumpulan WhatsApp + suis pantas per kumpulan. */
router.get('/', wrap(async (req, res) => {
  const botId = req.query.botId ? Number(req.query.botId) : null;
  if (botId !== null && !Number.isInteger(botId)) throw new HttpError(400, 'botId tidak valid');
  res.json(groups.list(botId));
}));

router.get('/:jid', wrap(async (req, res) => {
  const g = groups.find(req.params.jid);
  if (!g) throw new HttpError(404, 'Kumpulan tidak dijumpai');
  res.json(g);
}));

/** Kemas kini suis per kumpulan (anti-link, welcome, stiker, blocklist). */
router.patch('/:jid', wrap(async (req, res) => {
  const body = req.body || {};
  const patch = {};
  for (const key of ['antiLink', 'welcome', 'sticker', 'blocklist']) {
    if (body[key] !== undefined) patch[key] = v.bool(body[key]);
  }
  if (!Object.keys(patch).length) throw new HttpError(400, 'Tiada suis untuk dikemas kini.');
  const updated = groups.update(req.params.jid, patch);
  if (!updated) throw new HttpError(404, 'Kumpulan tidak dijumpai');
  res.json(updated);
}));

router.delete('/:jid', wrap(async (req, res) => {
  res.json(groups.remove(req.params.jid));
}));

module.exports = router;
