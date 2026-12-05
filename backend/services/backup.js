const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const db = require('../database/db');
const paths = require('../utils/paths');
const { safeExtract } = require('../utils/zip');
const { HttpError } = require('../utils/errors');
const pkg = require('../../package.json');

const SQLITE_HEADER = 'SQLite format 3\\0';
const RESTORE_DIRS = ['sessions', 'stickers'];

// VACUUM INTO produces a consistent SQLite snapshot, including committed WAL data.
function createBackup() {
  const tmp = path.join(paths.storage, `.backup-${Date.now()}.db`);
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const zip = new AdmZip();
    zip.addLocalFile(tmp, '', 'ntxa.db');
    for (const name of RESTORE_DIRS) {
      const dir = paths[name];
      if (dir && fs.existsSync(dir)) zip.addLocalFolder(dir, name);
    }
    zip.addFile('backup-info.json', Buffer.from(JSON.stringify({
      app: 'NTXA',
      version: pkg.version,
      createdAt: new Date().toISOString(),
      includes: ['ntxa.db', ...RESTORE_DIRS],
    }, null, 2)));
    return zip.toBuffer();
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// Extract into a staging directory; active files are only replaced on next startup.
function stageRestore(zipFile) {
  fs.mkdirSync(paths.storage, { recursive: true });
  fs.rmSync(paths.pending, { recursive: true, force: true });
  try {
    safeExtract(zipFile, paths.pending, {
      filter: (n) => n === 'ntxa.db' || RESTORE_DIRS.some((dir) => n.startsWith(dir + '/')),
    });
    const dbFile = path.join(paths.pending, 'ntxa.db');
    if (!fs.existsSync(dbFile)) throw new HttpError(400, 'File backup tidak valid: ntxa.db tidak ditemukan.');
    const fd = fs.openSync(dbFile, 'r');
    try {
      const buf = Buffer.alloc(16);
      fs.readSync(fd, buf, 0, 16, 0);
      if (buf.toString('latin1') !== SQLITE_HEADER) throw new HttpError(400, 'File backup tidak valid: database rusak.');
    } finally {
      fs.closeSync(fd);
    }
  } catch (e) {
    fs.rmSync(paths.pending, { recursive: true, force: true });
    throw e;
  }
}

function applyPendingRestore() {
  const dbFile = path.join(paths.pending, 'ntxa.db');
  if (!fs.existsSync(dbFile)) return false;
  fs.mkdirSync(paths.storage, { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(paths.dbFile + suffix, { force: true });
  fs.renameSync(dbFile, paths.dbFile);
  for (const name of RESTORE_DIRS) {
    const destination = paths[name];
    const staged = path.join(paths.pending, name);
    fs.rmSync(destination, { recursive: true, force: true });
    if (fs.existsSync(staged)) fs.renameSync(staged, destination);
    else fs.mkdirSync(destination, { recursive: true });
  }
  fs.rmSync(paths.pending, { recursive: true, force: true });
  console.log('[NTXA] Restore backup diterapkan.');
  return true;
}

module.exports = { createBackup, stageRestore, applyPendingRestore };
