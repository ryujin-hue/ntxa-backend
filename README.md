# NTXA Backend

Backend NTXA — platform bot WhatsApp untuk dashboard **NTXA**
(https://ntxa.pages.dev).

- **Runtime:** Node.js 22.13+
- **WhatsApp:** Baileys 6.x (sesi per nombor)
- **Database:** `node:sqlite` (fail `storage/ntxa.db`)
- **Realtime:** Socket.IO 4 (event `log`, `bot:state`, `ext:state`)
- **Media:** FFmpeg (penjanaan stiker 512x512 WebP)

---

## Endpoint

Semua endpoint di bawah `/api`.

| Kaum | Endpoint |
| --- | --- |
| Bots | `GET/POST /api/bots`, `GET/PUT/DELETE /api/bots/:id`, `POST /api/bots/:id/{start,stop,restart,reconnect}` |
| Tetapan bot | `GET/PUT /api/bots/:id/settings` |
| Aturan | `GET/POST /api/bots/:id/rules`, `PUT/DELETE /api/bots/:id/rules/:ruleId`, `POST /api/bots/:id/rules/:ruleId/toggle` |
| Kod kustom | `GET/PUT /api/bots/:id/code`, `POST /api/bots/:id/code/test` |
| Kumpulan | `GET /api/groups`, `GET /api/groups/:jid`, `PATCH /api/groups/:jid`, `DELETE /api/groups/:jid` |
| Broadcast | `POST /api/broadcast` |
| Stiker | `GET /api/stickers`, `POST /api/stickers`, `GET /api/stickers/:id/file`, `GET /api/stickers/:id/audio` |
| Bot luar | `GET/POST /api/external`, `POST /api/external/:id/{install,start,stop,restart}`, `DELETE /api/external/:id` |
| Sistem | `GET /api/health`, `GET /api/stats`, `GET/DELETE /api/logs`, `GET /api/system/info`, `PUT /api/system/settings`, `GET /api/system/backup`, `POST /api/system/restore`, `POST /api/system/restart` |

### Kumpulan (Groups)

Kumpulan dikesan secara automatik daripada event Baileys (`groups.update`,
`group.join`) dan disimpan di jadual `groups`. Setiap kumpulan mempunyai
empat suis yang boleh dikawal daripada dashboard:

`antiLink` · `welcome` · `sticker` · `blocklist`

```bash
curl -X PATCH https://HOST/api/groups/120363000000000000@g.us \
  -H 'Content-Type: application/json' \
  -d '{"antiLink":true,"welcome":true,"sticker":false,"blocklist":false}'
```

### Broadcast / Tag All

```bash
curl -X POST https://HOST/api/broadcast \
  -H 'Content-Type: application/json' \
  -d '{
    "botId": 1,
    "mode": "broadcast",
    "message": "Promo hari ini!",
    "groupIds": ["120363000000000000@g.us"]
  }'
```

`mode`: `all` (tag semua anggota) · `mention` (sebut @username) ·
`broadcast` (tanpa tag).

### Stiker Studio

`POST /api/stickers` menerima `multipart/form-data`:

| Field | Nilai |
| --- | --- |
| `kind` | `image` atau `sound` |
| `media` | Fail sumber (imej / GIF / MP4 / WebP) |
| `audio` | Trek audio (MP3 / OGG / WAV) — wajib untuk `kind=sound` |
| `packName`, `author` | Maklumat pek |
| `cropMode` | `full` · `crop` · `circle` (untuk `kind=image`) |
| `quality` | 30–100 |
| `botId` | Bot pemilik (pilihan) |

Backend menjana **WebP 512x512** (had 1.0 MB). Bagi `kind=sound`, MP4
ber-audio turut dijana kerana encoder WebP tidak boleh membawa audio —
stiker audio dihantar ke WhatsApp sebagai mesej video.

## Menjalankan

```bash
npm install
npm run setup   # semak Node, sediakan storage/ & .env
npm start        # http://localhost:3000
```


Dashboard NTXA (sumber frontend) berada di repo berasingan
[`ryujin-hue/ntxa`](https://github.com/ryujin-hue/ntxa) dan sudah
terhos di **https://ntxa.pages.dev**. Repo ini hanya menyediakan API;
backend turut menyajikan build dashboard jika folder `dist/` diisi (hasil
`npm run build` dari repo frontend).

Variabel persekitaran:

| Pemboleh ubah | Kegunaan |
| --- | --- |
| `PORT` | Port pelayan (lalai 3000) |
| `HOST` | Antara muka (lalai 127.0.0.1) |
| `NTXA_STORAGE` | Lokasi folder storage |
| `NTXA_SUPERVISED=1` | Membolehkan `POST /api/system/restart` |
| `NTXA_ALLOWED_ORIGINS` | Origin dibenarkan, dipisah koma (lihat di bawah) |
| `NTXA_CODE_TIMEOUT_MS` | Had masa runner kod kustom (lalai 5000) |

## CORS untuk dashboard Cloudflare Pages

Secara lalai backend hanya menerima sambungan loopback dengan
`Origin === Host` (selamat untuk kegunaan tempatan).

Apabila dashboard dihos di Cloudflare Pages dan backend dicapai melalui
**Cloudflare Tunnel**, origin tidak sepadan dengan host. Senaraikan origin
yang dibenarkan:

```bash
NTXA_ALLOWED_ORIGINS='https://ntxa.pages.dev' npm start
```

Nilai `*` membenarkan mana-mana origin — hanya untuk pembangunan.

## Cloudflare Tunnel

```bash
cloudflared tunnel --url http://localhost:3000
```

URL yang dijana (contoh `https://xxx.trycloudflare.com`) menjadi
`VITE_API_BASE_URL` pada tetapan Cloudflare Pages, atau boleh dimasukkan
langsung dalam dashboard NTXA pada **Bot Builder → Sistem & Backup → URL Backend**
(diimpan dalam localStorage pelayar).

## Struktur

```
backend/
  routes/      bots, external, groups, broadcast, stickers, system
  services/    rules, groups, stickers, external, backup
  whatsapp/    session (Baileys), engine (aturan), custom (kod JS)
  bot-manager/ kitaran hayat bot
  database/    skema SQLite
  middleware/  upload (multer), security (CORS + loopback)
storage/       ntxa.db, sessions/, stickers/, uploads/
```

## Nota keselamatan

- Bot luar (.zip) berjalan dengan hak akses OS yang sama seperti backend.
- Jangan mendedahkan backend terus ke Internet tanpa tunnel + senarai origin.
- Fail `storage/` mengandungi session Baileys — **jangan** dikomit.

## Lisensi

MIT

## Persistent storage on Render Free (Cloudflare R2)

Render Free instances have ephemeral local storage. To preserve the SQLite database and
Baileys session files across replacement/redeploy, configure an R2 bucket and enable
remote snapshots. The snapshot archive contains sensitive WhatsApp authentication
material: use a private bucket and a dedicated R2 API token with Object Read & Write
access only for that bucket.

Set these environment variables in the Render service dashboard (never commit secrets):

- `NTXA_STATE_BACKEND=r2`
- `R2_ACCOUNT_ID`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET_NAME`
- Optional: `R2_PREFIX=ntxa`
- Optional: `NTXA_R2_SYNC_INTERVAL_MS=300000` (minimum 60000 ms)
- Optional: `NTXA_R2_MAX_SNAPSHOT_MB=300` (maximum downloaded snapshot size)

The service restores the latest archive before opening SQLite or auto-starting bots. Snapshots include the SQLite database, Baileys session folders, and generated sticker assets. Temporary upload files are intentionally excluded. The configured maximum snapshot size defaults to 300 MiB (`NTXA_R2_MAX_SNAPSHOT_MB`).

The service restores the latest archive before opening SQLite or auto-starting bots,
then periodically uploads a fresh archive. It also attempts a final snapshot during
graceful shutdown. If R2 is enabled but credentials are incomplete, startup fails
rather than silently running without persistence. A hard termination can still lose
changes since the previous snapshot. This does not protect against WhatsApp logging
the device out, and it does not sync uploaded sticker/media files. Keep the R2 bucket
private and monitor Cloudflare usage and any applicable charges.
