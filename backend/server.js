const path = require('path');
const fs = require('fs');
const http = require('http');

// .env sederhana (Node 22 punya loadEnvFile bawaan)
try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* .env opsional */ }

async function boot() {
  const paths = require('./utils/paths');
  for (const d of [paths.sessions, paths.uploads, paths.logs]) fs.mkdirSync(d, { recursive: true });

  const backup = require('./services/backup');
  const persistentState = require('./services/r2-state');
  await persistentState.restore();
  backup.applyPendingRestore();

  const db = require('./database/db');
  db.open();

  const express = require('express');
  const { Server } = require('socket.io');
  const realtime = require('./utils/realtime');
  const logger = require('./utils/logger');
  const { localOnly, securityHeaders, corsHeaders, isAllowed } = require('./middleware/security');
  const manager = require('./bot-manager');
  const external = require('./services/external');

  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { allowRequest: (req, cb) => cb(null, isAllowed(req)) });
  realtime.setIO(io);

  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use('/api', corsHeaders, localOnly, express.json({ limit: '1mb' }), require('./routes'));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ditemukan' }));

  app.use(localOnly, express.static(paths.dist, { index: 'index.html' }));
  app.get('*', localOnly, (req, res) => {
    const index = path.join(paths.dist, 'index.html');
    if (!fs.existsSync(index)) return res.status(503).send('Dashboard belum di-build. Jalankan: npm run setup');
    res.sendFile(index);
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || 500;
    let message = err.message;
    if (err.code === 'LIMIT_FILE_SIZE') { status = 413; message = 'File terlalu besar.'; }
    else if (err.name === 'MulterError' || err.message === 'Hanya file .zip yang diterima.') status = 400;
    else if (err.type === 'entity.parse.failed') { status = 400; message = 'Format JSON tidak valid.'; }
    else if (status === 500) {
      console.error(err);
      message = 'Terjadi kesalahan di server. Lihat terminal untuk detailnya.';
    }
    res.status(status).json({ error: message });
  });

  process.on('unhandledRejection', (e) => logger.log('system', 'error', `Unhandled rejection: ${e?.message || e}`));
  process.on('uncaughtException', (e) => logger.log('system', 'error', `Uncaught exception: ${e?.message || e}`));

  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT) || Number(db.getSetting('port')) || 3000;
  let closing = false;

  async function shutdown(code = 0) {
    if (closing) return;
    closing = true;
    console.log('\\n[NTXA] Menutup bot dan proses...');
    const hard = setTimeout(() => process.exit(code), 15000);
    try {
      await Promise.all([manager.shutdown(), external.shutdown()]);
      await persistentState.shutdown();
    } catch (e) {
      logger.log('system', 'error', `Shutdown persistence failed: ${e.message}`);
    }
    clearTimeout(hard);
    db.close();
    process.exit(code);
  }
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('ntxa:restart', () => shutdown(75));

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`\\n✖ Port ${port} sudah dipakai. Tutup aplikasi lain atau ubah PORT di file .env\\n`);
    else console.error(e);
    process.exit(1);
  });

  server.listen(port, host, () => {
    console.log(`\\n  NTXA berjalan → http://localhost:${port}\\n  Tekan Ctrl+C untuk berhenti.\\n`);
    logger.log('system', 'success', `Server berjalan di http://localhost:${port}`);
    persistentState.start();
    manager.autoStart().catch((e) => logger.log('system', 'error', `Auto-start gagal: ${e.message}`));
  });
}

boot().catch((error) => {
  console.error('[NTXA] Startup failed:', error);
  process.exit(1);
});
