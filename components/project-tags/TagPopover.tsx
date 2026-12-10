'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useNativeViewOcclusion } from '../NativeViewOcclusion';
import styles from './project-tags.module.css';

/** Floats at a viewport point, stays on screen, and closes on Escape or an outside press. */
export function TagPopover({ x, y, label, anchorRef, onClose, children }: {
  x: number;
  y: number;
  label: string;
  /** The trigger, whose own press toggles instead of counting as outside. */
  anchorRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  useNativeViewOcclusion(true);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  // Rows expand in place, so the fit is measured again when the content resizes.
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const place = () => {
      const bounds = node.getBoundingClientRect();
      const zoom = Number.parseFloat(getComputedStyle(document.body).zoom) || 1;
      setPosition({
        left: Math.max(8, Math.min(x, innerWidth - bounds.width - 8)) / zoom,
        top: Math.max(8, Math.min(y, innerHeight - bounds.height - 8)) / zoom,
      });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    return () => observer.disconnect();
  }, [x, y]);
  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !anchorRef?.current?.contains(target)) onClose();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const id = window.setTimeout(() => window.addEventListener('pointerdown', outside), 0);
    window.addEventListener('keydown', escape);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [anchorRef, onClose]);
  return createPortal(
    <div ref={ref} role="dialog" aria-label={label} className={styles.popover} style={position}>{children}</div>,
    document.body,
  );
}
