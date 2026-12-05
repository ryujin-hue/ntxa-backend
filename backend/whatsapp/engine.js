/**
 * Mesin aturan no-code. Murni fungsi (tanpa I/O) supaya mudah dites.
 * Urutan keputusan:
 * blocklist → mode grup → jam operasional → pilihan menu → welcome → command → menu → keyword → auto reply
 */
const MENU_TTL_MS = 5 * 60 * 1000;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const normalize = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

function matchKeyword(rule, text) {
  const t = normalize(text);
  const k = normalize(rule.keyword);
  if (!k) return false;
  if (rule.match_type === 'exact') return t === k;
  if (rule.match_type === 'starts') return t.startsWith(k);
  return t.includes(k);
}

// Ganti {name} {number} {bot} {args}
function fill(template, ctx = {}) {
  return String(template ?? '').replace(/\{(name|number|bot|args)\}/gi, (_, k) => ctx[k.toLowerCase()] ?? '');
}

function menuText(rule, ctx) {
  const head = fill(rule.reply, ctx);
  const lines = rule.items.map((it, i) => `${i + 1}. ${it.label}`).join('\n');
  return [head, lines, '_Balas dengan angka pilihan._'].filter(Boolean).join('\n\n');
}

function zoned(now, timeZone) {
  try {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: timeZone || undefined, hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
    return { day: DAY_NAMES.indexOf(p.weekday), minutes: Number(p.hour) * 60 + Number(p.minute) };
  } catch {
    return { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() };
  }
}

const toMin = (s) => {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + m;
};

function isOpen(hours, now = new Date()) {
  const { day, minutes } = zoned(now, hours.timezone);
  const s = toMin(hours.start);
  const e = toMin(hours.end);
  const days = hours.days || [];
  if (s === e) return days.includes(day); // 24 jam
  if (s < e) return days.includes(day) && minutes >= s && minutes < e;
  // melewati tengah malam (mis. 20:00–04:00)
  return (days.includes(day) && minutes >= s) || (days.includes((day + 6) % 7) && minutes < e);
}

function cooldownOk(state, key, ms, now) {
  const last = state.cooldowns.get(key);
  if (last && now.getTime() - last < ms) return false;
  if (state.cooldowns.size > 5000) state.cooldowns.clear();
  state.cooldowns.set(key, now.getTime());
  return true;
}

// Gerbang awal (blocklist, mode grup, pesan kosong) — dipakai juga sebelum kode kustom dijalankan.
function precheck(input, settings) {
  if (settings.blocklist.includes(input.number)) return 'blocked';
  const text = String(input.text || '').trim();
  const isCmd = !!settings.prefix && text.startsWith(settings.prefix);
  if (input.isGroup) {
    const mode = settings.group.mode;
    if (mode === 'ignore') return 'group-ignored';
    if (mode === 'command_only' && !isCmd) return 'group-command-only';
    if (mode === 'mention' && !isCmd && !input.mentioned) return 'group-no-mention';
  }
  return text ? null : 'no-text';
}

/**
 * @param input {text, jid, isGroup, number, name, mentioned, isNewContact, now?}
 * @param deps  {rules[], settings, botName, state:{menus:Map, cooldowns:Map}}
 * @returns {replies: string[], reason: string|null}
 */
function decide(input, deps) {
  const { rules, settings, botName, state } = deps;
  const now = input.now || new Date();
  const out = { replies: [], reason: null };
  const ctx = { name: input.name || input.number, number: input.number, bot: botName, args: '' };
  const text = String(input.text || '').trim();
  const prefix = settings.prefix;
  const isCmd = !!prefix && text.startsWith(prefix);

  if (settings.blocklist.includes(input.number)) return { ...out, reason: 'blocked' };

  if (input.isGroup) {
    const mode = settings.group.mode;
    if (mode === 'ignore') return { ...out, reason: 'group-ignored' };
    if (mode === 'command_only' && !isCmd) return { ...out, reason: 'group-command-only' };
    if (mode === 'mention' && !isCmd && !input.mentioned) return { ...out, reason: 'group-no-mention' };
  }
  if (!text) return { ...out, reason: 'no-text' };

  if (settings.hours.enabled && !isOpen(settings.hours, now)) {
    if (settings.hours.closedMessage && cooldownOk(state, `closed:${input.jid}`, 60 * 60 * 1000, now)) {
      out.replies.push(fill(settings.hours.closedMessage, ctx));
    }
    return { ...out, reason: 'closed' };
  }

  // balasan angka untuk menu yang baru dikirim
  const pending = state.menus.get(input.jid);
  if (pending) {
    state.menus.delete(input.jid);
    if (pending.exp > now.getTime() && /^\d{1,2}$/.test(text)) {
      const rule = rules.find((r) => r.id === pending.ruleId);
      const item = rule && rule.items[Number(text) - 1];
      if (item) return { replies: [fill(item.reply, ctx)], reason: 'menu-choice' };
    }
  }

  const ofType = (t) => rules.filter((r) => r.type === t);

  if (input.isNewContact && !input.isGroup) {
    const w = ofType('welcome')[0];
    if (w) {
      out.replies.push(fill(w.reply, ctx));
      out.reason = 'welcome';
    }
  }

  if (isCmd) {
    const [first, ...rest] = text.slice(prefix.length).split(/\s+/);
    const cmd = ofType('command').find((r) => normalize(r.keyword) === first.toLowerCase());
    if (cmd) {
      ctx.args = rest.join(' ');
      out.replies.push(fill(cmd.reply, ctx));
      return { ...out, reason: 'command' };
    }
  }

  const menu = ofType('menu').find((r) => matchKeyword(r, text));
  if (menu) {
    out.replies.push(menuText(menu, ctx));
    state.menus.set(input.jid, { ruleId: menu.id, exp: now.getTime() + MENU_TTL_MS });
    return { ...out, reason: 'menu' };
  }

  const kw = ofType('keyword').find((r) => matchKeyword(r, text));
  if (kw) {
    out.replies.push(fill(kw.reply, ctx));
    return { ...out, reason: 'keyword' };
  }

  if (out.replies.length) return out; // hanya welcome

  const auto = ofType('auto_reply')[0];
  if (auto && (!input.isGroup || settings.group.mode === 'all')) {
    const ms = settings.autoReplyCooldownMin * 60 * 1000;
    if (cooldownOk(state, `auto:${input.jid}`, ms, now)) {
      out.replies.push(fill(auto.reply, ctx));
      return { ...out, reason: 'auto' };
    }
    return { ...out, reason: 'auto-cooldown' };
  }
  return { ...out, reason: 'no-match' };
}

module.exports = { decide, precheck, fill, isOpen, matchKeyword, normalize, menuText };
