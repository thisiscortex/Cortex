'use client';

import { useEffect } from 'react';
import { useProductT } from './useProductT';
import { Check, Crown, Sparkles } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import type { ActivatedPass } from './passActivated';

const CONFETTI_COLORS = ['#34d399', '#6ee7b7', '#fbbf24', '#60a5fa', '#f472b6', '#a78bfa'];
// Fixed, not random: the burst is the same every time and renders identically on the server.
const CONFETTI = Array.from({ length: 28 }, (_, index) => {
  const angle = (index / 28) * Math.PI * 2 + (index % 3) * 0.17;
  const distance = 130 + (index % 5) * 34;
  return {
    x: Math.round(Math.cos(angle) * distance),
    y: Math.round(Math.sin(angle) * distance) - 30,
    spin: (index % 2 ? 1 : -1) * (180 + index * 23),
    delay: (index % 7) * 0.025,
    color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
    wide: index % 3 === 0,
  };
});

const AUTO_CLOSE_MS = 9_000;

/** Celebrates an activated Cortex Pass or Builder Pass. */
export default function PassCongratsDialog({ pass, onClose }: { pass: ActivatedPass; onClose: () => void }) {
  const t = useProductT();

  useEffect(() => {
    const timer = window.setTimeout(onClose, AUTO_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [onClose]);

  const builder = pass === 'builder';
  return (
    <AppOverlay className="appstore-paywall-overlay cortex-access-gate" onClick={onClose} role="presentation">
      <section
        className="appstore-paywall cortex-congrats"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pass-congrats-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="cortex-congrats-burst" aria-hidden="true">
          <span className="cortex-congrats-ring" />
          <span className="cortex-congrats-ring late" />
          {CONFETTI.map((piece, index) => (
            <i
              key={index}
              className={piece.wide ? 'wide' : undefined}
              style={{
                '--x': `${piece.x}px`,
                '--y': `${piece.y}px`,
                '--spin': `${piece.spin}deg`,
                '--delay': `${piece.delay}s`,
                background: piece.color,
              } as React.CSSProperties}
            />
          ))}
          <span className="cortex-congrats-badge">
            {builder ? <Crown size={34} strokeWidth={2.2} /> : <Check size={36} strokeWidth={2.8} />}
          </span>
        </div>
        <h2 id="pass-congrats-title">
          <Sparkles size={16} aria-hidden="true" /> {t(builder ? 'congratsBuilderTitle' : 'congratsCortexTitle')}
        </h2>
        <p>{t(builder ? 'congratsBuilderBody' : 'congratsCortexBody')}</p>
        <button type="button" className="appstore-btn install" onClick={onClose} autoFocus>
          {t('congratsContinue')}
        </button>
      </section>
    </AppOverlay>
  );
}
