# Kode Kustom per Bot

Setiap bot punya tab **Kode Kustom**: tulis fungsi JavaScript sendiri (atau upload file `.js`) untuk menentukan balasan bot, tanpa membuat project terpisah.

## Bentuk dasar

```js
module.exports = async function (msg, bot) {
  if (msg.text.toLowerCase() === 'ping') return 'pong';
};
```

**`msg`**: `text`, `number` (nomor pengirim), `name`, `isGroup`, `mentioned`, `isNewContact`
**`bot`**: `id`, `name`, `phone`

**Nilai kembali**
- `'teks'` → dibalas satu pesan
- `['a', 'b']` → dibalas beberapa pesan (maksimal 5, tiap pesan maksimal 4000 karakter)
- `{ text: '...' }` → sama dengan teks
- `null` / tidak mengembalikan apa pun → bot tidak membalas

## Urutan dengan Bot Builder

| Mode | Perilaku |
|---|---|
| Kode dulu | Kode dijalankan lebih dulu; jika tidak membalas, aturan Bot Builder dipakai |
| Aturan dulu | Aturan Bot Builder dulu; kode hanya untuk pesan yang tidak cocok aturan apa pun |
| Hanya kode | Aturan Bot Builder diabaikan |

Blocklist, pengaturan grup, dan jam operasional tetap berlaku (di luar jam operasional, kode tidak dijalankan).

## Contoh

Panggil API (Node 22 punya `fetch` bawaan):

```js
module.exports = async function (msg) {
  if (msg.text.startsWith('kurs')) {
    const r = await fetch('https://open.er-api.com/v6/latest/USD');
    const d = await r.json();
    return `1 USD = Rp ${Math.round(d.rates.IDR).toLocaleString('id-ID')}`;
  }
};
```

Beberapa balasan + sapaan nama:

```js
module.exports = (msg, bot) => {
  if (msg.isNewContact) return [`Halo ${msg.name}! 👋`, `Saya ${bot.name}. Ketik "menu" untuk mulai.`];
};
```

Hanya di grup saat di-mention:

```js
module.exports = (msg) => (msg.isGroup && msg.mentioned ? 'Ada yang bisa dibantu?' : null);
```

`console.log(...)` di kode Anda muncul di log bot (awalan `[kode]`), berguna untuk debugging.

## Batasan & keamanan

- Kode berjalan di **proses terpisah**, dengan environment minimal (variabel rahasia NTXA tidak diwariskan).
- Jika Node mendukung *permission model* (Node 22.13+ umumnya ya), kode **hanya bisa membaca/menulis folder khusus bot itu**, tidak bisa membaca session WhatsApp atau database, dan tidak bisa menjalankan proses lain.
- Batas waktu **5 detik** per pesan; kode yang macet (mis. loop tak berujung) dihentikan otomatis.
- **Bukan sandbox penuh**: akses internet tidak dibatasi, dan jika Node tidak mendukung permission model, isolasi file tidak ada (akan tercatat di log sistem). Hanya jalankan kode yang Anda percaya.
- Hanya modul bawaan Node yang bisa di-`require`. Butuh library pihak ketiga? Pakai menu **Upload Bot** (project lengkap dengan `package.json`).
- Ukuran kode maksimal 200 KB. Kode ikut tersimpan di backup.
