'use client';

import { type CSSProperties, useLayoutEffect, useRef, useState } from 'react';
import styles from './HoverScrollTitle.module.css';

/* One velocity for every title: an 8px overflow and a 240px overflow read at the
   same speed, so the animation length follows the text instead of a fixed
   duration that crawls on short titles and races on long ones. */
const SCROLL_SPEED_PX_PER_SECOND = 48;
const OVERFLOW_TOLERANCE_PX = 1;

type HoverScrollStyle = CSSProperties & {
  '--hover-scroll-distance': string;
  '--hover-scroll-duration': string;
};

export function HoverScrollTitle({ className, text }: { className?: string; text: string }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [overflowDistance, setOverflowDistance] = useState(0);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const track = trackRef.current;
    if (!viewport || !track) return;

    let active = true;
    const measure = () => {
      if (!active) return;
      const distance = Math.max(
        0,
        Math.ceil(track.getBoundingClientRect().width - viewport.clientWidth),
      );
      const nextDistance = distance > OVERFLOW_TOLERANCE_PX ? distance : 0;
      setOverflowDistance((current) => (current === nextDistance ? current : nextDistance));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(track);
    // Fallback metrics before the UI font loads would overstate or understate
    // the overflow, so re-measure once the real face is in.
    void document.fonts?.ready.then(measure);

    return () => {
      active = false;
      observer.disconnect();
    };
  }, [text]);

  const scrollStyle: HoverScrollStyle = {
    '--hover-scroll-distance': `${overflowDistance}px`,
    '--hover-scroll-duration': `${overflowDistance / SCROLL_SPEED_PX_PER_SECOND}s`,
  };

  return (
    <div
      ref={viewportRef}
      className={`${className ? `${className} ` : ''}${styles.viewport}`}
      data-overflowing={overflowDistance > 0 ? 'true' : undefined}
      title={text}
    >
      <span className={styles.staticText}>{text}</span>
      <span ref={trackRef} className={styles.scrollText} style={scrollStyle} aria-hidden="true">
        {text}
      </span>
    </div>
  );
}

export default HoverScrollTitle;
