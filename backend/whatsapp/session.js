/**
 * Satu BotInstance = satu nomor WhatsApp = satu koneksi Baileys = satu folder session.
 * Folder session: storage/sessions/bot-<id>/
 */
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const QRCode = require('qrcode');
const db = require('../database/db');
const paths = require('../utils/paths');
const logger = require('../utils/logger');
const rules = require('../services/rules');
const engine = require('./engine');
const custom = require('./custom');
const groupsService = require('../services/groups');
const { merge } = require('../bot-manager/settings');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jidNumber = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');

// Baileys dimuat dinamis supaya kompatibel dengan versi CommonJS (6.x) maupun ESM (7.x).
let baileysPromise = null;
function loadBaileys() {
  baileysPromise ??= import('@whiskeysockets/baileys').then((m) => {
    const pick = (k) => m[k] ?? m.default?.[k];
    const make = typeof m.default === 'function' ? m.default : (m.default?.default ?? m.makeWASocket);
    if (typeof make !== 'function') throw new Error('Baileys tidak bisa dimuat (makeWASocket tidak ditemukan).');
    return {
      make,
      useMultiFileAuthState: pick('useMultiFileAuthState'),
      fetchLatestBaileysVersion: pick('fetchLatestBaileysVersion'),
      Browsers: pick('Browsers'),
    };
  });
  return baileysPromise;
}

function extractText(msg) {
  const m = msg.ephemeralMessage?.message || msg.viewOnceMessage?.message || msg.documentWithCaptionMessage?.message || msg;
  return (
    m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText || m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText || ''
  );
}

class BotInstance {
  constructor(id, hooks = {}) {
    this.id = id;
    this.hooks = hooks;
    this.sock = null;
    this.timer = null;
    this.starting = false;
    this.manualStop = true;
    this.attempts = 0;
    this.pairingRequested = false;
    this.engineState = { menus: new Map(), cooldowns: new Map() };
    this.state = { status: 'stopped', qr: null, pairingCode: null, connectedAt: null, lastError: null, linkedNumber: null };
  }

  get scope() { return `bot:${this.id}`; }
  get dir() { return path.join(paths.sessions, `bot-${this.id}`); }
  row() { return db.get('SELECT * FROM bots WHERE id = ?', this.id); }
  log(level, msg) { logger.log(this.scope, level, msg); }

  isRegistered() {
    try { return !!JSON.parse(fs.readFileSync(path.join(this.dir, 'creds.json'), 'utf8')).registered; } catch { return false; }
  }

  snapshot() {
    const s = this.state;
    return {
      ...s,
      uptimeSec: s.connectedAt ? Math.floor((Date.now() - s.connectedAt) / 1000) : 0,
      sessionSaved: this.isRegistered(),
    };
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.hooks.onState?.(this.id, this.snapshot());
  }

