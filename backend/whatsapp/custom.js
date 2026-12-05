/**
 * Kode kustom per bot (fungsi bot buatan pengguna).
 * Kode berjalan di PROSES TERPISAH (runner.js) dengan:
 *  - environment minimal (rahasia NTXA tidak diwariskan)
 *  - permission model Node bila tersedia: hanya boleh baca/tulis folder khusus bot ini
 *    (tidak bisa membaca session WhatsApp/database, tidak bisa spawn proses lain)
 *  - batas waktu per pesan, proses dimatikan jika macet
 * Jujur: akses jaringan tidak dibatasi, dan jika Node tidak mendukung permission model,
 * isolasi file tidak ada. Hanya jalankan kode yang Anda percaya.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { fork } = require('child_process');
const db = require('../database/db');
const paths = require('../utils/paths');
const logger = require('../utils/logger');
const { HttpError } = require('../utils/errors');

const MAX_CODE = 200 * 1024;
const MODES = ['first', 'fallback', 'only'];
const IDLE_MS = 10 * 60 * 1000;
const runnerFile = path.join(__dirname, 'runner.js');
const runners = new Map(); // botId -> entry
const lastErr = new Map(); // botId -> { msg, at }
let warnedNoPermission = false;

const timeoutMs = () => Number(process.env.NTXA_CODE_TIMEOUT_MS) || 5000;
const dirOf = (id) => path.join(paths.storage, 'custom', `bot-${id}`);

const TEMPLATE = `// Fungsi bot kustom — dipanggil untuk setiap pesan masuk.
// msg : { text, number, name, isGroup, mentioned, isNewContact }
// bot : { id, name, phone }
// Kembalikan teks (atau array teks) untuk membalas.
// Kembalikan null / tidak mengembalikan apa-apa = tidak membalas.
module.exports = async function (msg, bot) {
  const text = msg.text.trim().toLowerCase();

  if (text === 'ping') return 'pong 🏓';

  if (text === 'waktu') {
    return 'Sekarang ' + new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  }

  if (text.startsWith('hitung ')) {
    const [a, b] = text.slice(7).split('+').map(Number);
    if (Number.isFinite(a) && Number.isFinite(b)) return String(a + b);
    return 'Format: hitung 2+3';
  }
};
`;

function permissionFlags(dir) {
  const flags = process.allowedNodeEnvironmentFlags;
  const flag = flags.has('--permission') ? '--permission' : flags.has('--experimental-permission') ? '--experimental-permission' : null;
  if (!flag) return null;
  return [
    flag,
    `--allow-fs-read=${runnerFile}`,
    `--allow-fs-read=${dir}`, `--allow-fs-read=${dir}${path.sep}*`,
    `--allow-fs-write=${dir}`, `--allow-fs-write=${dir}${path.sep}*`,
  ];
}

function syntaxCheck(code) {
  try {
    new vm.Script(`(function (exports, require, module, __filename, __dirname) {${code}\n})`, { filename: 'handler.js' }); // eslint-disable-line no-new
  } catch (e) {
    throw new HttpError(400, `Kode tidak valid: ${e.message}`);
  }
}

const row = (botId) => db.get('SELECT * FROM bot_code WHERE bot_id = ?', botId);

function read(botId) {
  const r = row(botId);
  return { code: r?.code || '', enabled: !!r?.enabled, mode: r?.mode || 'first', updated_at: r?.updated_at || null, template: TEMPLATE };
}

function config(botId) {
  const r = row(botId);
  return r && r.enabled && r.code.trim() ? { enabled: true, mode: r.mode } : null;
}

function save(botId, body = {}) {
  const code = typeof body.code === 'string' ? body.code.replace(/\0/g, '') : '';
  if (Buffer.byteLength(code) > MAX_CODE) throw new HttpError(400, 'Kode terlalu besar (maksimal 200 KB).');
  const enabled = body.enabled === true || body.enabled === 1;
  const mode = MODES.includes(body.mode) ? body.mode : 'first';
  if (enabled && !code.trim()) throw new HttpError(400, 'Tulis atau upload kode dulu sebelum mengaktifkannya.');
  if (code.trim()) syntaxCheck(code);
  db.run(
    `INSERT INTO bot_code(bot_id, code, enabled, mode, updated_at) VALUES(?,?,?,?,?)
     ON CONFLICT(bot_id) DO UPDATE SET code=excluded.code, enabled=excluded.enabled, mode=excluded.mode, updated_at=excluded.updated_at`,
    botId, code, enabled, mode, new Date().toISOString(),
  );
  dispose(botId);
  lastErr.delete(botId);
  logger.log(`bot:${botId}`, 'info', `Kode kustom disimpan (${enabled ? 'aktif' : 'nonaktif'}, mode ${mode}).`);
  return read(botId);
}

function kill(e) {
  clearTimeout(e.idle);
  try { e.child.kill('SIGKILL'); } catch { /* sudah mati */ }
}

function dispose(botId) {
  const e = runners.get(botId);
  if (e) { runners.delete(botId); kill(e); }
}

function remove(botId) {
  dispose(botId);
  lastErr.delete(botId);
  fs.rmSync(dirOf(botId), { recursive: true, force: true });
}

