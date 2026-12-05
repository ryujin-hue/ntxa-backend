// Proses anak: memuat handler.js milik satu bot lalu memanggilnya untuk setiap pesan.
// Dijalankan oleh custom.js dengan environment minimal dan (jika didukung Node) permission model.
const file = process.argv[2];
let handler = null;

function normalize(out) {
  if (out == null || out === false) return [];
  if (typeof out === 'string') return out.trim() ? [out] : [];
  if (Array.isArray(out)) return out.flatMap(normalize);
  if (typeof out === 'object') {
    if (typeof out.text === 'string') return normalize(out.text);
    if (Array.isArray(out.replies)) return normalize(out.replies);
  }
  return [];
}

try {
  const mod = require(file);
  handler = typeof mod === 'function' ? mod : (typeof mod?.default === 'function' ? mod.default : mod?.handler);
  if (typeof handler !== 'function') throw new Error('handler.js harus mengisi module.exports dengan sebuah fungsi.');
  process.send({ type: 'ready' });
} catch (e) {
  const msg = String((e && e.stack) || e).split('\n').slice(0, 4).join('\n');
  process.send({ type: 'load-error', error: msg }, () => process.exit(1));
}

process.on('message', async (m) => {
  if (!m || m.type !== 'msg' || !handler) return;
  try {
    const out = await handler(m.msg, m.bot);
    process.send({ type: 'result', id: m.id, out: normalize(out) });
  } catch (e) {
    process.send({ type: 'result', id: m.id, error: String((e && e.message) || e) });
  }
});
process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', (e && e.message) || e));
