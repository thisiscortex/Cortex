'use client';

import { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import scorers from '@/lib/chatgpt-markup/clinical-scorers.json';
import { callScript } from '@/lib/chatgpt-markup/script';

interface Option { value: string | number; label: string; help?: string }
interface Field {
  key: string; label: string; help?: string; control?: string; options?: Option[]; select_variant?: string;
  checked_value?: string | number; unchecked_value?: string | number; checked_label?: string; unchecked_label?: string;
  placeholder?: string; input_type?: string; suffix?: string;
}
interface State {
  title?: string; subtitle?: string; score_label?: string; score_range_label?: string; result_title?: string; summary_prefix?: string;
  info_sections?: { key: string; label: string; body: string }[]; active_info_section?: string;
  inputs?: Field[]; values?: Record<string, unknown>; defaults?: Record<string, unknown>; notes?: string[];
}
interface Result { displayScore: string; band: string; detail: string; color: string }
type Values = Record<string, unknown>;

const SOURCES = scorers as Record<string, string>;

/** Whether `name` is a calculator Cortex can score. */
export const isClinical = (name: string, data: unknown): boolean =>
  name in SOURCES && !!data && typeof data === 'object' && Array.isArray((data as State).inputs) && !!(data as State).values;

const Segments = ({ options, value, onChange }: { options: Option[]; value: unknown; onChange: (value: string | number) => void }) =>
  <span className="cortex-gpt-segments">
    {options.map(option => <button type="button" key={String(option.value)} className="cortex-gpt-control" aria-pressed={option.value === value} data-active={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>)}
  </span>;

function Control({ field, value, onChange }: { field: Field; value: unknown; onChange: (value: string | number) => void }) {
  const ui = useTranslations('interfaceLabels');
  if (field.control === 'checkbox') {
    return <Segments value={value} onChange={onChange} options={[{ value: field.unchecked_value ?? '0', label: field.unchecked_label ?? ui('no') }, { value: field.checked_value ?? '1', label: field.checked_label ?? ui('yes') }]} />;
  }
  if (field.control === 'select') {
    const options = field.options || [];
    if (field.select_variant === 'segmented') return <Segments options={options} value={value} onChange={onChange} />;
    return <select className="cortex-gpt-control" aria-label={field.label} value={String(value ?? '')} onChange={event => onChange(options.find(option => String(option.value) === event.target.value)?.value ?? event.target.value)}>
      {field.placeholder || value === '' ? <option value="">{field.placeholder || ''}</option> : null}
      {options.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
    </select>;
  }
  return <span className="cortex-gpt-input-row">
    <input className="cortex-gpt-control" aria-label={field.label} type={field.input_type === 'number' ? 'number' : 'text'} inputMode={field.input_type === 'number' ? 'decimal' : undefined} placeholder={field.placeholder} value={String(value ?? '')} onChange={event => onChange(event.target.value)} />
    {field.suffix ? <small>{field.suffix}</small> : null}
  </span>;
}

/** A clinical calculator: ChatGPT's own scoring function runs here, on the values the reader picks. */
export default function ChatGptClinical({ name, data }: { name: string; data: unknown }) {
  const t = useTranslations('markdown');
  const state = data as State;
  const source = SOURCES[name];
  const [values, setValues] = useState<Values>(state.values || {});
  const [section, setSection] = useState(state.active_info_section || state.info_sections?.[0]?.key || '');
  const [copied, setCopied] = useState(false);
  const result = useMemo(() => callScript(source, 'scoreClinical', [values]) as Result | null, [source, values]);
  if (!result) return null;
  const visible = (field: Field) => callScript(source, 'isFieldVisible', [field.key, values]) !== false;
  const summary = `${state.summary_prefix}: ${state.score_label} = ${result.displayScore}; ${result.detail}`;
  const set = (key: string, value: unknown) => setValues(current => ({ ...current, [key]: value }));
  const sections = state.info_sections || [];
  return <span className="cortex-gpt-clinical">
    <span className="cortex-gpt-clinical-head">
      <small>{t('clinicalLabel')}</small>
      <strong>{state.title}</strong>
      {state.subtitle ? <span>{state.subtitle}</span> : null}
    </span>
    <span className="cortex-gpt-clinical-body">
      {sections.length ? <span className="cortex-gpt-clinical-box">
        <Segments options={sections.map(item => ({ value: item.key, label: item.label }))} value={section} onChange={value => setSection(String(value))} />
        <span>{sections.find(item => item.key === section)?.body}</span>
      </span> : null}
      <span className="cortex-gpt-clinical-result">
        <span className="cortex-gpt-clinical-box"><small>{state.score_label}</small><strong className="cortex-gpt-score">{result.displayScore}</strong>{state.score_range_label ? <small>{state.score_range_label}</small> : null}</span>
        <span className="cortex-gpt-clinical-box"><small>{state.result_title}</small>{result.band ? <span className="cortex-gpt-chip" data-tone={result.color}>{result.band}</span> : null}<span>{result.detail}</span></span>
      </span>
      <span className="cortex-gpt-clinical-title"><strong>{t('clinicalInputs')}</strong><button type="button" className="cortex-gpt-control" onClick={() => setValues(state.defaults || {})}>{t('clinicalReset')}</button></span>
      {(state.inputs || []).filter(visible).map(field => {
        const help = field.options?.find(option => option.value === values[field.key] && option.help)?.help;
        return <span key={field.key} className="cortex-gpt-clinical-box cortex-gpt-clinical-field">
          <span><strong>{field.label}</strong>{field.help ? <small>{field.help}</small> : null}</span>
          <span><Control field={field} value={values[field.key]} onChange={value => set(field.key, value)} />{help ? <small>{help}</small> : null}</span>
        </span>;
      })}
      {state.notes?.length ? <span className="cortex-gpt-clinical-notes"><strong>{t('clinicalNotes')}</strong>{state.notes.map((note, index) => <small key={index}>- {note}</small>)}</span> : null}
      <span className="cortex-gpt-clinical-notes">
        <strong>{t('clinicalSummary')}</strong>
        <span className="cortex-gpt-clinical-box">{summary}</span>
        <button type="button" className="cortex-gpt-control" onClick={() => { void navigator.clipboard?.writeText(summary); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? '✓' : t('clinicalCopy')}</button>
      </span>
    </span>
  </span>;
}
