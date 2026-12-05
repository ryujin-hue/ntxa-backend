const router = require('express').Router();
const db = require('../database/db');
const manager = require('../bot-manager');
const groups = require('../services/groups');
const logger = require('../utils/logger');
const { HttpError, wrap } = require('../utils/errors');
const v = require('../utils/validate');

const MODES = ['all', 'mention', 'broadcast'];

/**
 * Broadcast / tag-all.
 *  - all       : tag semua anggota kumpulan (mention)
 *  - mention   : sebut @username tertentu
 *  - broadcast : hantar tanpa tag (tiada notifikasi glancing)
 */
router.post('/', wrap(async (req, res) => {
  const body = req.body || {};
  const message = v.text(body.message, { field: 'Pesan', required: true, max: 1000 });
  const mode = v.oneOf(body.mode || 'broadcast', MODES, 'Mod penghantaran');
  const botId = v.int(body.botId, { field: 'botId', min: 1, max: 10000000 });

  const requested = Array.isArray(body.groupIds) ? body.groupIds.map(String) : [];
  if (!requested.length) throw new HttpError(400, 'Pilih sekurang-kurangnya satu kumpulan.');

  if (!manager.connected(botId)) {
    throw new HttpError(409, 'Bot belum disambung ke WhatsApp. Sambungkan bot dahulu.');
  }

  const targets = requested
    .map((jid) => groups.find(jid))
    .filter(Boolean);
  if (!targets.length) throw new HttpError(404, 'Tiada kumpulan sah dikesan.');

  const mentions = Array.isArray(body.mentions) ? body.mentions.map(String).filter(Boolean) : [];
  let sent = 0;
  const failed = [];

  for (const g of targets) {
    try {
      const content = { text: message };
      if (mode === 'all') {
        // Tag semua anggota: WhatsApp memerlukan JID setiap anggota.
        const participants = db.all(
          'SELECT jid FROM contacts WHERE bot_id = ? AND jid LIKE ?',
          botId, g.id + '%',
        ).map((r) => r.jid);
        if (participants.length) {
          content.mentions = participants;
          content.text = message;
        }
      } else if (mode === 'mention' && mentions.length) {
        content.mentions = mentions;
      }
      await manager.send(botId, g.id, content);
      sent += 1;
    } catch (err) {
      failed.push({ group: g.name, error: err.message });
      logger.log('system', 'warn', 'Broadcast gagal ke ' + g.name + ': ' + err.message);
    }
  }

  logger.log('system', 'success', 'Broadcast dihantar ke ' + sent + '/' + targets.length + ' kumpulan.');
  res.json({ ok: failed.length === 0, sent, total: targets.length, failed });
}));

module.exports = router;
