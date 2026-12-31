'use strict';

// Tells Cortex that something happened on WhatsApp; Cortex decides whether any
// Reflex is connected to it. Nothing a sender writes is ever run as a command.

const fs = require('node:fs');

const TOKEN_HEADER = 'x-cortex-reflex-token';

function createReflexClient({ file, fetchImpl = fetch }) {
  return async function request({ body }) {
    const { url, token } = JSON.parse(fs.readFileSync(file, 'utf8'));
    // The token is only ever sent to this computer.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)) throw new Error('not local');
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { [TOKEN_HEADER]: token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(100000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  };
}

async function reportReflexEvent(request, { event, phone, name, text }) {
  try {
    await request({ body: { event, from: phone ? `+${phone}` : '', name, text } });
  } catch { /* Cortex is off or has no Reflex: the message is handled as usual */ }
}

module.exports = { createReflexClient, reportReflexEvent };
