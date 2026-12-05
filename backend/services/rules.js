const db = require('../database/db');
const { HttpError } = require('../utils/errors');
const v = require('../utils/validate');

const TYPES = ['keyword', 'auto_reply', 'welcome', 'menu', 'command'];
const MATCHES = ['contains', 'exact', 'starts'];
const MAX_RULES_PER_BOT = 300;

const parseItems = (s) => { try { const a = JSON.parse(s); return Array.isArray(a) ? a : []; } catch { return []; } };
const present = (r) => ({ ...r, enabled: !!r.enabled, items: parseItems(r.items) });

const list = (botId) => db.all('SELECT * FROM rules WHERE bot_id = ? ORDER BY type, priority DESC, id', botId).map(present);
const loadActive = (botId) => db.all('SELECT * FROM rules WHERE bot_id = ? AND enabled = 1 ORDER BY priority DESC, id', botId).map(present);

function sanitize(body = {}) {
  const type = v.oneOf(body.type, TYPES, 'Jenis aturan');
  const rule = {
    type,
    name: v.text(body.name, { field: 'Nama aturan', max: 80 }),
    keyword: '',
    match_type: 'contains',
    reply: v.text(body.reply, { field: 'Balasan', max: 2000, required: type !== 'menu' }),
    items: [],
    enabled: body.enabled === undefined ? true : v.bool(body.enabled),
  };

  if (type === 'keyword' || type === 'menu') {
    rule.keyword = v.text(body.keyword, { field: 'Keyword', required: true, max: 100 });
    rule.match_type = v.oneOf(body.match_type || 'contains', MATCHES, 'Jenis pencocokan');
  }
  if (type === 'command') {
    rule.keyword = v.text(body.keyword, { field: 'Nama perintah', required: true, max: 30 }).toLowerCase();
    if (!/^[a-z0-9_-]+$/.test(rule.keyword)) throw new HttpError(400, 'Nama perintah hanya boleh huruf, angka, - dan _ (tanpa spasi/prefix)');
  }
  if (type === 'menu') {
    if (!Array.isArray(body.items) || body.items.length < 1) throw new HttpError(400, 'Menu butuh minimal 1 pilihan');
    if (body.items.length > 20) throw new HttpError(400, 'Menu maksimal 20 pilihan');
    rule.items = body.items.map((it, i) => ({
      label: v.text(it?.label, { field: `Pilihan ${i + 1} (judul)`, required: true, max: 80 }),
      reply: v.text(it?.reply, { field: `Pilihan ${i + 1} (balasan)`, required: true, max: 2000 }),
    }));
  }
  return rule;
}

function assertOwned(botId, ruleId) {
  const r = db.get('SELECT * FROM rules WHERE id = ? AND bot_id = ?', ruleId, botId);
  if (!r) throw new HttpError(404, 'Aturan tidak ditemukan');
  return r;
}

function create(botId, body) {
  const n = db.get('SELECT COUNT(*) AS n FROM rules WHERE bot_id = ?', botId).n;
  if (n >= MAX_RULES_PER_BOT) throw new HttpError(400, `Maksimal ${MAX_RULES_PER_BOT} aturan per bot`);
  const r = sanitize(body);
  const { id } = db.run(
    'INSERT INTO rules(bot_id,type,name,keyword,match_type,reply,items,enabled) VALUES(?,?,?,?,?,?,?,?)',
    botId, r.type, r.name, r.keyword, r.match_type, r.reply, JSON.stringify(r.items), r.enabled,
  );
  return present(db.get('SELECT * FROM rules WHERE id = ?', id));
}

function update(botId, ruleId, body) {
  assertOwned(botId, ruleId);
  const r = sanitize(body);
  db.run(
    'UPDATE rules SET type=?,name=?,keyword=?,match_type=?,reply=?,items=?,enabled=? WHERE id=?',
    r.type, r.name, r.keyword, r.match_type, r.reply, JSON.stringify(r.items), r.enabled, ruleId,
  );
  return present(db.get('SELECT * FROM rules WHERE id = ?', ruleId));
}

function toggle(botId, ruleId) {
  const r = assertOwned(botId, ruleId);
  db.run('UPDATE rules SET enabled = ? WHERE id = ?', r.enabled ? 0 : 1, ruleId);
  return present(db.get('SELECT * FROM rules WHERE id = ?', ruleId));
}

function remove(botId, ruleId) {
  assertOwned(botId, ruleId);
  db.run('DELETE FROM rules WHERE id = ?', ruleId);
}

module.exports = { list, loadActive, create, update, toggle, remove, sanitize, TYPES };
