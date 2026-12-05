const { HttpError } = require('./errors');

function text(v, { field = 'Field', min = 0, max = 500, required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw new HttpError(400, `${field} harus berupa teks`);
  v = v.replace(/\u0000/g, '').trim();
  if (required && !v) throw new HttpError(400, `${field} wajib diisi`);
  if (v && v.length < min) throw new HttpError(400, `${field} minimal ${min} karakter`);
  if (v.length > max) throw new HttpError(400, `${field} maksimal ${max} karakter`);
  return v;
}

function phone(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  if (d.length < 8 || d.length > 15) {
    throw new HttpError(400, 'Nomor WhatsApp tidak valid. Contoh: 6281234567890');
  }
  if (d.startsWith('0')) {
    throw new HttpError(400, 'Gunakan kode negara tanpa 0 di depan. Contoh: 6281234567890 (bukan 081234567890)');
  }
  return d;
}

function id(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'ID tidak valid');
  return n;
}

function int(v, { field = 'Nilai', min = 0, max = 1e9 } = {}) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} harus angka ${min}–${max}`);
  return n;
}

const bool = (v) => v === true || v === 1 || v === 'true';

function oneOf(v, list, field = 'Nilai') {
  if (!list.includes(v)) throw new HttpError(400, `${field} tidak valid`);
  return v;
}

module.exports = { text, phone, id, int, bool, oneOf };
