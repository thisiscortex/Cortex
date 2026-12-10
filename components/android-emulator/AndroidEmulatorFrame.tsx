'use client';

import { useEffect, useRef, type PointerEventHandler } from 'react';
import type { AndroidEmulatorFrame as Frame } from './types';

interface Props {
  frame: Frame;
  className: string;
  label: string;
  title: string;
  onPresented: (sequence: number) => void;
  onPointerDown: PointerEventHandler<HTMLCanvasElement>;
  onPointerUp: PointerEventHandler<HTMLCanvasElement>;
  onPointerCancel: PointerEventHandler<HTMLCanvasElement>;
}

export function AndroidEmulatorFrame({ frame, className, label, title, onPresented, ...pointer }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let animation = 0;
    const copy = new Uint8Array(frame.bytes.byteLength);
    copy.set(frame.bytes);
    void createImageBitmap(new Blob([copy.buffer], { type: frame.mimeType })).then((bitmap) => {
      if (cancelled) { bitmap.close(); return; }
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
      bitmap.close();
    }).catch(() => undefined).finally(() => {
      animation = requestAnimationFrame(() => { if (!cancelled) onPresented(frame.sequence); });
    });
    return () => { cancelled = true; if (animation) cancelAnimationFrame(animation); };
  }, [frame, onPresented]);

  return <canvas ref={canvasRef} className={className} role="img" aria-label={label} title={title} {...pointer} />;
}