  async start() {
    if (this.sock || this.starting) return;
    const bot = this.row();
    if (!bot) return;
    this.starting = true;
    this.manualStop = false;
    clearTimeout(this.timer);
    this.pairingRequested = false;
    this.set({ status: 'connecting', qr: null, pairingCode: null, lastError: null });
    this.log('info', `Bot "${bot.name}" starting...`);
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const B = await loadBaileys();
      const { state, saveCreds } = await B.useMultiFileAuthState(this.dir);
      let version;
      try { version = (await B.fetchLatestBaileysVersion()).version; }
      catch { this.log('warn', 'Gagal cek versi WhatsApp terbaru, memakai versi bawaan Baileys.'); }
      if (this.manualStop) return;

      const sock = B.make({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: B.Browsers?.ubuntu?.('Chrome') || ['NTXA', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false,
        generateHighQualityLinkPreview: false,
      });
      this.sock = sock;
      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', (u) => this.onConnection(sock, state, bot, u).catch((e) => this.log('error', e.message)));
      sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const m of messages) this.onMessage(sock, m).catch((e) => this.log('error', `Gagal memproses pesan: ${e.message}`));
      });
      sock.ev.on('group-participants.update', (e) => this.onGroupJoin(sock, e).catch(() => {}));
      // Kumpulan yang Bot laysuki dikesan supaya senarai di dashboard sentiasa terkini.
      sock.ev.on('groups.update', (list) => {
        for (const g of list || []) {
          try {
            groupsService.upsertMeta(this.id, g.id, {
              name: g.subject || g.name,
              participants: g.participants ? g.participants.length : 0,
            });
          } catch { /* abaikan kumpulan malformed */ }
        }
      });
      sock.ev.on('group.join', (g) => {
        try {
          groupsService.upsertMeta(this.id, g.id, {
            name: g.subject || g.name,
            participants: g.participants ? g.participants.length : 0,
          });
        } catch { /* abaikan */ }
      });
    } catch (e) {
      this.sock = null;
      this.set({ status: 'disconnected', lastError: e.message });
      this.log('error', `Gagal memulai bot: ${e.message}`);
    } finally {
      this.starting = false;
    }
  }

  async onConnection(sock, state, bot, u) {
    if (sock !== this.sock) return;
    const { connection, lastDisconnect, qr } = u;

    if (qr) {
      if (bot.method === 'pairing' && !state.creds.registered) {
        if (!this.pairingRequested) {
          this.pairingRequested = true;
          try {
            const code = await sock.requestPairingCode(bot.phone);
            this.set({ pairingCode: String(code).match(/.{1,4}/g).join('-'), qr: null });
            this.log('info', 'Pairing code siap. Buka WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon.');
          } catch (e) {
            this.pairingRequested = false;
            this.log('error', `Gagal membuat pairing code: ${e.message}`);
          }
        }
      } else {
        this.set({ qr: await QRCode.toDataURL(qr, { margin: 1, width: 320 }) });
        this.log('info', 'QR Code siap. Scan lewat WhatsApp > Perangkat tertaut.');
      }
    }

    if (connection === 'open') {
      this.attempts = 0;
      const num = jidNumber(sock.user?.id);
      this.set({ status: 'connected', qr: null, pairingCode: null, connectedAt: Date.now(), lastError: null, linkedNumber: num || null });
      this.log('success', `WhatsApp connected${num ? ` (${num})` : ''}`);
      if (num && bot.phone && num !== bot.phone) {
        this.log('warn', `Nomor yang tertaut (${num}) berbeda dari nomor yang didaftarkan (${bot.phone}).`);
      }
    }

    if (connection === 'close') this.onClose(sock, lastDisconnect);
  }

  onClose(sock, lastDisconnect) {
    try {
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('messages.upsert');
    } catch { /* abaikan */ }
    this.sock = null;
    if (this.manualStop) return;

    const code = lastDisconnect?.error?.output?.statusCode;
    const reason = lastDisconnect?.error?.message || 'tidak diketahui';
    this.set({ status: 'disconnected', qr: null, pairingCode: null, connectedAt: null });
    this.log('warn', `Disconnected (kode ${code ?? '?'}: ${reason})`);

    if (code === 401) {
      this.clearSession();
      const msg = 'Perangkat dikeluarkan dari WhatsApp (logged out). Session dihapus, silakan pairing ulang.';
      this.set({ lastError: msg });
      this.log('error', msg);
      return;
    }
    if (code === 440) {
      const msg = 'Session dipakai di tempat lain (connection replaced). Pastikan nomor ini tidak aktif di instance lain.';
      this.set({ lastError: msg });
      this.log('error', msg);
      return;
    }
    if (code === 515) {
      this.log('info', 'Restart koneksi diperlukan setelah pairing, menyambung ulang...');
      this.set({ status: 'connecting' });
      setTimeout(() => this.start(), 500);
      return;
    }

    const max = this.isRegistered() ? 10 : 3;
    if (++this.attempts > max) {
      let msg = this.isRegistered()
        ? 'Gagal tersambung berulang kali. Klik Reconnect untuk mencoba lagi.'
        : 'Waktu pairing habis. Klik Reconnect untuk membuat QR/kode baru.';
      if (code === 405) msg += ' (Kode 405: versi Baileys kemungkinan sudah usang — jalankan "npm update @whiskeysockets/baileys".)';
      this.set({ lastError: msg });
      this.log('error', msg);
      return;
    }
    const delay = Math.min(30000, 2000 * 2 ** (this.attempts - 1));
    this.set({ status: 'connecting' });
    this.log('warn', `Reconnecting dalam ${Math.round(delay / 1000)} detik (percobaan ${this.attempts}/${max})...`);
    this.timer = setTimeout(() => this.start(), delay);
  }

  async stop() {
    this.manualStop = true;
    clearTimeout(this.timer);
    const s = this.sock;
    this.sock = null;
    if (s) {
      try { s.ev.removeAllListeners('connection.update'); s.ev.removeAllListeners('messages.upsert'); } catch { /* abaikan */ }
      try { s.end(undefined); } catch { /* abaikan */ }
    }
    this.attempts = 0;
    custom.dispose(this.id);
    this.set({ status: 'stopped', qr: null, pairingCode: null, connectedAt: null });
    this.log('info', 'Bot stopped');
  }

  async reconnect() {
    this.log('info', 'Reconnect diminta...');
    await this.stop();
    await this.start();
  }

  clearSession() {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }

  // Dipakai saat bot dihapus: keluarkan perangkat dari WhatsApp (jika tersambung) lalu hapus session.
  async destroy() {
    const s = this.sock;
    if (s && this.state.status === 'connected') {
      try { await Promise.race([s.logout(), sleep(4000)]); } catch { /* abaikan */ }
    }
    await this.stop();
    this.clearSession();
  }

  async send(sock, jid, text, quoted) {
    try {
      await sock.sendPresenceUpdate('composing', jid);
      await sleep(500 + Math.random() * 900);
    } catch { /* abaikan */ }
    await sock.sendMessage(jid, { text }, quoted ? { quoted } : undefined);
    db.run('UPDATE bots SET msg_out = msg_out + 1 WHERE id = ?', this.id);
    this.log('out', `→ ${jidNumber(jid)}: ${text.slice(0, 80)}`);
  }

  async onMessage(sock, m) {
    if (sock !== this.sock || !m.message || m.key.fromMe) return;
    const key = m.key;
    const jid = key.remoteJid;
    if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;

    const isGroup = jid.endsWith('@g.us');
    const senderJid = isGroup
      ? (key.participantAlt || key.participantPn || key.participant)
      : (key.remoteJidAlt || key.senderPn || jid);
    const number = jidNumber(senderJid);
    const text = extractText(m.message);

    db.run('UPDATE bots SET msg_in = msg_in + 1 WHERE id = ?', this.id);
    if (isGroup) {
      // Sentuh kumpulan: kemas kini nama/anggota dan masa aktiviti terakhir.
      try {
        const meta = sock.groupMetadata ? sock.groupMetadata(jid) : null;
        groupsService.upsertMeta(this.id, jid, {
          name: meta && meta.subject,
          participants: meta && meta.participants ? meta.participants.length : 0,
        });
      } catch { /* metadata belum tersedia */ }
    }
    this.log('in', `${isGroup ? '[grup] ' : ''}${number}: ${text ? text.slice(0, 80) : '(media / bukan teks)'}`);
    if (!text) return;

    const bot = this.row();
    if (!bot) return;
    const isNew = !isGroup && db.run('INSERT OR IGNORE INTO contacts(bot_id, jid) VALUES(?, ?)', this.id, jid).changes === 1;
    const mentions = m.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const me = [jidNumber(sock.user?.id), jidNumber(sock.user?.lid)].filter(Boolean);
    const mentioned = mentions.some((j) => me.includes(jidNumber(j)));

    const settings = merge(bot.settings);
    const input = { text, jid, isGroup, number, name: m.pushName, mentioned, isNewContact: isNew };
    if (engine.precheck(input, settings)) return;

    // Kode kustom (opsional): mode first = kode dulu, fallback = aturan dulu, only = hanya kode.
    const cfg = custom.config(this.id);
    const closed = settings.hours.enabled && !engine.isOpen(settings.hours);
    const useCode = !!cfg && !closed;
    const payload = { text, number, name: m.pushName || '', isGroup, mentioned, isNewContact: isNew };
    const info = { id: bot.id, name: bot.name, phone: bot.phone };

    let replies = [];
    if (useCode && cfg.mode === 'first') replies = await custom.runSafe(this.id, payload, info);
    if (!replies.length && !(useCode && cfg.mode === 'only')) {
      replies = engine.decide(input, { rules: rules.loadActive(this.id), settings, botName: bot.name, state: this.engineState }).replies;
      if (!replies.length && useCode && cfg.mode === 'fallback') replies = await custom.runSafe(this.id, payload, info);
    }
    for (const reply of replies) await this.send(sock, jid, reply, isGroup ? m : undefined);
  }

  async onGroupJoin(sock, e) {
    if (sock !== this.sock || e.action !== 'add') return;
    const bot = this.row();
    if (!bot || !merge(bot.settings).group.welcomeNewMembers) return;
    const w = rules.loadActive(this.id).find((r) => r.type === 'welcome');
    if (!w) return;
    for (const p of e.participants || []) {
      const pj = typeof p === 'string' ? p : (p.phoneNumber || p.id);
      const num = jidNumber(pj);
      await sock.sendMessage(e.id, { text: engine.fill(w.reply, { name: `@${num}`, number: num, bot: bot.name }), mentions: [pj] });
      db.run('UPDATE bots SET msg_out = msg_out + 1 WHERE id = ?', this.id);
      this.log('out', `→ sambutan anggota baru grup (${num})`);
    }
  }
}

module.exports = { BotInstance, jidNumber, extractText };
