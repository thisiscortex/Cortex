'use client';

import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { normalizeTagColor, TAG_COLOR_SWATCHES } from '@/lib/project-tags-shared';
import styles from './project-tags.module.css';

const DRAG_COMMIT_MS = 200;

/** Swatches, the system color picker and a hex field; `onChange` always gets #rrggbb. */
export function TagColorPicker({ value, onChange }: { value: string | null; onChange: (color: string) => void }) {
  const t = useTranslations('projectTags');
  const [hex, setHex] = useState(value ?? '');
  const timer = useRef<number | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => { setHex(value ?? ''); }, [value]);
  // The system picker reports every drag step; only the resting color is stored.
  const flush = useRef<(() => void) | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); flush.current?.(); }, []);
  const commitSoon = (color: string) => {
    setHex(color);
    if (timer.current !== null) window.clearTimeout(timer.current);
    flush.current = () => { flush.current = null; timer.current = null; latest.current(color); };
    timer.current = window.setTimeout(() => flush.current?.(), DRAG_COMMIT_MS);
  };
  const valid = normalizeTagColor(hex);
  return (
    <div className={styles.picker}>
      <div className={styles.swatches}>
        {TAG_COLOR_SWATCHES.map((color) => (
          <button
            key={color}
            type="button"
            className={styles.swatch}
            style={{ background: color }}
            aria-label={color}
            aria-pressed={value === color}
            onClick={() => onChange(color)}
          >
            {value === color ? <Check size={11} strokeWidth={3} aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
      <div className={styles.customColor}>
        <label className={styles.colorWell} style={{ background: valid ?? 'transparent' }} title={t('customColor')}>
          <input type="color" aria-label={t('customColor')} value={valid ?? '#808080'} onChange={(event) => commitSoon(event.target.value)} />
        </label>
        <input
          className={styles.hexInput}
          type="text"
          spellCheck={false}
          maxLength={7}
          placeholder="#rrggbb"
          aria-label={t('hexColor')}
          aria-invalid={hex !== '' && !valid}
          value={hex}
          onChange={(event) => {
            const text = event.target.value;
            setHex(text);
            const color = normalizeTagColor(text);
            if (color && color !== value) onChange(color);
          }}
        />
      </div>
    </div>
  );
}