function spawnRunner(botId) {
  const r = row(botId);
  if (!r || !r.code.trim()) throw new Error('Belum ada kode kustom.');
  const dir = dirOf(botId);
  fs.mkdirSync(dir, { recursive: true });
  const handlerPath = path.join(dir, 'handler.js');
  fs.writeFileSync(handlerPath, r.code, { mode: 0o644 });

  const perm = permissionFlags(dir);
  if (!perm && !warnedNoPermission) {
    warnedNoPermission = true;
    logger.log('system', 'warn', 'Node ini tidak mendukung permission model: kode kustom berjalan TANPA isolasi akses file.');
  }
  const env = { NODE_ENV: 'production' };
  for (const k of ['PATH', 'TZ', 'LANG', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot']) if (process.env[k] !== undefined) env[k] = process.env[k];

  const child = fork(runnerFile, [handlerPath], { cwd: dir, env, execArgv: perm || [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], serialization: 'json' });
  const scope = `bot:${botId}`;
  const e = { child, pending: new Map(), seq: 0, failure: null, failedAt: 0, idle: null };
  e.ready = new Promise((resolve, reject) => { e.resolveReady = resolve; e.rejectReady = reject; });
  e.ready.catch(() => {});
  const readyTimer = setTimeout(() => e.rejectReady(new Error('Runner kode tidak siap tepat waktu.')), 8000);

  const pump = (stream, level) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line.trim()) logger.log(scope, level, `[kode] ${line}`);
      }
    });
  };
  pump(child.stdout, 'info');
  pump(child.stderr, 'warn');

  child.on('message', (m) => {
    if (m.type === 'ready') { clearTimeout(readyTimer); e.resolveReady(); }
    else if (m.type === 'load-error') {
      clearTimeout(readyTimer);
      e.failure = new Error(`Kode gagal dimuat: ${m.error}`);
      e.failedAt = Date.now();
      e.rejectReady(e.failure);
    } else if (m.type === 'result') {
      const p = e.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.t);
      e.pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error));
      else p.resolve(m.out);
    }
  });
  child.on('exit', (code) => {
    clearTimeout(readyTimer);
    for (const p of e.pending.values()) { clearTimeout(p.t); p.reject(new Error('Proses kode berhenti mendadak.')); }
    e.pending.clear();
    if (runners.get(botId) === e && !e.failure) runners.delete(botId);
    if (code && !e.failure) logger.log(scope, 'warn', `Proses kode berhenti (kode ${code}).`);
  });
  child.on('error', (err) => e.rejectReady(err));
  runners.set(botId, e);
  return e;
}

const cleanReplies = (out) => (Array.isArray(out) ? out : []).filter((s) => typeof s === 'string' && s.trim()).slice(0, 5).map((s) => s.slice(0, 4000));

async function run(botId, msg, bot) {
  let e = runners.get(botId);
  if (e?.failure && Date.now() - e.failedAt < 30000) throw e.failure;
  if (!e || e.failure) { if (e) runners.delete(botId); e = spawnRunner(botId); }
  await e.ready;
  clearTimeout(e.idle);
  e.idle = setTimeout(() => dispose(botId), IDLE_MS);
  e.idle.unref?.();
  return new Promise((resolve, reject) => {
    const id = ++e.seq;
    const t = setTimeout(() => {
      e.pending.delete(id);
      kill(e);
      runners.delete(botId);
      reject(new Error(`Kode melebihi batas waktu ${timeoutMs() / 1000} detik dan dihentikan.`));
    }, timeoutMs());
    e.pending.set(id, { resolve: (o) => resolve(cleanReplies(o)), reject, t });
    try { e.child.send({ type: 'msg', id, msg, bot }); } catch (err) { clearTimeout(t); e.pending.delete(id); reject(err); }
  });
}

// Dipakai saat ada pesan sungguhan: error dicatat ke log bot (maksimal sekali per menit per jenis error), tidak melempar.
async function runSafe(botId, msg, bot) {
  try {
    return await run(botId, msg, bot);
  } catch (err) {
    const prev = lastErr.get(botId);
    if (!prev || prev.msg !== err.message || Date.now() - prev.at > 60000) {
      lastErr.set(botId, { msg: err.message, at: Date.now() });
      logger.log(`bot:${botId}`, 'error', `Kode kustom error: ${err.message}`);
    }
    return [];
  }
}

// Tes dari dashboard: tidak mengirim apa pun ke WhatsApp.
async function test(botId, bot, body = {}) {
  const text = typeof body.text === 'string' ? body.text.slice(0, 1000) : '';
  const msg = { text, number: '6280000000000', name: 'Tester', isGroup: false, mentioned: false, isNewContact: false };
  const t0 = Date.now();
  try {
    const replies = await run(botId, msg, bot);
    return { ok: true, replies, ms: Date.now() - t0 };
  } catch (err) {
    return { ok: false, error: err.message, ms: Date.now() - t0 };
  }
}

function shutdown() {
  for (const id of [...runners.keys()]) dispose(id);
}

module.exports = { read, save, config, run, runSafe, test, dispose, remove, shutdown, syntaxCheck, TEMPLATE, MODES };
