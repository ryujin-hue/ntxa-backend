const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const db = require('../database/db');
const paths = require('../utils/paths');
const { safeExtract } = require('../utils/zip');
const { HttpError } = require('../utils/errors');
const pkg = require('../../package.json');

const SQLITE_HEADER = 'SQLite format 3\0';

// Backup = snapshot database (VACUUM INTO) + semua folder session WhatsApp.
function createBackup() {
  const tmp = path.join(paths.storage, `.backup-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const zip = new AdmZip();
    zip.addLocalFile(tmp, '', 'ntxa.db');
    if (fs.existsSync(paths.sessions)) zip.addLocalFolder(paths.sessions, 'sessions');
    zip.addFile('backup-info.json', Buffer.from(JSON.stringify({ app: 'NTXA', version: pkg.version, createdAt: new Date().toISOString() }, null, 2)));
    return zip.toBuffer();
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Restore tidak menimpa data yang sedang dipakai; file disiapkan lalu diterapkan saat server start ulang.
function stageRestore(zipFile) {
  fs.rmSync(paths.pending, { recursive: true, force: true });
  try {
    safeExtract(zipFile, paths.pending, { filter: (n) => n === 'ntxa.db' || n.startsWith('sessions/') });
    const dbFile = path.join(paths.pending, 'ntxa.db');
    if (!fs.existsSync(dbFile)) throw new HttpError(400, 'File backup tidak valid: ntxa.db tidak ditemukan.');
    const fd = fs.openSync(dbFile, 'r');
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (buf.toString('latin1') !== SQLITE_HEADER) throw new HttpError(400, 'File backup tidak valid: database rusak.');
  } catch (e) {
    fs.rmSync(paths.pending, { recursive: true, force: true });
    throw e;
  }
}

// Dipanggil di awal server.js, SEBELUM database dibuka.
function applyPendingRestore() {
  const dbFile = path.join(paths.pending, 'ntxa.db');
  if (!fs.existsSync(dbFile)) return false;
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(paths.dbFile + suffix, { force: true });
  fs.renameSync(dbFile, paths.dbFile);
  fs.rmSync(paths.sessions, { recursive: true, force: true });
  const pendingSessions = path.join(paths.pending, 'sessions');
  if (fs.existsSync(pendingSessions)) fs.renameSync(pendingSessions, paths.sessions);
  else fs.mkdirSync(paths.sessions, { recursive: true });
  fs.rmSync(paths.pending, { recursive: true, force: true });
  console.log('[NTXA] Restore backup diterapkan.');
  return true;
}

module.exports = { createBackup, stageRestore, applyPendingRestore };
