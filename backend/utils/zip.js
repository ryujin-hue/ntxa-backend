const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { HttpError } = require('./errors');

const DEFAULT_LIMITS = {
  maxEntries: 20000,
  maxEntryBytes: 50 * 1024 * 1024,
  maxTotalBytes: 500 * 1024 * 1024,
};

const SKIP = /(^|\/)(node_modules|\.git|__MACOSX)(\/|$)/;

function hasZipMagic(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Ekstraksi ZIP yang aman:
 * - tolak path absolut / ".." / drive letter (zip-slip)
 * - lewati symlink, node_modules, .git
 * - batasi jumlah entry & ukuran (zip bomb), cek ukuran asli saat ditulis
 * - file ditulis tanpa izin eksekusi
 */
function safeExtract(zipFile, destDir, { filter, ...custom } = {}) {
  const limits = { ...DEFAULT_LIMITS, ...custom };
  if (!hasZipMagic(zipFile)) throw new HttpError(400, 'File bukan ZIP yang valid.');

  let zip;
  try {
    zip = new AdmZip(zipFile);
  } catch {
    throw new HttpError(400, 'ZIP rusak atau tidak bisa dibaca.');
  }
  const entries = zip.getEntries();
  if (entries.length > limits.maxEntries) throw new HttpError(400, `ZIP berisi terlalu banyak file (maks ${limits.maxEntries}).`);

  const base = path.resolve(destDir);
  fs.mkdirSync(base, { recursive: true });
  let total = 0;
  let written = 0;

  for (const e of entries) {
    const name = e.entryName.replace(/\\/g, '/');
    if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..') || name.includes('\0')) {
      throw new HttpError(400, `ZIP ditolak: berisi path berbahaya (${name.slice(0, 80)}).`);
    }
    if (SKIP.test(name)) continue;
    if (filter && !filter(name)) continue;
    const mode = (e.attr >>> 16) & 0o170000;
    if (mode === 0o120000) continue; // symlink

    const target = path.resolve(base, name);
    if (target !== base && !target.startsWith(base + path.sep)) {
      throw new HttpError(400, 'ZIP ditolak: path keluar dari folder tujuan.');
    }
    if (e.isDirectory) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    if (e.header.size > limits.maxEntryBytes) throw new HttpError(400, `File "${path.basename(name)}" terlalu besar di dalam ZIP.`);
    const data = e.getData();
    total += data.length;
    if (total > limits.maxTotalBytes) throw new HttpError(400, 'Isi ZIP terlalu besar setelah diekstrak.');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { mode: 0o644 });
    written++;
  }
  return { files: written, bytes: total };
}

module.exports = { safeExtract, hasZipMagic };
