import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
/** Position in the chat-stage coordinate space, including Chromium body zoom. */
export function useRangePosition(
  bodyRef: RefObject<HTMLElement | null>,
  resolve: () => Range | null,
  preferredWidth: number | 'content' = 360,
) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number; width: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const body = bodyRef.current,
      panel = panelRef.current,
      stage = body?.parentElement;
    if (!body || !stage || !panel) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const range = resolve();
      if (!range?.startContainer.isConnected || !body.contains(range.startContainer)) {
        setPosition(null);
        return;
      }
      const rect = range.getBoundingClientRect(),
        bounds = body.getBoundingClientRect(),
        outer = stage.getBoundingClientRect();
      if (!rect.height || rect.bottom < bounds.top || rect.top > bounds.bottom) {
        setPosition(null);
        return;
      }
      const scale = outer.width / stage.offsetWidth || 1;
      const width = Math.max(
        0,
        Math.min(
          preferredWidth === 'content' ? panel.offsetWidth : preferredWidth,
          body.clientWidth - 16,
        ),
      );
      const height = panel.getBoundingClientRect().height / scale;
      const x = (rect.left - outer.left) / scale;
      const above = (rect.top - outer.top) / scale - height - 8;
      const below = (rect.bottom - outer.top) / scale + 8;
      const top = Math.max(8, Math.min(above >= 8 ? above : below, body.clientHeight - height - 8));
      const next = { left: Math.max(8, Math.min(x, body.clientWidth - width - 8)), top, width };
      setPosition((old) =>
        old && old.left === next.left && old.top === next.top && old.width === width ? old : next,
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const mutation = new MutationObserver(schedule);
    mutation.observe(body, { subtree: true, childList: true, characterData: true });
    const resize = new ResizeObserver(schedule);
    resize.observe(body);
    resize.observe(panel);
    body.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    measure();
    return () => {
      mutation.disconnect();
      resize.disconnect();
      body.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    };
  }, [bodyRef, resolve, preferredWidth]);
  return { panelRef, position };
}
