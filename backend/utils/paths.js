const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const storageDir = process.env.NTXA_STORAGE;
const storage = storageDir ? path.resolve(storageDir) : path.join(root, 'storage');

module.exports = {
  root,
  storage,
  sessions: path.join(storage, 'sessions'),
  stickers: path.join(storage, 'stickers'),
  uploads: path.join(storage, 'uploads'),
  uploadsTmp: path.join(storage, 'uploads', '.tmp'),
  logs: path.join(storage, 'logs'),
  pending: path.join(storage, 'restore-pending'),
  dbFile: path.join(storage, 'ntxa.db'),
  dist: path.join(root, 'dist'),
};
