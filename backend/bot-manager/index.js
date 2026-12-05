const db = require('../database/db');
const realtime = require('../utils/realtime');
const logger = require('../utils/logger');
const { BotInstance } = require('../whatsapp/session');
const { HttpError } = require('../utils/errors');
const custom = require('../whatsapp/custom');

const instances = new Map();

function instance(id) {
  let i = instances.get(id);
  if (!i) {
    i = new BotInstance(id, { onState: (botId, snap) => realtime.emit('bot:state', { id: botId, ...snap }) });
    instances.set(id, i);
  }
  return i;
}

function requireBot(id) {
  const b = db.get('SELECT * FROM bots WHERE id = ?', id);
  if (!b) throw new HttpError(404, 'Bot tidak ditemukan');
  return b;
}

const state = (id) => instance(id).snapshot();

async function start(id) {
  requireBot(id);
  db.run("UPDATE bots SET desired_state = 'running' WHERE id = ?", id);
  await instance(id).start();
}
async function stop(id) {
  requireBot(id);
  db.run("UPDATE bots SET desired_state = 'stopped' WHERE id = ?", id);
  await instance(id).stop();
}
async function restart(id) {
  requireBot(id);
  db.run("UPDATE bots SET desired_state = 'running' WHERE id = ?", id);
  const i = instance(id);
  await i.stop();
  await i.start();
}
async function reconnect(id) {
  requireBot(id);
  db.run("UPDATE bots SET desired_state = 'running' WHERE id = ?", id);
  await instance(id).reconnect();
}
async function remove(id) {
  requireBot(id);
  await instance(id).destroy();
  instances.delete(id);
  custom.remove(id);
  db.run('DELETE FROM bots WHERE id = ?', id);
  logger.log('system', 'info', `Bot #${id} dihapus beserta session dan aturannya.`);
}

// Dipanggil saat server nyala: lanjutkan bot yang terakhir berstatus "running".
async function autoStart() {
  const rows = db.all("SELECT id FROM bots WHERE desired_state = 'running' ORDER BY id");
  for (const r of rows) {
    await instance(r.id).start();
    await new Promise((res) => setTimeout(res, 1500));
  }
  if (rows.length) logger.log('system', 'info', `${rows.length} bot dilanjutkan otomatis.`);
}

async function shutdown() {
  custom.shutdown();
  await Promise.all([...instances.values()].map((i) => i.stop().catch(() => {})));
}

/**
 * Hantar mesej melalui socket WhatsApp bot tertentu.
 * Digunakan oleh broadcast / tag-all.
 */
async function send(botId, jid, content) {
  const b = requireBot(botId);
  const i = instance(b.id);
  if (!i.sock) throw new HttpError(409, 'Bot belum disambung ke WhatsApp.');
  await i.sock.sendMessage(jid, content);
  db.run('UPDATE bots SET msg_out = msg_out + 1 WHERE id = ?', b.id);
  return { ok: true };
}

/** Adakah bot disambung dan sedia menerima mesej? */
const connected = (botId) => {
  try {
    return state(botId).status === 'connected' && !!instance(botId).sock;
  } catch {
    return false;
  }
};

module.exports = { state, start, stop, restart, reconnect, remove, autoStart, shutdown, requireBot, send, connected };
