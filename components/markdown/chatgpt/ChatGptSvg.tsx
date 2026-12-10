'use client';

import { useEffect, useRef, useState } from 'react';

const CAMEL = /\b(strokeWidth|strokeLinecap|strokeLinejoin|strokeDasharray|strokeOpacity|fillOpacity|fillRule|textAnchor|dominantBaseline|fontSize|fontWeight|fontFamily|markerEnd|markerStart|stopColor|stopOpacity|clipPath|clipRule)=/g;
const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** Turns the JSX spellings ChatGPT writes into plain SVG. */
export function svgDocument(attrs: Record<string, unknown>, body: string, ink: string, muted: string): string {
  const root = ['viewBox', 'width', 'height', 'preserveAspectRatio', 'fill', 'stroke']
    .flatMap(key => typeof attrs[key] === 'string' || typeof attrs[key] === 'number' ? [`${key}="${escape(String(attrs[key]))}"`] : []);
  const inner = body
    .replace(/\sstyle=\{\{[^{}]*\}\}/g, '')
    .replace(/=\{\s*(?:"([^"{}]*)"|'([^'{}]*)'|(-?[\d.]+))\s*\}/g, (_, double, single, number) => `="${double ?? single ?? number}"`)
    .replace(CAMEL, (_, name: string) => `${name === 'clipPath' ? 'clip-path' : name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}=`)
    .replace(/\bclassName=/g, 'class=')
    .replace(/var\(--color-text-(?:secondary|tertiary)\)/g, muted)
    .replace(/var\(--color-text[\w-]*\)/g, ink);
  return `<svg xmlns="http://www.w3.org/2000/svg" ${root.join(' ')} color="${ink}" font-family="system-ui, sans-serif">${inner}</svg>`;
}

/** Drawn through `<img>`, where SVG cannot run script or load anything. */
export default function ChatGptSvg({ attrs, body }: { attrs: unknown; body: unknown }) {
  const host = useRef<HTMLSpanElement>(null);
  const [source, setSource] = useState('');
  const [broken, setBroken] = useState(false);
  const markup = typeof body === 'string' && body.length <= 200_000 ? body : '';
  const options = (attrs && typeof attrs === 'object' ? attrs : {}) as Record<string, unknown>;
  const signature = JSON.stringify(options);

  useEffect(() => {
    if (!host.current || !markup) return;
    const ink = getComputedStyle(host.current).color;
    const svg = svgDocument(JSON.parse(signature), markup, ink, ink);
    setBroken(false);
    setSource(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }, [markup, signature]);

  const label = typeof options.ariaLabel === 'string' ? options.ariaLabel : typeof options.alt === 'string' ? options.alt : '';
  return <span ref={host} className="cortex-gpt-svg">
    {source && !broken ? <img src={source} alt={label} onError={() => setBroken(true)} /> : null}
  </span>;
}
