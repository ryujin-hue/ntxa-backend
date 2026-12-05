const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.NTXA_STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'ntxa-custom-'));
process.env.NTXA_CODE_TIMEOUT_MS = '1500';
const db = require('../backend/database/db');
db.open();
const custom = require('../backend/whatsapp/custom');

const botId = db.run('INSERT INTO bots(name, phone) VALUES(?,?)', 'Tes', '6281200000009').id;
const info = { id: botId, name: 'Tes', phone: '6281200000009' };
const msg = (text) => ({ text, number: '6281', name: 'Budi', isGroup: false, mentioned: false, isNewContact: false });
const hasPerm = process.allowedNodeEnvironmentFlags.has('--permission') || process.allowedNodeEnvironmentFlags.has('--experimental-permission');

test.after(() => { custom.shutdown(); db.close(); fs.rmSync(process.env.NTXA_STORAGE, { recursive: true, force: true }); });

test('template bawaan valid dan berjalan', async () => {
  custom.save(botId, { code: custom.TEMPLATE, enabled: true, mode: 'first' });
  assert.deepStrictEqual(await custom.run(botId, msg('ping'), info), ['pong 🏓']);
  assert.deepStrictEqual(await custom.run(botId, msg('hitung 2+3'), info), ['5']);
  assert.deepStrictEqual(await custom.run(botId, msg('halo'), info), []);
});

test('balasan array & objek dinormalisasi, maksimal 5', async () => {
  custom.save(botId, { code: 'module.exports = (m) => ["a","b",{text:"c"},null,"d","e","f"];', enabled: true });
  assert.deepStrictEqual(await custom.run(botId, msg('x'), info), ['a', 'b', 'c', 'd', 'e']);
});

test('sintaks salah ditolak saat simpan', () => {
  assert.throws(() => custom.save(botId, { code: 'module.exports = (', enabled: true }), /Kode tidak valid/);
  assert.throws(() => custom.save(botId, { code: '   ', enabled: true }));
});

test('error di dalam handler dilaporkan, proses tetap hidup', async () => {
  custom.save(botId, { code: 'module.exports = (m) => { if (m.text==="boom") throw new Error("meledak"); return "ok"; };', enabled: true });
  await assert.rejects(custom.run(botId, msg('boom'), info), /meledak/);
  assert.deepStrictEqual(await custom.run(botId, msg('x'), info), ['ok']);
});

test('loop tak berujung dihentikan oleh batas waktu', async () => {
  custom.save(botId, { code: 'module.exports = () => { while (true) {} };', enabled: true });
  await assert.rejects(custom.run(botId, msg('x'), info), /batas waktu/);
  custom.save(botId, { code: 'module.exports = () => "pulih";', enabled: true });
  assert.deepStrictEqual(await custom.run(botId, msg('x'), info), ['pulih']);
});

test('handler yang bukan fungsi gagal dimuat dengan pesan jelas', async () => {
  custom.save(botId, { code: 'module.exports = 123;', enabled: true });
  await assert.rejects(custom.run(botId, msg('x'), info), /harus mengisi module.exports/);
});

test('isolasi: kode tidak bisa membaca file di luar foldernya (permission model)', { skip: !hasPerm && 'Node tanpa permission model' }, async () => {
  const secret = path.join(process.env.NTXA_STORAGE, 'rahasia.txt');
  fs.writeFileSync(secret, 'RAHASIA');
  custom.save(botId, { code: `module.exports = () => require('fs').readFileSync(${JSON.stringify(secret)}, 'utf8');`, enabled: true });
  await assert.rejects(custom.run(botId, msg('x'), info), /ERR_ACCESS_DENIED|Access to this API has been restricted/);
});

test('isolasi: kode tidak bisa menjalankan proses lain', { skip: !hasPerm && 'Node tanpa permission model' }, async () => {
  custom.save(botId, { code: `module.exports = () => require('child_process').execSync('echo hi').toString();`, enabled: true });
  await assert.rejects(custom.run(botId, msg('x'), info), /ERR_ACCESS_DENIED|restricted/);
});

test('environment rahasia tidak diwariskan', async () => {
  process.env.RAHASIA_SERVER = 'jangan-bocor';
  custom.save(botId, { code: 'module.exports = () => String(process.env.RAHASIA_SERVER);', enabled: true });
  assert.deepStrictEqual(await custom.run(botId, msg('x'), info), ['undefined']);
});

test('test() dari dashboard mengembalikan hasil atau error', async () => {
  custom.save(botId, { code: 'module.exports = (m) => "echo: " + m.text;', enabled: true });
  const ok = await custom.test(botId, info, { text: 'halo' });
  assert.strictEqual(ok.ok, true);
  assert.deepStrictEqual(ok.replies, ['echo: halo']);
});
