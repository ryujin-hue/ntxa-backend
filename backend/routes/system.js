const fs = require('fs');
const path = require('path');
const router = require('express').Router();
const db = require('../database/db');
const paths = require('../utils/paths');
const manager = require('../bot-manager');
const external = require('../services/external');
const backup = require('../services/backup');
const logger = require('../utils/logger');
const { backupZip } = require('../middleware/upload');
const { HttpError, wrap } = require('../utils/errors');
const v = require('../utils/validate');
const pkg = require('../../package.json');

/** Supervisor diaktifkan? NTXA_SUPERVISED=1. */
function isSupervised() {
  return process.env.NTXA_SUPERVISED === '1';
}

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let items;
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) stack.push(p);
      else { try { total += fs.statSync(p).size; } catch { /* abaikan */ } }
    }
  }
  return total;
}
const fileSize = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };

function resolvePort() {
  return Number(process.env.PORT) || Number(db.getSetting('port')) || 3000;
}

router.get('/health', (req, res) => res.json({ ok: true, version: pkg.version }));

router.get('/stats', wrap(async (req, res) => {
  const bots = db.all('SELECT id, msg_in, msg_out FROM bots');
  const active = bots.filter((b) => manager.state(b.id).status === 'connected').length;
  res.json({
    totalBots: bots.length,
    activeBots: active,
    offlineBots: bots.length - active,
    messagesIn: bots.reduce((a, b) => a + b.msg_in, 0),
    messagesOut: bots.reduce((a, b) => a + b.msg_out, 0),
    externalTotal: db.get('SELECT COUNT(*) AS n FROM external_bots').n,
    externalRunning: external.runningCount(),
  });
}));

router.get('/logs', wrap(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
  const where = [];
  const params = [];
  if (req.query.scope && /^(system|bot:\d+|ext:\d+)$/.test(req.query.scope)) { where.push('scope = ?'); params.push(req.query.scope); }
  if (req.query.levels) {
    const lv = String(req.query.levels).split(',').filter((l) => logger.LEVELS.includes(l));
    if (lv.length) { where.push(`level IN (${lv.map(() => '?').join(',')})`); params.push(...lv); }
  }
  const sql = `SELECT * FROM (SELECT * FROM logs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?) ORDER BY id ASC`;
  res.json(db.all(sql, ...params, limit));
}));

router.delete('/logs', wrap(async (req, res) => {
  db.run('DELETE FROM logs');
  res.json({ ok: true });
}));

router.get('/system/info', wrap(async (req, res) => {
  const sessionDirs = fs.existsSync(paths.sessions) ? fs.readdirSync(paths.sessions, { withFileTypes: true }).filter((d) => d.isDirectory()).length : 0;
  res.json({
    app: { name: 'NTXA', version: pkg.version },
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    uptimeSec: Math.floor(process.uptime()),
    runningPort: req.socket.localPort,
    configuredPort: resolvePort(),
    portFromEnv: !!process.env.PORT,
    supervised: isSupervised(),
    database: {
      file: 'storage/ntxa.db',
      sizeBytes: fileSize(paths.dbFile) + fileSize(`${paths.dbFile}-wal`),
      bots: db.get('SELECT COUNT(*) AS n FROM bots').n,
      rules: db.get('SELECT COUNT(*) AS n FROM rules').n,
      logs: db.get('SELECT COUNT(*) AS n FROM logs').n,
    },
    sessions: { dir: 'storage/sessions', sizeBytes: dirSize(paths.sessions), count: sessionDirs },
  });
}));

router.put('/system/settings', wrap(async (req, res) => {
  const port = v.int(req.body.port, { field: 'Port', min: 1024, max: 65535 });
  db.setSetting('port', port);
  res.json({ port, needsRestart: true });
}));

router.get('/system/backup', wrap(async (req, res) => {
  const buf = backup.createBackup();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="ntxa-backup-${stamp}.zip"`);
  res.send(buf);
}));

router.post('/system/restore', backupZip, wrap(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Pilih file backup (.zip) terlebih dahulu.');
  try { backup.stageRestore(req.file.path); } finally { fs.rmSync(req.file.path, { force: true }); }
  logger.log('system', 'warn', 'Backup siap diterapkan. Restart server untuk menyelesaikan restore.');
  res.json({ ok: true, needsRestart: true });
}));

router.post('/system/restart', wrap(async (req, res) => {
  if (!isSupervised()) {
    throw new HttpError(400, 'Restart dari dashboard hanya tersedia jika dijalankan dengan "npm start". Hentikan (Ctrl+C) lalu jalankan ulang secara manual.');
  }
  res.json({ ok: true });
  setTimeout(() => process.emit('ntxa:restart'), 300);
}));

module.exports = router;
