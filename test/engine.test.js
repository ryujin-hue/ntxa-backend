const test = require('node:test');
const assert = require('node:assert');
const { decide, isOpen } = require('../backend/whatsapp/engine');
const { merge, sanitize } = require('../backend/bot-manager/settings');

const mkState = () => ({ menus: new Map(), cooldowns: new Map() });
const R = (o) => ({ enabled: 1, items: [], match_type: 'contains', keyword: '', reply: '', ...o });
const base = { jid: '628111@s.whatsapp.net', number: '628111', name: 'Budi', isGroup: false, isNewContact: false };
const run = (text, rules, over = {}, settings = merge({}), state = mkState()) =>
  decide({ ...base, text, ...over }, { rules, settings, botName: 'Toko', state });

test('keyword reply (contains, case-insensitive)', () => {
  const rules = [R({ id: 1, type: 'keyword', keyword: 'harga', reply: 'Hubungi admin, {name}.' })];
  assert.deepStrictEqual(run('Berapa HARGA nya?', rules).replies, ['Hubungi admin, Budi.']);
  assert.strictEqual(run('halo', rules).replies.length, 0);
});

test('exact & starts match', () => {
  const rules = [R({ id: 1, type: 'keyword', keyword: 'info', match_type: 'exact', reply: 'ok' })];
  assert.strictEqual(run('info', rules).replies.length, 1);
  assert.strictEqual(run('info produk', rules).replies.length, 0);
});

test('menu interaktif: kirim menu lalu balas angka', () => {
  const rules = [R({ id: 5, type: 'menu', keyword: 'menu', reply: 'Menu {bot}:', items: [{ label: 'Produk', reply: 'Daftar produk' }, { label: 'Admin', reply: 'Hubungi admin' }] })];
  const state = mkState();
  const r1 = run('menu', rules, {}, merge({}), state);
  assert.match(r1.replies[0], /1\. Produk/);
  assert.match(r1.replies[0], /Menu Toko:/);
  assert.deepStrictEqual(run('2', rules, {}, merge({}), state).replies, ['Hubungi admin']);
  assert.strictEqual(run('2', rules, {}, merge({}), state).replies.length, 0); // state sekali pakai
});

test('custom command dengan argumen', () => {
  const rules = [R({ id: 2, type: 'command', keyword: 'cek', reply: 'Cek: {args}' })];
  assert.deepStrictEqual(run('!cek abc 123', rules).replies, ['Cek: abc 123']);
  assert.strictEqual(run('cek abc', rules).replies.length, 0);
});

test('welcome untuk kontak baru + keyword tetap jalan', () => {
  const rules = [R({ id: 1, type: 'welcome', reply: 'Selamat datang' }), R({ id: 2, type: 'keyword', keyword: 'harga', reply: 'Rp1' })];
  assert.deepStrictEqual(run('halo', rules, { isNewContact: true }).replies, ['Selamat datang']);
  assert.deepStrictEqual(run('harga', rules, { isNewContact: true }).replies, ['Selamat datang', 'Rp1']);
  assert.deepStrictEqual(run('halo', rules).replies, []);
});

test('auto reply dengan cooldown', () => {
  const rules = [R({ id: 1, type: 'auto_reply', reply: 'Kami balas nanti' })];
  const state = mkState();
  assert.strictEqual(run('apa kabar', rules, {}, merge({}), state).replies.length, 1);
  assert.strictEqual(run('halo lagi', rules, {}, merge({}), state).replies.length, 0);
});

test('blocklist menolak nomor', () => {
  const rules = [R({ id: 1, type: 'keyword', keyword: 'halo', reply: 'hai' })];
  const s = merge({ blocklist: ['628111'] });
  assert.strictEqual(run('halo', rules, {}, s).reason, 'blocked');
});

test('mode grup: command_only, mention, ignore, all', () => {
  const rules = [R({ id: 1, type: 'keyword', keyword: 'halo', reply: 'hai' }), R({ id: 2, type: 'command', keyword: 'p', reply: 'pong' })];
  const g = { isGroup: true, jid: '1@g.us' };
  assert.strictEqual(run('halo', rules, g, merge({})).replies.length, 0);
  assert.deepStrictEqual(run('!p', rules, g, merge({})).replies, ['pong']);
  assert.strictEqual(run('halo', rules, g, merge({ group: { mode: 'mention' } })).replies.length, 0);
  assert.strictEqual(run('halo', rules, { ...g, mentioned: true }, merge({ group: { mode: 'mention' } })).replies.length, 1);
  assert.strictEqual(run('!p', rules, g, merge({ group: { mode: 'ignore' } })).replies.length, 0);
  assert.strictEqual(run('halo', rules, g, merge({ group: { mode: 'all' } })).replies.length, 1);
});

test('jam operasional + pesan di luar jam (sekali per jam)', () => {
  const hours = { enabled: true, timezone: 'UTC', days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', closedMessage: 'Tutup' };
  const rules = [R({ id: 1, type: 'keyword', keyword: 'halo', reply: 'hai' })];
  const state = mkState();
  const s = merge({ hours });
  const sat = new Date('2026-12-05T10:00:00Z'); // Sabtu
  assert.strictEqual(isOpen(s.hours, sat), false);
  assert.deepStrictEqual(run('halo', rules, { now: sat }, s, state).replies, ['Tutup']);
  assert.deepStrictEqual(run('halo', rules, { now: sat }, s, state).replies, []);
  assert.strictEqual(run('halo', rules, { now: new Date('2026-12-02T10:00:00Z') }, s, mkState()).replies[0], 'hai'); // Rabu
});

test('jam operasional melewati tengah malam', () => {
  const h = { enabled: true, timezone: 'UTC', days: [5], start: '20:00', end: '04:00' }; // Jumat malam
  assert.strictEqual(isOpen(h, new Date('2026-12-04T22:00:00Z')), true);  // Jumat 22:00
  assert.strictEqual(isOpen(h, new Date('2026-12-05T02:00:00Z')), true);  // Sabtu 02:00 (lanjutan Jumat)
  assert.strictEqual(isOpen(h, new Date('2026-12-05T05:00:00Z')), false);
});

test('sanitize pengaturan bot menolak input buruk', () => {
  assert.throws(() => sanitize({ prefix: 'a b' }));
  assert.throws(() => sanitize({ hours: { enabled: true, days: [], start: '08:00', end: '17:00' } }));
  assert.throws(() => sanitize({ hours: { start: '25:00', end: '17:00' } }));
  assert.throws(() => sanitize({ hours: { timezone: 'Mars/Olympus' } }));
  const ok = sanitize({ blocklist: ['+62 811-222', 'abc'], group: { mode: 'all' } });
  assert.deepStrictEqual(ok.blocklist, ['62811222']);
});
