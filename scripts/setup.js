// npm run setup — semak versi Node, sediakan folder storage & .env, lalu install dependency backend.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error('\n✖ Node.js ' + process.versions.node + ' terlalu lama. NTXA butuh Node.js 22.13 atau lebih baru.');
  console.error('  Termux: pkg install nodejs-lts   |   PC: https://nodejs.org\n');
  process.exit(1);
}

for (const d of ['storage/sessions', 'storage/uploads', 'storage/logs', 'storage/stickers']) {
  fs.mkdirSync(path.join(root, d), { recursive: true });
}

const env = path.join(root, '.env');
if (!fs.existsSync(env)) {
  fs.copyFileSync(path.join(root, '.env.example'), env);
  console.log('✔ File .env dibuat dari .env.example');
}

try {
  console.log('\n▶ Install dependency backend...');
  execSync('npm install --no-audit --no-fund', { cwd: root, stdio: 'inherit' });
} catch {
  console.error('\n✖ Setup gagal. Lihat panduan troubleshooting di README.md / docs/.');
  process.exit(1);
}

console.log('\n✔ Setup selesai.');
console.log('  Dashboard NTXA deployed berasingan di https://ntxa.pages.dev');
console.log('  Jalankan: npm start  →  buka http://localhost:3000\n');