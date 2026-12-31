'use strict';

// macOS 27.0.1 draws the call banner empty, so the end of a call cannot be read
// from the screen. CoreAudio can tell: the call daemon records and plays only
// while a call is up. Once it has been seen active, it decides; the banner
// watch stays as the fallback for a Mac that never shows it.

const POLL_MS = 1_000;
// Samples in a row without call audio before the call counts as over.
const QUIET_SAMPLES = 3;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

// `settles` marks a banner answer that stands on its own, such as a call it saw
// connect; every other answer yields to the audio once audio has been seen.
async function monitorCallEnd({
  banner, callAudioActive, signal, settles = () => false, pollMs = POLL_MS, wait = sleep,
}) {
  if (typeof callAudioActive !== 'function') return banner(signal);
  const stopBanner = new AbortController();
  const stop = () => stopBanner.abort();
  signal?.addEventListener('abort', stop, { once: true });
  let seen = false;
  let done = false;
  const audioEnd = (async () => {
    let quiet = 0;
    while (!done && !signal?.aborted) {
      const active = await callAudioActive();
      if (active === true) { seen = true; quiet = 0; }
      else if (seen && active === false) quiet += 1;
      if (quiet >= QUIET_SAMPLES) return { ok: true, state: 'ended' };
      await wait(pollMs);
    }
    return null;
  })();
  const fromBanner = Promise.resolve()
    .then(() => banner(stopBanner.signal))
    .then((result) => ({ result }), (error) => ({ error }));
  try {
    const first = await Promise.race([audioEnd.then((result) => ({ audio: result })), fromBanner]);
    if (first.audio) return first.audio;
    const outcome = 'audio' in first ? await fromBanner : first;
    // A banner that gave up, or cannot see the call, is overruled by audio.
    if (seen && !signal?.aborted && !settles(outcome.result)) {
      const ended = await audioEnd;
      if (ended) return ended;
    }
    if (outcome.error) throw outcome.error;
    return outcome.result;
  } finally {
    done = true;
    stop();
    signal?.removeEventListener('abort', stop);
  }
}

module.exports = { monitorCallEnd };
