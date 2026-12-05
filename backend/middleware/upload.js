const fs = require('fs');
const multer = require('multer');
const paths = require('../utils/paths');

fs.mkdirSync(paths.uploadsTmp, { recursive: true });

const zipOnly = (req, file, cb) => {
  if (!/\.zip$/i.test(file.originalname || '')) return cb(new Error('Hanya file .zip yang diterima.'));
  cb(null, true);
};

const mediaOnly = (req, file, cb) => {
  const ok = /^(image|video|audio)\//.test(file.mimetype || '');
  if (!ok) return cb(new Error('Hanya fail media (imej, video, audio) yang diterima.'));
  cb(null, true);
};

// Muat naik stiker: satu fail media + satu trek audio pilihan.
const stickerMedia = multer({
  dest: paths.uploadsTmp,
  limits: { fileSize: 32 * 1024 * 1024, files: 2, fields: 12 },
  fileFilter: mediaOnly,
}).fields([{ name: 'media', maxCount: 1 }, { name: 'audio', maxCount: 1 }]);

const make = (maxMb) => multer({ dest: paths.uploadsTmp, limits: { fileSize: maxMb * 1024 * 1024, files: 1, fields: 10 }, fileFilter: zipOnly }).single('file');

module.exports = { projectZip: make(100), backupZip: make(300), stickerMedia };
