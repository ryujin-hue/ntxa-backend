/**
 * Upload & jalankan source code bot milik pengguna (ZIP berisi project Node.js).
 *
 * PENTING (jujur): ini BUKAN sandbox. Kode yang diupload berjalan sebagai proses anak
 * dengan hak akses user OS yang sama dengan NTXA. Perlindungan yang ada:
 * validasi & ekstraksi ZIP aman, environment variable bersih (rahasia NTXA tidak diwariskan),
 * install dengan --ignore-scripts secara default, proses terpisah yang bisa distop, dan
 * konfirmasi risiko sebelum dijalankan. Hanya jalankan kode yang Anda percaya.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const db = require('../database/db');
const paths = require('../utils/paths');
const logger = require('../utils/logger');
const realtime = require('../utils/realtime');
const { HttpError } = require('../utils/errors');
const { safeExtract, hasZipMagic } = require('../utils/zip');

const isWin = process.platform === 'win32';
const procs = new Map(); // id -> { child, kind, stopping }
const states = new Map(); // id -> { status, pid, startedAt, exitCode }

const ENV_PASS = ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TMPDIR', 'TEMP', 'TMP', 'SystemRoot', 'ComSpec', 'PATHEXT', 'PREFIX', 'LANG', 'TZ'];
const ENV_BLOCKED = new Set(['PATH', 'NODE_OPTIONS', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'DYLD_INSERT_LIBRARIES', 'PATHEXT', 'COMSPEC']);
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SCRIPT_HOOKS = ['preinstall', 'install', 'postinstall'];

const dirOf = (id) => path.join(paths.uploads, `ext-${id}`);
const stripAnsi = (s) => s.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');
const parseJson = (s, fb) => { try { return JSON.parse(s); } catch { return fb; } };

function requireRow(id) {
  const row = db.get('SELECT * FROM external_bots WHERE id = ?', id);
  if (!row) throw new HttpError(404, 'Project tidak ditemukan');
  return row;
}

function getState(id) {
  return states.get(id) || { status: 'stopped', pid: null, startedAt: null, exitCode: null };
}
function setState(id, patch) {
  const s = { ...getState(id), ...patch };
  states.set(id, s);
  realtime.emit('ext:state', { id, ...s });
  return s;
}

function readPackage(folder) {
  try { return JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8')); } catch { return null; }
}

function startCommand(folder, pkg) {
  if (pkg?.scripts?.start) return { cmd: 'npm', args: ['start'], label: 'npm start' };
  const main = typeof pkg?.main === 'string' && pkg.main ? pkg.main : 'index.js';
  const full = path.resolve(folder, main);
  if (full.startsWith(path.resolve(folder) + path.sep) && fs.existsSync(full)) {
    return { cmd: process.execPath, args: [main], label: `node ${main}` };
  }
  return null;
}

function walk(root, maxDepth = 3, maxItems = 400) {
  const out = [];
  (function rec(dir, depth) {
    if (depth > maxDepth || out.length >= maxItems) return;
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    items.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
    for (const it of items) {
      if (out.length >= maxItems) return;
      if (it.name === 'node_modules' || it.name === '.git') continue;
      const full = path.join(dir, it.name);
      if (it.isDirectory()) {
        out.push({ path: path.relative(root, full).replace(/\\/g, '/'), type: 'dir', depth });
        rec(full, depth + 1);
      } else if (it.isFile()) {
        out.push({ path: path.relative(root, full).replace(/\\/g, '/'), type: 'file', depth, size: fs.statSync(full).size });
      }
    }
  })(root, 0);
  return out;
}

function suggestedEnv(folder) {
  for (const f of ['.env.example', '.env.sample', '.env.template']) {
    try {
      return [...new Set(fs.readFileSync(path.join(folder, f), 'utf8').split(/\r?\n/)
        .map((l) => l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]).filter(Boolean))];
    } catch { /* coba file berikutnya */ }
  }
  return [];
}

function summary(row) {
  return { id: row.id, name: row.name, created_at: row.created_at, acknowledged: !!row.acknowledged, state: getState(row.id) };
}

const list = () => db.all('SELECT * FROM external_bots ORDER BY id DESC').map(summary);

