// Mode pengembangan: backend dengan auto-reload (node --watch).
const { spawn } = require('child_process');
const path = require('path');
const root = path.join(__dirname, '..');

const be = spawn(process.execPath, ['--no-warnings', '--watch', path.join(root, 'backend', 'server.js')], {
  stdio: 'inherit',
  cwd: root,
});

const stop = () => { be.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);