const { HttpError } = require('../utils/errors');
const v = require('../utils/validate');

const DEFAULTS = {
  prefix: '!',
  autoReplyCooldownMin: 10,
  hours: {
    enabled: false,
    timezone: '',
    days: [1, 2, 3, 4, 5],
    start: '08:00',
    end: '17:00',
    closedMessage: 'Halo! Saat ini kami di luar jam operasional. Pesan Anda akan dibalas saat jam kerja.',
  },
  blocklist: [],
  group: { mode: 'command_only', welcomeNewMembers: false },
};

const GROUP_MODES = ['ignore', 'command_only', 'mention', 'all'];

function parse(stored) {
  if (typeof stored !== 'string') return stored || {};
  try { return JSON.parse(stored) || {}; } catch { return {}; }
}

// Gabungkan setting tersimpan dengan default (aman untuk data lama/rusak).
function merge(stored) {
  const s = parse(stored);
  return {
    prefix: typeof s.prefix === 'string' && s.prefix ? s.prefix : DEFAULTS.prefix,
    autoReplyCooldownMin: Number.isInteger(s.autoReplyCooldownMin) ? s.autoReplyCooldownMin : DEFAULTS.autoReplyCooldownMin,
    hours: { ...DEFAULTS.hours, ...(s.hours || {}) },
    blocklist: Array.isArray(s.blocklist) ? s.blocklist.map(String) : [],
    group: { ...DEFAULTS.group, ...(s.group || {}) },
  };
}

const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;

// Validasi input dari form pengaturan bot.
function sanitize(input = {}) {
  const prefix = v.text(input.prefix ?? DEFAULTS.prefix, { field: 'Prefix', required: true, max: 3 });
  if (/\s/.test(prefix)) throw new HttpError(400, 'Prefix tidak boleh mengandung spasi');

  const h = input.hours || {};
  const timezone = v.text(h.timezone, { field: 'Zona waktu', max: 60 });
  if (timezone) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }); }
    catch { throw new HttpError(400, 'Zona waktu tidak dikenal. Contoh: Asia/Jakarta'); }
  }
  const days = Array.isArray(h.days) ? [...new Set(h.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
  const start = String(h.start ?? '08:00');
  const end = String(h.end ?? '17:00');
  if (!timeRe.test(start) || !timeRe.test(end)) throw new HttpError(400, 'Format jam harus HH:MM, contoh 08:00');
  const enabled = v.bool(h.enabled);
  if (enabled && days.length === 0) throw new HttpError(400, 'Pilih minimal satu hari operasional');

  const rawBlock = Array.isArray(input.blocklist) ? input.blocklist : [];
  if (rawBlock.length > 1000) throw new HttpError(400, 'Blocklist maksimal 1000 nomor');
  const blocklist = [...new Set(rawBlock.map((n) => String(n).replace(/\D/g, '')).filter((n) => n.length >= 5 && n.length <= 20))];

  const g = input.group || {};
  return {
    prefix,
    autoReplyCooldownMin: v.int(input.autoReplyCooldownMin ?? 10, { field: 'Jeda auto reply', min: 0, max: 1440 }),
    hours: { enabled, timezone, days, start, end, closedMessage: v.text(h.closedMessage, { field: 'Pesan di luar jam operasional', max: 1000 }) },
    blocklist,
    group: { mode: v.oneOf(g.mode ?? 'command_only', GROUP_MODES, 'Mode grup'), welcomeNewMembers: v.bool(g.welcomeNewMembers) },
  };
}

module.exports = { DEFAULTS, merge, sanitize };
