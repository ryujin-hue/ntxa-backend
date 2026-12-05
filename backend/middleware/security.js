/**
 * Pembatasan akses API.
 *
 * Mod asal hanya menerima loopback (127.0.0.1) dengan Origin === Host.
 * Itu selamat untuk penggunaan lokal, TETAPI Ia menolak dashboard NTXA
 * yang dihoskan di Cloudflare Pages (ntxa.pages.dev) melalui tunnel
 * Cloudflare (contoh: *.trycloudflare.com) kerana:
 *   1. Host tunnel bukan localhost/127.0.0.1
 *   2. Origin Pages (https://ntxa.pages.dev) !== Host tunnel
 *
 * Fix: senarai origin yang dibenarkan dikonfigurasikan melalui environment
 * variable NTXA_ALLOWED_ORIGINS (nilai dipisah koma). Bila kosong, behaved
 * seperti asal (loopback sahaja).
 */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/**
 * Origin yang dibenarkan. Nilai khas '*' membenarkan mana-mana origin
 * (hanya untuk tunnel sementara / development).
 */
function allowedOrigins() {
  const raw = String(process.env.NTXA_ALLOWED_ORIGINS || '').trim();
  if (!raw) return [];
  return raw.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
}

function hostName(hostHeader) {
  return String(hostHeader || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
}

function originAllowed(origin) {
  const list = allowedOrigins();
  if (!list.length) return false;
  if (list.includes('*')) return true;
  const clean = String(origin || '').trim().replace(/\/+$/, '');
  return list.includes(clean);
}

/**
 * Adakah permintaan ini dibenarkan?
 * - Loopback + Origin sepadan Host  -> sentiasa ya (perilaku asal)
 * - Origin dalam senarai dibenarkan  -> ya (dashboard Cloudflare Pages)
 */
function isAllowed(req) {
  const origin = req.headers.origin;

  // Origin yang dinyatakan secara eksplisit dalam senarai dibenarkan: sah
  // walaupun sambungan datang daripada loopback (dashboard Pages ->
  // tunnel -> pelayan lokal, di mana Origin !== Host).
  if (origin && originAllowed(origin)) return true;

  // Hos tmpatan tanpa Origin (curl / health check): sah seperti asal.
  if (!origin && LOOPBACK.has(req.socket.remoteAddress) && LOCAL_HOSTS.has(hostName(req.headers.host))) {
    return true;
  }

  // Hos tmpatan dengan Origin sepadan Host: sah seperti asal.
  if (origin && LOOPBACK.has(req.socket.remoteAddress) && LOCAL_HOSTS.has(hostName(req.headers.host))) {
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  return false;
}

function localOnly(req, res, next) {
  if (isAllowed(req)) return next();
  res.status(403).json({ error: 'Akses ditolak. origins yang dibenarkan: ' + (allowedOrigins().join(', ') || 'hanya localhost') });
}

/** Header CORS untuk origin yang dibenarkan. */
function corsHeaders(req, res, next) {
  const origin = req.headers.origin;
  const list = allowedOrigins();
  if (origin && list.length) {
    const clean = String(origin).replace(/\/+$/, '');
    if (list.includes('*') || list.includes(clean)) {
      res.setHeader('Access-Control-Allow-Origin', list.includes('*') ? '*' : clean);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      res.setHeader('Access-Control-Max-Age', '86400');
    }
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'none'",
  );
  next();
}

module.exports = { localOnly, securityHeaders, isAllowed, corsHeaders, allowedOrigins };
