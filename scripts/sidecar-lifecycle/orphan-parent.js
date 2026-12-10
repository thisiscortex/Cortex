// Spawns the fixture the way a manager does, then dies the way a killed app
// does. MODE=sigkill removes any chance for the parent to clean up.
const { spawn } = require('child_process');
const path = require('path');

const child = spawn(process.env.NODE_BIN || 'node', [path.join(__dirname, 'orphan-child.js')], {
  detached: true,
  stdio: process.env.WITH_IPC === '0'
    ? ['ignore', 'inherit', 'inherit']
    : ['ignore', 'inherit', 'inherit', 'ipc'],
  env: { ...process.env },
});
console.log('CHILD_PID=' + child.pid);
child.unref();
setTimeout(() => process.kill(process.pid, 'SIGKILL'), Number(process.env.DIE_AFTER_MS || 700));
