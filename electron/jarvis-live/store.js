'use strict';

// Ids of what Cortex created in the user's account, kept so it can be removed.
const fs = require('fs');
const path = require('path');

function createStore(file) {
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
  };
  const write = (state) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
  };
  return { read, update: (change) => { const next = { ...read(), ...change }; write(next); return next; } };
}

module.exports = { createStore };
