'use client';

import { useEffect, useRef } from 'react';

const BAR_WIDTH = 3;
const BAR_GAP = 3;
const SAMPLE_MS = 70;
// Speech RMS rarely exceeds ~0.3; scale so normal talking fills the bar.
const LEVEL_GAIN = 4.2;

/**
 * Scrolling level meter for the live microphone stream: new samples enter on
 * the right, silence renders as dots. Drawn on a canvas from an AnalyserNode so
 * the composer does not re-render per frame. With no stream it draws dots only.
 */
export default function DictationWaveform({ stream, className }: {
  stream: MediaStream | null;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let audio: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    if (stream) {
      try {
        audio = new AudioContext();
        analyser = audio.createAnalyser();
        analyser.fftSize = 512;
        audio.createMediaStreamSource(stream).connect(analyser);
      } catch {
        analyser = null;
      }
    }
    const buffer = analyser ? new Float32Array(analyser.fftSize) : null;
    const levels: number[] = [];
    let width = 0;
    let height = 0;
    let lastSample = 0;
    let frame = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const draw = (now: number) => {
      if (analyser && buffer && now - lastSample >= SAMPLE_MS) {
        lastSample = now;
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (const value of buffer) sum += value * value;
        levels.push(Math.min(1, Math.sqrt(sum / buffer.length) * LEVEL_GAIN));
      }
      const capacity = Math.max(1, Math.floor((width + BAR_GAP) / (BAR_WIDTH + BAR_GAP)));
      if (levels.length > capacity) levels.splice(0, levels.length - capacity);

      ctx.clearRect(0, 0, width, height);
      const style = getComputedStyle(canvas);
      const centerY = height / 2;
      for (let slot = 0; slot < capacity; slot += 1) {
        // Right-align the history so the newest sample sits next to the controls.
        const level = levels[levels.length - capacity + slot] ?? 0;
        const barHeight = Math.max(BAR_WIDTH, level * height);
        const x = width - (capacity - slot) * (BAR_WIDTH + BAR_GAP) + BAR_GAP;
        ctx.fillStyle = level > 0.04 ? style.color : style.getPropertyValue('--dictation-idle-color') || style.color;
        ctx.beginPath();
        ctx.roundRect(x, centerY - barHeight / 2, BAR_WIDTH, barHeight, BAR_WIDTH / 2);
        ctx.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      void audio?.close();
    };
  }, [stream]);

  return <canvas ref={canvasRef} className={className} aria-hidden="true" />;
}
