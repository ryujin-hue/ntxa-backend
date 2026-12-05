# Instalasi di Android (Termux)

Pasang Termux dari **F-Droid** (versi Play Store sudah usang).

```bash
pkg update && pkg upgrade -y
pkg install nodejs-lts git -y
node -v        # harus v22.13 atau lebih baru
```

Jika `node -v` di bawah 22.13, jalankan `pkg install nodejs` (versi terbaru) lalu cek lagi.

```bash
git clone https://github.com/ryujin-hue/ntxa-backend.git
cd ntxa-backend
npm install
npm run setup     # install dependency backend
npm start
```

Buka browser HP ke **http://localhost:3000**.

## Tips

- Agar tidak dimatikan Android saat layar mati: `termux-wake-lock` (atau tombol Acquire wakelock di notifikasi Termux), dan matikan optimasi baterai untuk Termux.
- Jalankan di latar belakang dengan sesi tmux: `pkg install tmux`, lalu `tmux new -s ntxa` → `npm start` → `Ctrl+B` lalu `D`.
- RAM kecil: jalankan `npm install` di PC, lalu salin folder `node_modules` ke HP.
- Update: `git pull && npm install && npm run setup`.
