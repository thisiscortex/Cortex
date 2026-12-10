const fs = require('fs');

const ts = () => new Date().toLocaleTimeString();

// Both messenger sidecars report liveness the same way: a small JSON state file
// the manager polls, plus an append-only JSONL event log the UI tails. The file
// paths differ per platform, so they are injected rather than imported.
//
// `readExtras` lets a platform fold extra fields (the WhatsApp Accountant folds
// its configured-company summary) into every state write. It is settable after
// construction because the config loader that supplies those extras is itself
// built after the state writer.
function createStateWriter({ stateFile, eventLogFile }) {
  let readExtras = () => ({});

  function setReadExtras(fn) {
    readExtras = typeof fn === 'function' ? fn : () => ({});
  }

  function writeBotState(state, extra = {}) {
    try {
      let dynamicExtra = {};
      try {
        dynamicExtra = readExtras();
      } catch {
        dynamicExtra = {};
      }
      fs.writeFileSync(stateFile, JSON.stringify({ state, ts: new Date().toISOString(), ...dynamicExtra, ...extra }));
    } catch { /* non-fatal */ }
  }

  // Append one structured JSON line per event. Logging must never take a bot
  // down, so any filesystem failure is swallowed (and surfaced once on the
  // console) rather than propagated.
  function logEvent(event, data = {}) {
    const line = JSON.stringify({ ts: new Date().toISOString(), event, ...data });
    try {
      fs.appendFileSync(eventLogFile, line + '\n');
    } catch (err) {
      console.error(`[${ts()}]    ⚠️  Could not write to the event log:`, err.message);
    }
  }

  return { writeBotState, logEvent, setReadExtras };
}

module.exports = { createStateWriter, ts };
