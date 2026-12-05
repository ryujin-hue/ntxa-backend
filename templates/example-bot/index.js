// Bot contoh: hanya mencetak log tiap 5 detik. Dipakai untuk menguji Upload Bot, Start/Stop, dan Terminal.
const nama = process.env.NAMA_BOT || 'Bot Contoh';
console.log(`${nama} dimulai.`);
let n = 0;
const t = setInterval(() => console.log(`${nama} masih hidup (#${++n})`), 5000);
process.on('SIGTERM', () => { clearInterval(t); console.log('Berhenti dengan rapi.'); process.exit(0); });