function detail(id) {
  const row = requireRow(id);
  const folder = dirOf(id);
  const pkg = readPackage(folder);
  const sc = startCommand(folder, pkg);
  const deps = Object.entries(pkg?.dependencies || {}).map(([name, version]) => ({
    name, version, installed: fs.existsSync(path.join(folder, 'node_modules', name)),
  }));
  const warnings = [];
  if (!sc) warnings.push('Tidak ada script "start" di package.json dan file utama tidak ditemukan. Bot tidak bisa dijalankan.');
  const hooks = SCRIPT_HOOKS.filter((h) => pkg?.scripts?.[h]);
  if (hooks.length) warnings.push(`package.json punya script ${hooks.join(', ')} yang akan jalan saat install. Periksa isinya sebelum mengaktifkan install scripts.`);
  const envObj = parseJson(row.env, {});
  return {
    ...summary(row),
    pkg: pkg && { name: pkg.name, version: pkg.version, description: pkg.description, main: pkg.main, engines: pkg.engines, scripts: pkg.scripts },
    startCommand: sc?.label || null,
    nodeModulesInstalled: fs.existsSync(path.join(folder, 'node_modules')),
    deps,
    warnings,
    env: Object.keys(envObj), // nilai TIDAK pernah dikirim ke browser
    suggestedEnv: suggestedEnv(folder),
    tree: walk(folder),
  };
}

function findProjectRoot(tmp) {
  if (fs.existsSync(path.join(tmp, 'package.json'))) return tmp;
  const entries = fs.readdirSync(tmp, { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && e.name !== '__MACOSX');
  if (entries.length === 1 && entries[0].isDirectory() && fs.existsSync(path.join(tmp, entries[0].name, 'package.json'))) {
    return path.join(tmp, entries[0].name);
  }
  throw new HttpError(400, 'package.json tidak ditemukan. Pastikan ZIP berisi project Node.js dengan package.json di root (atau di satu folder teratas).');
}

async function createFromZip({ file, name }) {
  const { id } = db.run('INSERT INTO external_bots(name, folder) VALUES(?, ?)', name, '');
  const tmp = `${dirOf(id)}.tmp`;
  try {
    if (!hasZipMagic(file.path)) throw new HttpError(400, 'File bukan ZIP yang valid.');
    const info = safeExtract(file.path, tmp);
    if (info.files === 0) throw new HttpError(400, 'ZIP kosong.');
    const root = findProjectRoot(tmp);
    fs.renameSync(root, dirOf(id));
    db.run('UPDATE external_bots SET folder = ? WHERE id = ?', `ext-${id}`, id);
    logger.log(`ext:${id}`, 'success', `Project "${name}" diupload (${info.files} file).`);
    return detail(id);
  } catch (e) {
    fs.rmSync(dirOf(id), { recursive: true, force: true });
    db.run('DELETE FROM external_bots WHERE id = ?', id);
    throw e;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(file.path, { force: true });
  }
}

function setEnv(id, vars) {
  const row = requireRow(id);
  if (!Array.isArray(vars)) throw new HttpError(400, 'Format environment variable tidak valid');
  if (vars.length > 100) throw new HttpError(400, 'Maksimal 100 environment variable');
  const old = parseJson(row.env, {});
  const next = {};
  for (const item of vars) {
    const key = String(item?.key ?? '').trim();
    if (!ENV_KEY.test(key)) throw new HttpError(400, `Nama variable "${key}" tidak valid (huruf, angka, underscore).`);
    if (ENV_BLOCKED.has(key.toUpperCase())) throw new HttpError(400, `Variable ${key} tidak boleh diubah demi keamanan.`);
    if (typeof item.value === 'string' && item.value !== '') {
      if (item.value.length > 4000) throw new HttpError(400, `Nilai ${key} terlalu panjang`);
      next[key] = item.value.replace(/\0/g, '');
    } else if (key in old) {
      next[key] = old[key]; // nilai kosong dari form = pertahankan nilai lama
    } else {
      next[key] = '';
    }
  }
  db.run('UPDATE external_bots SET env = ? WHERE id = ?', JSON.stringify(next), id);
  return Object.keys(next);
}

function launch(id, { cmd, args, kind, env: extraEnv = {} }) {
  const folder = dirOf(id);
  const scope = `ext:${id}`;
  const env = {};
  for (const k of ENV_PASS) if (process.env[k] !== undefined) env[k] = process.env[k];
  Object.assign(env, extraEnv);

  let child;
  try {
    child = spawn(cmd, args, { cwd: folder, env, stdio: ['ignore', 'pipe', 'pipe'], detached: !isWin, shell: isWin && cmd === 'npm', windowsHide: true });
  } catch (e) {
    logger.log(scope, 'error', `Gagal menjalankan proses: ${e.message}`);
    throw new HttpError(500, `Gagal menjalankan proses: ${e.message}`);
  }
  const entry = { child, kind, stopping: false };
  procs.set(id, entry);
  setState(id, { status: kind === 'install' ? 'installing' : 'running', pid: child.pid, startedAt: Date.now(), exitCode: null });

  const pump = (stream, level) => {
    let buf = '';
    stream.on('data', (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = stripAnsi(buf.slice(0, i).replace(/\r$/, ''));
        buf = buf.slice(i + 1);
        if (line.trim()) logger.log(scope, level, line);
      }
      if (buf.length > 8000) { logger.log(scope, level, stripAnsi(buf)); buf = ''; }
    });
  };
  pump(child.stdout, 'info');
  pump(child.stderr, 'warn');

  child.on('error', (e) => {
    logger.log(scope, 'error', `Proses error: ${e.message}${e.code === 'ENOENT' ? ' (npm/node tidak ditemukan di PATH)' : ''}`);
  });
  child.on('close', (code, signal) => {
    procs.delete(id);
    const ok = entry.stopping || code === 0;
    const label = kind === 'install' ? 'Install' : 'Bot';
    logger.log(scope, ok ? 'info' : 'error', `${label} selesai (kode ${code ?? signal ?? '?'}).`);
    setState(id, { status: entry.stopping || kind === 'install' || code === 0 ? 'stopped' : 'crashed', pid: null, exitCode: code });
    entry.onClose?.();
  });
  return entry;
}

