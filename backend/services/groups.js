/**
 * Kumpulan WhatsApp + tetapan per-grup.
 * Daftar kumpulan diambil daripada event Baileys (groups.update / group-participants.update)
 * dan disimpan di SQLite supaya dashboard bolehCTYPE senarai serta menyimpan suis.
 */
const db = require('../database/db');
const logger = require('../utils/logger');

const present = (g) => ({
  id: g.jid,
  name: g.name,
  members: g.participants,
  botId: g.bot_id,
  antiLink: !!g.anti_link,
  welcome: !!g.welcome,
  sticker: !!g.sticker,
  blocklist: !!g.blocklist,
  lastActivity: g.last_activity,
  createdAt: g.created_at,
});

const list = (botId) => {
  const rows = botId
    ? db.all('SELECT * FROM groups WHERE bot_id = ? ORDER BY name COLLATE NOCASE', botId)
    : db.all('SELECT * FROM groups ORDER BY name COLLATE NOCASE');
  return rows.map(present);
};

const find = (jid) => {
  const g = db.get('SELECT * FROM groups WHERE jid = ?', jid);
  return g ? present(g) : null;
};

/**
 * Simpan / kemas kini metadata kumpulan. Dipanggil apabila Baileys melaporkan
 * perubahan kumpulan supaya senarai di dashboard sentiasa terkini.
 */
function upsertMeta(botId, jid, meta = {}) {
  if (!jid || !jid.endsWith('@g.us')) return null;
  const existing = db.get('SELECT * FROM groups WHERE jid = ?', jid);
  const name = meta.name || meta.subject || (existing && existing.name) || jid.split('@')[0];
  const participants = Number(meta.participants || meta.participantCount || (existing && existing.participants) || 0);
  if (existing) {
    db.run(
      `UPDATE groups SET bot_id = ?, name = ?, participants = ?, last_activity = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE jid = ?`,
      botId, name, participants, jid,
    );
  } else {
    db.run(
      `INSERT INTO groups(jid, bot_id, name, participants) VALUES(?,?,?,?)
       ON CONFLICT(jid) DO UPDATE SET bot_id = excluded.bot_id, name = excluded.name,
         participants = excluded.participants, last_activity = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
      jid, botId, name, participants,
    );
    logger.log(`bot:${botId}`, 'info', `Kumpulan "${name}" dikesan (${participants} anggota).`);
  }
  return find(jid);
}

const TOGGLES = {
  antiLink: 'anti_link',
  welcome: 'welcome',
  sticker: 'sticker',
  blocklist: 'blocklist',
};

function update(jid, patch = {}) {
  const existing = db.get('SELECT * FROM groups WHERE jid = ?', jid);
  if (!existing) return null;
  const next = { ...existing };
  for (const [key, column] of Object.entries(TOGGLES)) {
    if (patch[key] !== undefined) next[column] = patch[key] ? 1 : 0;
  }
  db.run(
    `UPDATE groups SET anti_link = ?, welcome = ?, sticker = ?, blocklist = ? WHERE jid = ?`,
    next.anti_link, next.welcome, next.sticker, next.blocklist, jid,
  );
  return find(jid);
}

const remove = (jid) => {
  db.run('DELETE FROM groups WHERE jid = ?', jid);
  return { ok: true };
};

module.exports = { list, find, upsertMeta, update, remove, present };
