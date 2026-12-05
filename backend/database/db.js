const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const paths = require('../utils/paths');

let db = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT 'qr',
  settings TEXT NOT NULL DEFAULT '{}',
  desired_state TEXT NOT NULL DEFAULT 'stopped',
  msg_in INTEGER NOT NULL DEFAULT 0,
  msg_out INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  keyword TEXT NOT NULL DEFAULT '',
  match_type TEXT NOT NULL DEFAULT 'contains',
  reply TEXT NOT NULL DEFAULT '',
  items TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_rules_bot ON rules(bot_id);
CREATE TABLE IF NOT EXISTS contacts (
  bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  jid TEXT NOT NULL,
  first_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (bot_id, jid)
);
CREATE TABLE IF NOT EXISTS bot_code (
  bot_id INTEGER PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
  code TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'first',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS external_bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '',
  env TEXT NOT NULL DEFAULT '{}',
  acknowledged INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_scope ON logs(scope, id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groups (
  jid TEXT PRIMARY KEY,
  bot_id INTEGER NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  participants INTEGER NOT NULL DEFAULT 0,
  anti_link INTEGER NOT NULL DEFAULT 0,
  welcome INTEGER NOT NULL DEFAULT 0,
  sticker INTEGER NOT NULL DEFAULT 0,
  blocklist INTEGER NOT NULL DEFAULT 0,
  last_activity TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_groups_bot ON groups(bot_id);
CREATE TABLE IF NOT EXISTS stickers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_id INTEGER REFERENCES bots(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  pack_name TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  crop_mode TEXT NOT NULL DEFAULT 'crop',
  quality INTEGER NOT NULL DEFAULT 80,
  remove_bg INTEGER NOT NULL DEFAULT 0,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  file TEXT NOT NULL DEFAULT '',
  audio_file TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_stickers_bot ON stickers(bot_id);
`;

const clean = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));

function open() {
  if (db) return db;
  fs.mkdirSync(paths.storage, { recursive: true });
  db = new DatabaseSync(paths.dbFile);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

function close() {
  if (db) {
    try { db.close(); } catch { /* sudah tertutup */ }
    db = null;
  }
}

function run(sql, ...params) {
  const r = db.prepare(sql).run(...clean(params));
  return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
}
const get = (sql, ...params) => db.prepare(sql).get(...clean(params)) || null;
const all = (sql, ...params) => db.prepare(sql).all(...clean(params));
const exec = (sql) => db.exec(sql);

function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, String(value));
}

module.exports = { open, close, run, get, all, exec, getSetting, setSetting };