async function install(id, { allowScripts = false } = {}) {
  requireRow(id);
  const folder = dirOf(id);
  if (!readPackage(folder)) throw new HttpError(400, 'package.json tidak ditemukan');
  if (procs.has(id)) throw new HttpError(409, 'Project sedang berjalan atau sedang diproses. Stop dulu.');
  const args = ['install', '--no-audit', '--no-fund'];
  if (!allowScripts) args.push('--ignore-scripts');
  logger.log(`ext:${id}`, 'info', `$ npm ${args.join(' ')}${allowScripts ? '  (install scripts DIIZINKAN)' : ''}`);
  launch(id, { cmd: 'npm', args, kind: 'install' });
}

async function start(id, { ack = false } = {}) {
  const row = requireRow(id);
  if (procs.has(id)) throw new HttpError(409, 'Project sudah berjalan atau sedang diproses.');
  if (!row.acknowledged) {
    if (!ack) throw new HttpError(400, 'Anda harus menyetujui peringatan risiko sebelum menjalankan kode upload.');
    db.run('UPDATE external_bots SET acknowledged = 1 WHERE id = ?', id);
  }
  const folder = dirOf(id);
  const pkg = readPackage(folder);
  const sc = startCommand(folder, pkg);
  if (!sc) throw new HttpError(400, 'Tidak ada script "start" atau file utama yang bisa dijalankan.');
  if (Object.keys(pkg?.dependencies || {}).length && !fs.existsSync(path.join(folder, 'node_modules'))) {
    throw new HttpError(400, 'Dependency belum terpasang. Klik "Install Dependencies" dulu.');
  }
  logger.log(`ext:${id}`, 'info', `$ ${sc.label}`);
  launch(id, { cmd: sc.cmd, args: sc.args, kind: 'run', env: { NODE_ENV: 'production', ...parseJson(row.env, {}) } });
}

function killTree(child, signal) {
  try {
    if (isWin) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, signal);
  } catch {
    try { child.kill(signal); } catch { /* sudah mati */ }
  }
}

async function stop(id) {
  const p = procs.get(id);
  if (!p) return;
  p.stopping = true;
  logger.log(`ext:${id}`, 'info', 'Menghentikan proses...');
  await new Promise((resolve) => {
    const timer = setTimeout(() => { killTree(p.child, 'SIGKILL'); setTimeout(resolve, 500); }, 5000);
    p.onClose = () => { clearTimeout(timer); resolve(); };
    killTree(p.child, 'SIGTERM');
  });
}

async function restart(id) {
  await stop(id);
  await start(id, { ack: true });
}

async function remove(id) {
  requireRow(id);
  await stop(id);
  fs.rmSync(dirOf(id), { recursive: true, force: true });
  db.run('DELETE FROM external_bots WHERE id = ?', id);
  db.run("DELETE FROM logs WHERE scope = ?", `ext:${id}`);
  states.delete(id);
}

const runningCount = () => [...procs.values()].filter((p) => p.kind === 'run').length;
async function shutdown() {
  await Promise.all([...procs.keys()].map((id) => stop(id).catch(() => {})));
}

module.exports = { list, detail, createFromZip, setEnv, install, start, stop, restart, remove, runningCount, shutdown };
