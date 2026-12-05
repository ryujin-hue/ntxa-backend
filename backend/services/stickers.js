/**
 * Studio stiker: menukar fail media kepada WebP 512x512 (WhatsApp native)
 * menggunakan FFmpeg. Mendukung dua jenis:
 *  - sound : animasi (mp4/gif/webp) + trek audio -> WebP animasi ber-audio
 *  - image : gambar/gif -> WebP statik dengan mod potong Full/Crop/Circle
 *
 * Had saiz output WhatsApp: 1.0 MB.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const db = require('../database/db');
const paths = require('../utils/paths');
const logger = require('../utils/logger');

const MAX_BYTES = 1024 * 1024; // 1.0 MB
const SIZE = 512;

const CROP_MODES = ['full', 'crop', 'circle'];

function ffmpegAvailable() {
  return fs.existsSync('/usr/bin/ffmpeg') || fs.existsSync('/usr/local/bin/ffmpeg');
}

function runFfmpeg(args, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('FFmpeg melebihi masa had.'));
    }, timeoutMs);
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error('FFmpeg tidak tersedia: ' + e.message)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('FFmpeg gagal (' + code + '): ' + err.slice(-400)));
    });
  });
}

  /** Kembalikan rekod stiker dalam format yang digunakan dashboard. */
function present(row) {
  return {
    id: row.id,
    botId: row.bot_id,
    kind: row.kind,
    packName: row.pack_name,
    author: row.author,
    cropMode: row.crop_mode,
    quality: row.quality,
    removeBg: !!row.remove_bg,
    sizeBytes: row.size_bytes,
    sizeLabel: formatBytes(row.size_bytes),
    file: row.file ? '/api/stickers/' + row.id + '/file' : '',
    audioFile: row.audio_file ? '/api/stickers/' + row.id + '/audio' : '',
    created_at: row.created_at,
  };
}

function formatBytes(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return '0 B';
  const units = ['B', 'KB', 'MB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), units.length - 1);
  const val = b / 1024 ** i;
  return (val >= 100 || i === 0 ? Math.round(val) : val.toFixed(1)) + ' ' + units[i];
}

const list = (botId) => {
  const rows = botId
    ? db.all('SELECT * FROM stickers WHERE bot_id = ? ORDER BY id DESC', botId)
    : db.all('SELECT * FROM stickers ORDER BY id DESC');
  return rows.map(present);
};

const get = (id) => {
  const row = db.get('SELECT * FROM stickers WHERE id = ?', id);
  return row ? present(row) : null;
};

function outDir() {
  const dir = path.join(paths.storage, 'stickers');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Menukar gambar statik kepada WebP 512x512.
 * cropMode: full (contain), crop (cover), circle (mask bulatan)
 */
async function fromImage(src, options = {}) {
  const { botId, packName = '', author = '', cropMode = 'crop', quality = 80, removeBg = false } = options;
  const mode = CROP_MODES.includes(cropMode) ? cropMode : 'crop';
  const q = Math.min(Math.max(Number(quality) || 80, 30), 100);
  const out = path.join(outDir(), `sticker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`);

  // filter_complex: scale + crop + (optional) alpha mask bulatan
  const scale = mode === 'full'
    ? `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease,pad=${SIZE}:${SIZE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
    : `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=increase,crop=${SIZE}:${SIZE}`;

  const filters = [];
  if (removeBg) filters.push(`colorkey=0x00FF00:0.30:0.10`);
  if (mode === 'circle') {
    filters.push(
      `format=rgba`,
      `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte((X-256)^2+(Y-256)^2,256*256),255,0)'`,
    );
  }
  const chain = [scale, ...filters].join(',');

  await runFfmpeg([
    '-y', '-i', src,
    '-vf', chain,
    '-frames:v', '1',
    '-c:v', 'libwebp',
    '-quality', String(q),
    '-compression_level', '6',
    out,
  ]);

  return { out, meta: { kind: 'image', packName, author, cropMode: mode, quality: q, removeBg: !!removeBg } };
}

/**
 * Menukar animasi + audio kepada WebP animasi 512x512.
 */
async function fromSound(src, options = {}) {
  const { audio, botId, packName = '', author = '' } = options;
  const stamp = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const webp = path.join(outDir(), `sticker-${stamp}.webp`);
  const mp4 = path.join(outDir(), `sticker-${stamp}.mp4`);

  const vf = `scale=${SIZE}:${SIZE}:force_original_aspect_ratio=decrease,pad=${SIZE}:${SIZE}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`;

  // 1) WebP animasi 512x512 (imej stiker, had 1.0 MB).
  const webpArgs = ['-y', '-i', src, '-vf', vf, '-an', '-c:v', 'libwebp', '-quality', '80', '-compression_level', '6', '-loop', '0', '-t', '10', webp];
  await runFfmpeg(webpArgs);

  // 2) MP4 512x512 + audio. Encoder libwebp tidak boleh membawa audio,
  //    jadi stiker audio dihantar ke WhatsApp sebagai mesej video ber-audio.
  const mp4Args = ['-y', '-i', src];
  if (audio) mp4Args.push('-i', audio);
  mp4Args.push('-vf', vf, '-map', '0:v');
  if (audio) mp4Args.push('-map', '1:a');
  mp4Args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p');
  if (audio) mp4Args.push('-c:a', 'aac', '-b:a', '96k', '-shortest');
  else mp4Args.push('-an');
  mp4Args.push('-movflags', '+faststart', '-t', '10', mp4);
  await runFfmpeg(mp4Args);

  return {
    out: webp,
    audio: mp4,
    meta: { kind: 'sound', packName, author, cropMode: 'sound', quality: 80, removeBg: false },
  };
}

function save(meta, botId, filePath, sizeBytes, audioPath) {
  const { id } = db.run(
    `INSERT INTO stickers(bot_id, kind, pack_name, author, crop_mode, quality, remove_bg, size_bytes, file, audio_file)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
    botId || null,
    meta.kind,
    meta.packName || '',
    meta.author || '',
    meta.cropMode,
    meta.quality,
    meta.removeBg ? 1 : 0,
    sizeBytes,
    filePath,
    audioPath || '',
  );
  return get(id);
}

function filePathOf(id, kind) {
  const row = db.get('SELECT * FROM stickers WHERE id = ?', id);
  if (!row) return null;
  if (kind === 'audio') return row.audio_file || null;
  return row.file || null;
}

module.exports = {
  MAX_BYTES, SIZE, CROP_MODES,
  list, get, save, filePathOf, present, formatBytes,
  fromImage, fromSound, ffmpegAvailable, outDir,
};
