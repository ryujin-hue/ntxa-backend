const fs = require('fs');
const router = require('express').Router();
const stickers = require('../services/stickers');
const logger = require('../utils/logger');
const { HttpError, wrap } = require('../utils/errors');
const v = require('../utils/validate');
const { stickerMedia } = require('../middleware/upload');
const manager = require('../bot-manager');

/** Senarai stiker yang telah dijana. */
router.get('/', wrap(async (req, res) => {
  const botId = req.query.botId ? Number(req.query.botId) : null;
  res.json(stickers.list(botId));
}));

/** Muat turun fail stiker (WebP). */
router.get('/:id/file', wrap(async (req, res) => {
  const row = stickers.get(v.id(req.params.id));
  if (!row) throw new HttpError(404, 'Stiker tidak dijumpai');
  const file = stickers.filePathOf(row.id, 'audio');
  const target = file || stickers.filePathOf(row.id);
  if (!target || !fs.existsSync(target)) throw new HttpError(404, 'Fail stiker tidak dijumpai');
  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Content-Disposition', 'inline; filename="stiker.webp"');
  fs.createReadStream(target).pipe(res);
}));

/** Muat turun fail stiker ber-audio (MP4) untuk stiker sound. */
router.get('/:id/audio', wrap(async (req, res) => {
  const row = stickers.get(v.id(req.params.id));
  if (!row) throw new HttpError(404, 'Stiker tidak dijumpai');
  const file = stickers.filePathOf(row.id, 'audio');
  if (!file || !fs.existsSync(file)) throw new HttpError(404, 'Fail audio tidak dijumpai');
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Content-Disposition', 'inline; filename="stiker.mp4"');
  fs.createReadStream(file).pipe(res);
}));

/**
 * Hantar stiker yang telah dijana ke chat WhatsApp melalui bot yang dipilih.
 * Imej dihantar sebagai sticker native; output sound dihantar sebagai video MP4 ber-audio.
 */
router.post('/:id/send', wrap(async (req, res) => {
  const row = stickers.get(v.id(req.params.id));
  if (!row) throw new HttpError(404, 'Stiker tidak dijumpai');

  const botId = v.int(req.body.botId, { field: 'botId', min: 1, max: 10000000 });
  const destination = v.text(req.body.destination, { field: 'Nombor WhatsApp atau JID', required: true, max: 120 }).trim();
  const jid = destination.includes('@')
    ? destination
    : (destination.replace(/[^0-9]/g, '') + '@s.whatsapp.net');

  if (!/^\\d{5,20}@s\\.whatsapp\\.net$/.test(jid) && !/^\\d{5,30}-\\d+@g\\.us$/.test(jid)) {
    throw new HttpError(400, 'Masukkan nombor WhatsApp dengan kod negara atau JID grup yang sah.');
  }
  if (!manager.connected(botId)) throw new HttpError(409, 'Bot yang dipilih belum bersambung ke WhatsApp.');

  if (row.kind === 'sound') {
    const video = stickers.filePathOf(row.id, 'audio');
    if (!video || !fs.existsSync(video)) throw new HttpError(404, 'Fail video/audio stiker tidak dijumpai.');
    await manager.send(botId, jid, { video: { url: video }, mimetype: 'video/mp4', caption: row.packName || 'NTXA Sound Sticker' });
    return res.json({ ok: true, delivery: 'video', destination: jid, botId });
  }

  const file = stickers.filePathOf(row.id);
  if (!file || !fs.existsSync(file)) throw new HttpError(404, 'Fail stiker tidak dijumpai.');
  await manager.send(botId, jid, { sticker: { url: file } });
  res.json({ ok: true, delivery: 'sticker', destination: jid, botId });
}));

/**
 * Jana stiker baharu.
 * sound: media (mp4/gif/webp) + audio (mp3/ogg/wav) -> WebP animasi + MP4 ber-audio
 * image: media (png/jpeg/webp/gif) -> WebP statik
 */
router.post('/', stickerMedia, wrap(async (req, res) => {
  const files = req.files || {};
  const media = files.media && files.media[0];
  const audio = files.audio && files.audio[0];

  try {
    if (!media) throw new HttpError(400, 'Pilih fail media terlebih dahulu.');

    const kind = v.oneOf(req.body.kind || (audio ? 'sound' : 'image'), ['sound', 'image'], 'Jenis stiker');
    if (kind === 'sound' && !audio) throw new HttpError(400, 'Stiker audio memerlukan trek audio.');

    const botId = req.body.botId ? Number(req.body.botId) : null;
    if (botId !== null && !Number.isInteger(botId)) throw new HttpError(400, 'botId tidak valid');

    if (!stickers.ffmpegAvailable()) {
      throw new HttpError(503, 'FFmpeg tidak tersedia pada pelayan. Pasang FFmpeg untuk menjana stiker.');
    }

    let result;
    try {
      if (kind === 'sound') {
        result = await stickers.fromSound(media.path, {
          audio: audio.path,
          botId,
          packName: v.text(req.body.packName, { field: 'Pack Name', max: 60 }),
          author: v.text(req.body.author, { field: 'Author', max: 60 }),
        });
      } else {
        result = await stickers.fromImage(media.path, {
          botId,
          packName: v.text(req.body.packName, { field: 'Pack Name', max: 60 }),
          author: v.text(req.body.author, { field: 'Author', max: 60 }),
          cropMode: v.oneOf(req.body.cropMode || 'crop', stickers.CROP_MODES, 'Mod potong'),
          quality: v.int(req.body.quality || 80, { field: 'Kualiti', min: 30, max: 100 }),
          removeBg: v.bool(req.body.removeBg),
        });
      }
    } catch (err) {
      logger.log('system', 'error', 'Gagal menjana stiker: ' + err.message);
      throw new HttpError(500, err.message);
    }

    const size = fs.statSync(result.out).size;
    if (size > stickers.MAX_BYTES) {
      for (const output of [result.out, result.audio]) {
        if (output) fs.rm(output, { force: true }, () => {});
      }
      throw new HttpError(413, 'Stiker melebihi had 1.0 MB. Kualiti atau animasi perlu dikecilkan.');
    }

    const saved = stickers.save(result.meta, botId, result.out, size, result.audio || '');
    logger.log('system', 'success', 'Stiker ' + kind + ' dijana: ' + stickers.formatBytes(size));
    res.status(201).json(saved);
  } finally {
    // Always remove uploaded temporary files, including validation and FFmpeg errors.
    for (const uploaded of Object.values(files).flat()) {
      if (uploaded && uploaded.path) fs.rm(uploaded.path, { force: true }, () => {});
    }
  }
}));

module.exports = router;
