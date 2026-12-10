'use client';

import type { ReactNode } from 'react';
import { useProgram } from './ChatGptProgram';

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** A control written with a handler. Alive inside a reply program, a plain label elsewhere. */
export default function ChatGptControl({ attrs, children }: { attrs: Record<string, unknown>; children?: ReactNode }) {
  const program = useProgram();
  const name = String(attrs.name);
  const handler = String(attrs.handler);
  const label = typeof attrs.label === 'string' ? attrs.label : '';
  if (!program) return <span className="cortex-gpt-chip">{children || label}</span>;
  if (name === 'button' || name === 'pressable') {
    return <button type="button" className="cortex-gpt-control cortex-gpt-chip" data-block={attrs.block === true ? '' : undefined} data-solid={attrs.solid === true ? '' : undefined} onClick={() => program.run(handler)}>{children || label}</button>;
  }
  if (name === 'checkbox') {
    return <label className="cortex-gpt-check">
      <input type="checkbox" className="cortex-gpt-control" checked={attrs.checked === true} onChange={event => program.run(handler, event.target.checked)} aria-label={label} />
      {children ? <span style={attrs.lineThrough === true && attrs.checked === true ? { textDecoration: 'line-through', opacity: .6 } : undefined}>{children}</span> : null}
    </label>;
  }
  if (name === 'radio-group') {
    const options = Array.isArray(attrs.options) ? attrs.options.slice(0, 40) as { value: string | number; label: string }[] : [];
    return <span className="cortex-gpt-study-answers" role="radiogroup">
      {options.map(option => <label key={String(option.value)} className="cortex-gpt-check">
        <input type="radio" className="cortex-gpt-control" checked={option.value === attrs.value} onChange={() => program.run(handler, option.value)} />
        <span>{option.label}</span>
      </label>)}
    </span>;
  }
  if (name === 'segmented-control' || name === 'select') {
    const options = (Array.isArray(attrs.options) ? attrs.options.slice(0, 40) : []).flatMap(item => {
      const option = item && typeof item === 'object' ? item as Record<string, unknown> : { label: item, value: item };
      return option.value === undefined ? [] : [{ label: String(option.label ?? option.value), value: option.value }];
    });
    if (name === 'select') {
      return <select className="cortex-gpt-control" value={String(attrs.value ?? '')} onChange={event => program.run(handler, options.find(option => String(option.value) === event.target.value)?.value)}>
        {options.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
      </select>;
    }
    return <span className="cortex-gpt-segments" role="group">
      {options.map(option => <button type="button" key={String(option.value)} aria-pressed={option.value === attrs.value} className="cortex-gpt-control cortex-gpt-chip"
        onClick={() => program.run(handler, option.value)}>{option.label}</button>)}
    </span>;
  }
  if (name === 'date-picker') {
    return <input type="date" className="cortex-gpt-control" value={typeof attrs.value === 'string' ? attrs.value : ''} onChange={event => program.run(handler, event.target.value)} aria-label={label} />;
  }
  if (name === 'slider') {
    const value = number(attrs.value) ?? 0;
    return <input type="range" className="cortex-gpt-control" min={number(attrs.min) ?? 0} max={number(attrs.max) ?? 100} step={number(attrs.step) ?? 1} value={value}
      onChange={event => program.run(handler, Number(event.target.value))} aria-label={label} />;
  }
  if (name === 'input' || name === 'textarea') {
    const type = attrs.inputType === 'number' ? 'number' : 'text';
    const value = typeof attrs.value === 'string' || typeof attrs.value === 'number' ? String(attrs.value) : '';
    return name === 'textarea'
      ? <textarea className="cortex-gpt-control" value={value} onChange={event => program.run(handler, event.target.value)} placeholder={String(attrs.placeholder || '')} />
      : <input type={type} className="cortex-gpt-control" value={value} onChange={event => program.run(handler, event.target.value)} placeholder={String(attrs.placeholder || '')} />;
  }
  return <span className="cortex-gpt-chip">{children || label}</span>;
}
