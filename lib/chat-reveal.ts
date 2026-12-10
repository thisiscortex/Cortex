// Paces streamed text onto the screen so it reveals smoothly (word-by-word)
// rather than in the bursty chunks the engine emits — `claude --stream-json`
// arrives a few tokens at a time and Codex delivers the whole reply at once, so
// a steady drain makes both feel like the desktop apps' typewriter. `onShow` is
// called with the cumulative visible text. The per-tick step scales with the
// backlog so a fast stream never lags far behind, while a small trickle stays
// gentle. `finish()` resolves once every queued character has been revealed.
//
// Shared by every surface that renders a live CLI turn (the main transcript and
// the Cortex Builder assistant panel) so both reveal text at the same cadence.
export function createReveal(
  onShow: (text: string) => void,
  options: { shouldAnimate?: () => boolean } = {},
) {
  let buf = '';
  let shown = 0;
  let finished = false;
  let resolveDone: (() => void) | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (timer) { clearInterval(timer); timer = null; }
  };
  const revealAll = () => {
    if (shown < buf.length) {
      shown = buf.length;
      onShow(buf);
    }
  };
  const shouldAnimate = () => options.shouldAnimate?.() !== false;
  const tick = () => {
    if (!shouldAnimate()) {
      revealAll();
      stop();
    } else if (shown < buf.length) {
      const step = Math.max(2, Math.floor((buf.length - shown) / 40));
      shown = Math.min(buf.length, shown + step);
      onShow(buf.slice(0, shown));
    }
    if (shown >= buf.length && finished) {
      stop();
      resolveDone?.();
    }
  };
  const ensureTimer = () => {
    if (!timer) timer = setInterval(tick, 16);
  };

  return {
    push(text: string) {
      if (!text) return;
      buf += text;
      if (!shouldAnimate()) revealAll();
      else ensureTimer();
    },
    finish(): Promise<void> {
      finished = true;
      if (!shouldAnimate()) {
        revealAll();
        stop();
        return Promise.resolve();
      }
      if (shown >= buf.length) { stop(); return Promise.resolve(); }
      return new Promise((res) => { resolveDone = res; ensureTimer(); });
    },
    // Reveal everything immediately and settle — used when a stream is aborted.
    cancel() {
      finished = true;
      stop();
      if (shown < buf.length) { shown = buf.length; onShow(buf); }
      resolveDone?.();
    },
  };
}

export type Reveal = ReturnType<typeof createReveal>;
