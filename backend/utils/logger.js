const db = require('../database/db');
const realtime = require('./realtime');

const LEVELS = ['info', 'success', 'warn', 'error', 'in', 'out'];
let counter = 0;

/**
 * Catat log ke database + kirim realtime lewat Socket.IO.
 * scope: 'system' | 'bot:<id>' | 'ext:<id>'
 * level: info | success | warn | error | in (pesan masuk) | out (pesan keluar)
 */
function log(scope, level, message) {
  if (!LEVELS.includes(level)) level = 'info';
  const row = { scope, level, message: String(message).slice(0, 2000), created_at: new Date().toISOString() };
  try {
    row.id = db.run('INSERT INTO logs(scope, level, message, created_at) VALUES(?,?,?,?)', row.scope, row.level, row.message, row.created_at).id;
    if (++counter % 200 === 0) db.run('DELETE FROM logs WHERE id < (SELECT MAX(id) FROM logs) - 5000');
  } catch {
    row.id = Date.now();
  }
  realtime.emit('log', row);
  if (scope === 'system' || level === 'error') console.log(`[${scope}] ${level}: ${row.message}`);
  return row;
}

module.exports = { log, LEVELS };
