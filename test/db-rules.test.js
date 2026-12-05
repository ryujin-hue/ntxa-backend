const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.NTXA_STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'ntxa-test-'));
const db = require('../backend/database/db');
const rules = require('../backend/services/rules');
const v = require('../backend/utils/validate');
db.open();

test.after(() => { db.close(); fs.rmSync(process.env.NTXA_STORAGE, { recursive: true, force: true }); });

test('validasi nomor WhatsApp', () => {
  assert.strictEqual(v.phone('+62 812-3456-7890'), '6281234567890');
  assert.throws(() => v.phone('081234567890'));
  assert.throws(() => v.phone('123'));
});

test('CRUD aturan tersimpan di SQLite', () => {
  const botId = db.run('INSERT INTO bots(name, phone) VALUES(?,?)', 'Tes', '6281200000001').id;
  const r = rules.create(botId, { type: 'keyword', keyword: 'harga', reply: 'Hubungi admin' });
  assert.strictEqual(r.enabled, true);
  const m = rules.create(botId, { type: 'menu', keyword: 'menu', reply: 'Menu', items: [{ label: 'A', reply: 'a' }] });
  assert.strictEqual(m.items.length, 1);
  assert.strictEqual(rules.list(botId).length, 2);
  assert.strictEqual(rules.toggle(botId, r.id).enabled, false);
  assert.strictEqual(rules.loadActive(botId).length, 1);
  const u = rules.update(botId, r.id, { type: 'keyword', keyword: 'promo', reply: 'Diskon', enabled: true });
  assert.strictEqual(u.keyword, 'promo');
  rules.remove(botId, r.id);
  assert.strictEqual(rules.list(botId).length, 1);
});

test('validasi aturan', () => {
  const botId = db.get('SELECT id FROM bots LIMIT 1').id;
  assert.throws(() => rules.create(botId, { type: 'keyword', keyword: '', reply: 'x' }));
  assert.throws(() => rules.create(botId, { type: 'command', keyword: 'ada spasi', reply: 'x' }));
  assert.throws(() => rules.create(botId, { type: 'menu', keyword: 'menu', reply: 'x', items: [] }));
  assert.throws(() => rules.create(botId, { type: 'hack', reply: 'x' }));
});

test('hapus bot menghapus aturan (cascade) & nomor unik', () => {
  assert.throws(() => db.run('INSERT INTO bots(name, phone) VALUES(?,?)', 'Dup', '6281200000001'));
  const botId = db.get('SELECT id FROM bots LIMIT 1').id;
  db.run('DELETE FROM bots WHERE id = ?', botId);
  assert.strictEqual(db.get('SELECT COUNT(*) AS n FROM rules').n, 0);
});

test('pengaturan tersimpan', () => {
  db.setSetting('port', 4010);
  assert.strictEqual(db.getSetting('port'), '4010');
});
