const router = require('express').Router();
const db = require('../database/db');
const manager = require('../bot-manager');
const rules = require('../services/rules');
const custom = require('../whatsapp/custom');
const { merge, sanitize } = require('../bot-manager/settings');
const { HttpError, wrap } = require('../utils/errors');
const v = require('../utils/validate');

function present(b, { withQr = false } = {}) {
  const { qr, ...state } = manager.state(b.id);
  return {
    id: b.id, name: b.name, phone: b.phone, description: b.description, method: b.method,
    msg_in: b.msg_in, msg_out: b.msg_out, created_at: b.created_at,
    state: withQr ? { ...state, qr } : state,
  };
}
const botOf = (req) => manager.requireBot(v.id(req.params.id));

router.get('/', wrap(async (req, res) => {
  res.json(db.all('SELECT * FROM bots ORDER BY id DESC').map((b) => present(b)));
}));

router.post('/', wrap(async (req, res) => {
  const name = v.text(req.body.name, { field: 'Nama bot', required: true, max: 60 });
  const phone = v.phone(req.body.phone);
  const description = v.text(req.body.description, { field: 'Deskripsi', max: 300 });
  const method = v.oneOf(req.body.method || 'qr', ['qr', 'pairing'], 'Metode koneksi');
  if (db.get('SELECT id FROM bots WHERE phone = ?', phone)) {
    throw new HttpError(409, 'Nomor ini sudah dipakai bot lain. Satu nomor = satu bot (satu session).');
  }
  const { id } = db.run('INSERT INTO bots(name, phone, description, method) VALUES(?,?,?,?)', name, phone, description, method);
  manager.start(id).catch(() => {}); // QR/pairing code menyusul lewat realtime
  res.status(201).json(present(db.get('SELECT * FROM bots WHERE id = ?', id), { withQr: true }));
}));

router.get('/:id', wrap(async (req, res) => res.json(present(botOf(req), { withQr: true }))));

router.put('/:id', wrap(async (req, res) => {
  const b = botOf(req);
  const name = v.text(req.body.name, { field: 'Nama bot', required: true, max: 60 });
  const description = v.text(req.body.description, { field: 'Deskripsi', max: 300 });
  db.run('UPDATE bots SET name = ?, description = ? WHERE id = ?', name, description, b.id);
  res.json(present(db.get('SELECT * FROM bots WHERE id = ?', b.id), { withQr: true }));
}));

for (const action of ['start', 'stop', 'restart', 'reconnect']) {
  router.post(`/:id/${action}`, wrap(async (req, res) => {
    const b = botOf(req);
    await manager[action](b.id);
    res.json(present(db.get('SELECT * FROM bots WHERE id = ?', b.id), { withQr: true }));
  }));
}

router.delete('/:id', wrap(async (req, res) => {
  await manager.remove(botOf(req).id);
  res.json({ ok: true });
}));

// Pengaturan perilaku bot (jam operasional, blocklist, grup, prefix)
router.get('/:id/settings', wrap(async (req, res) => res.json(merge(botOf(req).settings))));
router.put('/:id/settings', wrap(async (req, res) => {
  const b = botOf(req);
  const clean = sanitize(req.body);
  db.run('UPDATE bots SET settings = ? WHERE id = ?', JSON.stringify(clean), b.id);
  res.json(clean);
}));

// Aturan no-code
router.get('/:id/rules', wrap(async (req, res) => res.json(rules.list(botOf(req).id))));
router.post('/:id/rules', wrap(async (req, res) => res.status(201).json(rules.create(botOf(req).id, req.body))));
router.put('/:id/rules/:ruleId', wrap(async (req, res) => res.json(rules.update(botOf(req).id, v.id(req.params.ruleId), req.body))));
router.post('/:id/rules/:ruleId/toggle', wrap(async (req, res) => res.json(rules.toggle(botOf(req).id, v.id(req.params.ruleId)))));
router.delete('/:id/rules/:ruleId', wrap(async (req, res) => {
  rules.remove(botOf(req).id, v.id(req.params.ruleId));
  res.json({ ok: true });
}));

// Kode kustom per bot
router.get('/:id/code', wrap(async (req, res) => res.json(custom.read(botOf(req).id))));
router.put('/:id/code', wrap(async (req, res) => res.json(custom.save(botOf(req).id, req.body))));
router.post('/:id/code/test', wrap(async (req, res) => {
  const b = botOf(req);
  res.json(await custom.test(b.id, { id: b.id, name: b.name, phone: b.phone }, req.body));
}));

module.exports = router;
