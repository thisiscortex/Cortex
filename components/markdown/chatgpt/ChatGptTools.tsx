'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import ChatGptChart from './ChatGptChart';

/** Small interactive ChatGPT widgets, drawn from the state ChatGPT resolved (shapes read from the ChatGPT app's own component sources). */
type State = Record<string, any>;
const num = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
const str = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const pad = (value: number, width = 2) => String(Math.trunc(value)).padStart(width, '0');

/** One tick source for clocks: re-renders every `ms` while `on`. */
function useNow(on: boolean, ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [on, ms]);
  return now;
}

function More({ count, expanded, toggle }: { count: number; expanded: boolean; toggle: () => void }) {
  const ui = useTranslations('interfaceLabels');
  return <button type="button" className="cortex-gpt-control" onClick={toggle}>{expanded ? ui('showLess') : ui('showValueMore', { value: count })}</button>;
}

function Checklist({ state }: { state: State }) {
  return <span className="cortex-gpt-study">{list(state.sections).map((section, at) => <ChecklistSection key={at} section={section} />)}</span>;
}
function ChecklistSection({ section }: { section: State }) {
  const items = list(section.items).map(String);
  const [checked, setChecked] = useState<boolean[]>(() => items.map(() => false));
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, 4);
  return <span className="cortex-gpt-study">
    <strong>{str(section.name)}</strong>
    {shown.map((item, at) => <label key={at} className="cortex-gpt-check">
      <input type="checkbox" className="cortex-gpt-control" checked={checked[at] ?? false} onChange={event => setChecked(items.map((_, index) => index === at ? event.target.checked : checked[index] ?? false))} />
      <span>{item}</span>
    </label>)}
    {items.length > 4 ? <More count={items.length - 4} expanded={expanded} toggle={() => setExpanded(!expanded)} /> : null}
  </span>;
}

function Stopwatch({ state }: { state: State }) {
  const ui = useTranslations('interfaceLabels');
  const [base, setBase] = useState(num(state.elapsedBaseMs, -1) >= 0 ? num(state.elapsedBaseMs) : num(state.start_time) * 1000);
  const [running, setRunning] = useState(state.running ?? state.auto_start === true);
  const [startedAt, setStartedAt] = useState<number | null>(running ? Date.now() : null);
  const now = useNow(running, 50);
  const elapsed = base + (running && startedAt != null ? now - startedAt : 0);
  const toggle = () => {
    if (running) { setBase(base + (startedAt != null ? Date.now() - startedAt : 0)); setStartedAt(null); } else setStartedAt(Date.now());
    setRunning(!running);
  };
  return <span className="cortex-gpt-tool">
    <strong className="cortex-gpt-digits">{pad((elapsed / 60000) % 100)}:{pad((elapsed / 1000) % 60)}.{pad((elapsed % 1000) / 10)}</strong>
    <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" onClick={toggle} aria-label={running ? ui('pause') : ui('start')}>{running ? '⏸' : '▶'}</button>
      <button type="button" className="cortex-gpt-control" disabled={!running && base === 0} aria-label={ui('reset')} onClick={() => { setBase(0); setRunning(false); setStartedAt(null); }}>↺</button>
    </span>
  </span>;
}

const clock = (ms: number) => `${Math.trunc(ms / 60000)}:${pad((ms / 1000) % 60)}`;
function Timer({ state }: { state: State }) {
  const ui = useTranslations('interfaceLabels');
  const initial = num(state.initialMs, -1) >= 0 ? num(state.initialMs) : num(state.start_time) * 1000;
  const [left, setLeft] = useState(num(state.remainingMs, -1) >= 0 ? num(state.remainingMs) : num(state.start_time) * 1000);
  const [running, setRunning] = useState(state.running ?? state.auto_start === true);
  const [complete, setComplete] = useState(state.complete === true);
  const [startedAt, setStartedAt] = useState<number | null>(running ? Date.now() : null);
  const now = useNow(running && !complete && left > 0, 250);
  const remaining = running && startedAt != null ? Math.max(0, left - (now - startedAt)) : left;
  useEffect(() => {
    if (running && left > 0 && remaining <= 0) { setLeft(0); setRunning(false); setComplete(true); setStartedAt(null); }
  }, [running, left, remaining]);
  return <span className="cortex-gpt-tool" data-result={complete ? 'right' : undefined}>
    <strong className="cortex-gpt-digits">{complete ? str(state.done_label, 'Done') : clock(remaining)}</strong>
    <span className="cortex-gpt-study-row">
      {!complete ? <button type="button" className="cortex-gpt-control" aria-label={running ? ui('pause') : ui('start')} onClick={() => { setLeft(remaining); setStartedAt(running ? null : Date.now()); setRunning(!running); }}>{running ? '⏸' : '▶'}</button> : null}
      <button type="button" className="cortex-gpt-control" aria-label={ui('reset')} disabled={initial === remaining} onClick={() => { setLeft(initial); setRunning(false); setComplete(false); setStartedAt(null); }}>↺</button>
    </span>
  </span>;
}

function Clock({ state }: { state: State }) {
  const live = state.fixed_tick == null;
  const now = useNow(live);
  const local = Math.floor(((state.fixed_tick ?? now) + num(state.tz_offset_minutes) * 60000) / 1000);
  const second = ((local % 60) + 60) % 60;
  const minute = ((Math.floor(local / 60) % 60) + 60) % 60;
  const hour = ((Math.floor(local / 3600) % 24) + 24) % 24;
  const twenty4 = state.time_format === '24h';
  const label = `${twenty4 ? pad(hour) : String(hour % 12 || 12)}:${pad(minute)}${twenty4 ? '' : hour < 12 ? ' AM' : ' PM'}`;
  const hand = (angle: number, length: number) => <line x1="47.5" y1="47.5" x2={47.5 + length * Math.sin(angle * Math.PI / 180)} y2={47.5 - length * Math.cos(angle * Math.PI / 180)} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />;
  return <span className="cortex-gpt-tool">
    <span className="cortex-gpt-study">
      <strong className="cortex-gpt-digits">{label}</strong>
      <small>{str(state.location)}</small>
      {live && state.relative_offset_label ? <small>{str(state.relative_offset_label)}</small> : null}
    </span>
    <svg viewBox="0 0 95 95" width="95" height="95" aria-hidden="true">
      <circle cx="47.5" cy="47.5" r="45" fill="none" stroke="currentColor" strokeOpacity=".35" />
      {hand(hour % 12 * 30 + minute * .5, 22)}{hand(minute * 6 + second * .1, 32)}
    </svg>
  </span>;
}

function CopyWords({ state }: { state: State }) {
  const [expanded, setExpanded] = useState(false);
  const words = list(state.words);
  return <span className="cortex-gpt-study">
    {(expanded ? words : words.slice(0, 2)).map((item, at) => <span key={at} className="cortex-gpt-study-row">
      <span className="cortex-gpt-study"><strong>{str(item.value)}</strong><small>{str(item.description)}</small></span>
      <button type="button" className="cortex-gpt-control" onClick={() => navigator.clipboard?.writeText(str(item.value)).catch(() => {})}>{str(state.copy_label, 'Copy')}</button>
    </span>)}
    {words.length > 2 ? <More count={words.length - 2} expanded={expanded} toggle={() => setExpanded(!expanded)} /> : null}
  </span>;
}

/** Tabs that only mark which is active; a tab's follow-up question is ChatGPT's own turn and is not sent from here. */
function TabGroup({ state }: { state: State }) {
  const tabs = list(state.tabs);
  const [active, setActive] = useState<string | undefined>(state.active_tab_id);
  return <span className="cortex-gpt-study-row" role="tablist">
    {tabs.map((tab, at) => <button type="button" role="tab" key={at} className="cortex-gpt-control cortex-gpt-chip" aria-selected={active === tab.label} aria-pressed={active === tab.label} onClick={() => setActive(tab.label)}>{str(tab.label)}</button>)}
  </span>;
}
function TabbedSection({ state }: { state: State }) {
  const tabs = list(state.tabs);
  const [index, setIndex] = useState(num(state.active_index));
  const tab = tabs[index];
  return <span className="cortex-gpt-study">
    <span className="cortex-gpt-study-row" role="tablist">{tabs.map((item, at) => <button type="button" role="tab" key={at} className="cortex-gpt-control cortex-gpt-chip" aria-selected={at === index} aria-pressed={at === index} onClick={() => setIndex(at)}>{str(item.label)}</button>)}</span>
    {tab ? <><strong>{str(tab.title)}</strong><span style={{ whiteSpace: 'pre-wrap' }}>{str(tab.content)}</span></> : null}
  </span>;
}

function MultipleChoice({ state }: { state: State }) {
  const [picked, setPicked] = useState<string | undefined>(state.selected_value);
  const key = state.correct_value as string | undefined;
  return <span className="cortex-gpt-study-answers">
    {list(state.options).map(option => {
      const result = picked === option.value && key ? (key === option.value ? 'right' : 'wrong') : undefined;
      return <button type="button" key={option.value} className="cortex-gpt-choice" data-result={result} aria-pressed={picked === option.value} onClick={() => setPicked(option.value)}>
        <span><span>{str(option.label, String(option.value))}</span>{result && option.description ? <small>{str(option.description)}</small> : null}</span>
      </button>;
    })}
    {picked && key && picked !== key && state.hint_text ? <small>{str(state.hint_text)}</small> : null}
  </span>;
}

function WordCard({ state }: { state: State }) {
  const pairs = list(state.translationPairs);
  return <span className="cortex-gpt-study">
    <strong>{str(state.spelling?.headword)}</strong>
    <small>{[str(state.ipa), str(state.partOfSpeech)].filter(Boolean).join(' · ')}</small>
    {list(state.spelling?.alt).length ? <small>{list(state.spelling.alt).join(' · ')}</small> : null}
    {pairs.map((pair, at) => <span key={at} className="cortex-gpt-study-row"><small>{str(state.langFrom)} → {str(pair.langTo)}</small>{list(pair.terms).map((term, index) => <span key={index} className="cortex-gpt-chip">{String(term)}</span>)}</span>)}
    {list(state.forms).length ? <span className="cortex-gpt-study-row">{list(state.forms).map((form, at) => <span key={at} className="cortex-gpt-study"><small>{str(form.label)}</small>{str(form.value)}</span>)}</span> : null}
    {list(state.examples).map((example, at) => <span key={at}>{str(example.sentence)}{example.form ? <small> · {str(example.form)}</small> : null}</span>)}
    {state.mnemonic ? <small>{str(state.mnemonic)}</small> : null}
  </span>;
}

/** Linear unit conversion with ChatGPT's own slope/intercept coefficients. */
function UnitConverter({ state }: { state: State }) {
  const category = state.categories_map?.[state.category];
  const coefficients = state.conversion_coefficients as Record<string, { slope: number; intercept: number }> | undefined;
  const units: string[] = list(category?.options_list);
  const editable = !!coefficients && units.length > 0 && units.every(unit => coefficients[unit]);
  const [side, setSide] = useState({ top_unit: str(state.top_unit), bottom_unit: str(state.bottom_unit), top_amount: num(state.top_amount), bottom_amount: num(state.bottom_amount) });
  const [draft, setDraft] = useState<{ side: 'top' | 'bottom'; text: string } | null>(null);
  const convert = (amount: number, from: string, to: string) => {
    if (from === to || !coefficients) return amount;
    const a = coefficients[from], b = coefficients[to];
    return ((amount + a.intercept / a.slope) * a.slope - b.intercept) / b.slope;
  };
  const show = (amount: number) => String(Math.round(amount * 1e7) / 1e7);
  const change = (which: 'top' | 'bottom', text: string) => {
    if (!editable || !/^[+-]?(\d+(\.\d*)?|\.\d+|\.?)$/.test(text)) return;
    const other = which === 'top' ? 'bottom' : 'top';
    setDraft({ side: which, text });
    const amount = Number(text);
    if (text !== '' && Number.isFinite(amount) && /\d$/.test(text)) setSide({ ...side, [`${which}_amount`]: amount, [`${other}_amount`]: convert(amount, side[`${which}_unit`], side[`${other}_unit`]) });
  };
  const unit = (which: 'top' | 'bottom', next: string) => {
    const other = which === 'top' ? 'bottom' : 'top';
    setDraft(null);
    setSide({ ...side, [`${which}_unit`]: next, [`${which}_amount`]: convert(side[`${other}_amount`], side[`${other}_unit`], next) });
  };
  return <span className="cortex-gpt-study">
    {(['top', 'bottom'] as const).map(which => <span key={which} className="cortex-gpt-study-row">
      <input className="cortex-gpt-control" value={draft?.side === which ? draft.text : show(side[`${which}_amount`])} disabled={!editable} inputMode="decimal" onChange={event => change(which, event.target.value)} aria-label={which} />
      <select className="cortex-gpt-control" value={side[`${which}_unit`]} disabled={!editable} onChange={event => unit(which, event.target.value)}>
        {units.map(name => <option key={name} value={name}>{str(category.options_names?.[name], name)}</option>)}
      </select>
    </span>)}
  </span>;
}

/** Two linked amounts at ChatGPT's resolved exchange rate; editing either side converts the other. */
function Currency({ state }: { state: State }) {
  const rate = num(state.exchange_rate);
  const money = (value: number, code: string) => {
    if (!Number.isFinite(value)) return '';
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, currencyDisplay: 'code' }).format(value).replace(code, '').trim(); } catch { return String(value); }
  };
  const converted = (value: number, by: number) => { const out = value * by; const abs = Math.abs(out); const digits = abs >= 1 ? 2 : abs >= .01 ? 4 : abs >= 1e-6 ? 6 : null; return digits == null ? out : Math.round(out * 10 ** digits) / 10 ** digits; };
  const [amount, setAmount] = useState(num(state.base_amount));
  const [text, setText] = useState<{ side: 'from' | 'to'; value: string } | null>(null);
  const edit = (side: 'from' | 'to', value: string) => {
    setText({ side, value });
    const parsed = Number(value.replace(/[,\s]/g, ''));
    if (value.trim() === '' || !Number.isFinite(parsed)) return;
    if (side === 'from') setAmount(parsed); else if (rate > 0) setAmount(parsed / rate);
  };
  const shown = (side: 'from' | 'to') => text?.side === side ? text.value : side === 'from' ? money(amount, str(state.from_currency)) : money(converted(amount, rate), str(state.to_currency));
  return <span className="cortex-gpt-study">
    {(['from', 'to'] as const).map(side => <span key={side} className="cortex-gpt-study-row">
      <input className="cortex-gpt-control" inputMode="decimal" value={shown(side)} onChange={event => edit(side, event.target.value)} aria-label={str(state[`${side}_currency`])} onBlur={() => setText(null)} />
      <strong>{str(state[`${side}_currency`])}</strong>
    </span>)}
    {state.footer_label ? <small>{str(state.footer_label)}</small> : null}
  </span>;
}

/** A course or study plan: the goal, then each lesson or step with its status. */
function Course({ state }: { state: State }) {
  const rows = list(state.lessons ?? state.steps);
  const labels = state.status_labels || {};
  const done = rows.filter(row => row.status === 'completed').length;
  return <span className="cortex-gpt-study">
    {state.goal_label ? <small>{str(state.goal_label)}</small> : null}
    {state.title ? <strong>{str(state.title)}</strong> : null}
    <small>{str(state.completed_count_label, `${done} / ${rows.length}`)}</small>
    {rows.map((row, at) => <span key={str(row.id, String(at))} className="cortex-gpt-check" data-result={row.status === 'completed' ? 'right' : undefined}>
      <b>{row.status === 'completed' ? '✓' : at + 1}</b><span>{str(row.title)}{row.status && row.status !== 'completed' ? <small> · {str(labels[row.status], str(row.status))}</small> : null}</span>
    </span>)}
  </span>;
}

/** Current temperature, then each day with its high and low; the °C / °F switch uses ChatGPT's own labels. */
function Weather({ state }: { state: State }) {
  const forecast = state.forecast || {};
  const [unit, setUnit] = useState<'C' | 'F'>(state.unit === 'C' || state.initial_unit === 'C' ? 'C' : state.unit === 'F' || state.initial_unit === 'F' ? 'F' : 'C');
  const label = (temp: State | undefined) => temp ? str(unit === 'F' ? temp.label_f : temp.label_c) : '';
  const days = list(forecast.daily);
  const focus = days.find(day => day.date_key === state.focus_date) ?? days[0];
  const now = forecast.current?.temperature ?? list(forecast.hourly)[0]?.temperature ?? focus?.high;
  return <span className="cortex-gpt-study">
    <span className="cortex-gpt-study-row"><strong>{str(forecast.location_label)}</strong>
      <button type="button" className="cortex-gpt-control" aria-pressed={unit === 'C'} onClick={() => setUnit('C')}>°C</button>
      <button type="button" className="cortex-gpt-control" aria-pressed={unit === 'F'} onClick={() => setUnit('F')}>°F</button>
    </span>
    <strong className="cortex-gpt-digits">{label(now)}</strong>
    {forecast.current?.description ? <small>{str(forecast.current.description)}</small> : null}
    {days.map((day, at) => <span key={str(day.date_key, String(at))} className="cortex-gpt-study-row">
      <span>{str(day.label)}</span><small>{str(day.description)}</small><strong>{label(day.high)} / {label(day.low)}</strong>
    </span>)}
    {list(forecast.hourly).length ? <span className="cortex-gpt-row">{list(forecast.hourly).slice(0, 12).map((hour, at) => <span key={at} className="cortex-gpt-study"><small>{str(hour.label)}</small>{label(hour.temperature)}</span>)}</span> : null}
  </span>;
}

/** Price, change, range switch and the price line for the chosen range. */
function Stock({ state }: { state: State }) {
  const configs: Record<string, State> = state.timeframe_configs || {};
  const order: string[] = list(state.timeframe_order).length ? list(state.timeframe_order) : Object.keys(configs);
  const [range, setRange] = useState<string>(configs[state.default_range] ? state.default_range : order[0]);
  const config = configs[range];
  const summary = config?.summary ?? state.fallback_summary ?? {};
  const chart = config?.chart;
  const xKey = typeof chart?.xAxis === 'string' ? chart.xAxis : str(chart?.xAxis?.dataKey, 'timestamp');
  const series = list(chart?.series).map((item: State) => ({ dataKey: item.dataKey ?? item.key, label: item.label ?? item.name }));
  const up = !/^[-−]/.test(str(summary.price_change_text).trim());
  return <span className="cortex-gpt-study">
    <small>{str(state.asset_display_name)}</small>
    <strong className="cortex-gpt-digits">{str(state.current_price_text)}</strong>
    <span className="cortex-gpt-study-row" data-result={summary.price_change_text ? (up ? 'right' : 'wrong') : undefined}>
      <strong>{str(summary.price_change_text)}</strong><small>{str(summary.trade_date_text)}</small>
    </span>
    {state.after_hours?.price_text ? <small>{str(state.after_hours.label)} {str(state.after_hours.price_text)} {str(state.after_hours.change_text)}</small> : null}
    {order.length > 1 ? <span className="cortex-gpt-study-row">{order.map(key => <button type="button" key={key} className="cortex-gpt-control cortex-gpt-chip" aria-pressed={key === range} onClick={() => setRange(key)}>{str(configs[key]?.label, key)}</button>)}</span> : null}
    {chart && series.length ? <ChatGptChart content={{ chartType: list(chart.series)[0]?.type === 'area' ? 'area' : 'line', xKey, series, data: list(chart.data).map((row: State) => typeof row?.formatted === 'string' ? { ...row, [xKey]: row.formatted } : row) }} /> : state.labels?.no_chart_data ? <small>{str(state.labels.no_chart_data)}</small> : null}
  </span>;
}

const TOOLS: Record<string, (props: { state: State }) => React.ReactNode> = {
  ChecklistWidget: Checklist, DigitalStopwatchWidget: Stopwatch, DigitalTimerWidget: Timer, ClockWidget: Clock, CopyWordsWidget: CopyWords,
  TabGroup, TabbedSectionWidget: TabbedSection, MultipleChoiceBlockV2: MultipleChoice, WordCardWidget: WordCard,
  WeatherWidgetV3WithSource: Weather, WeatherWidgetWithSource: Weather, StockChart: Stock, LearningCourse: Course, LearningCourseView: Course, LearningPlanSummary: Course, CurrencyConverterWidgetWithSource: Currency, CurrencyConverterV2WidgetWithSource: Currency, UnitConverter, UnitConverterWidget: UnitConverter, UnitConverterV2Widget: UnitConverter,
};

const ready = (name: string, state: State): boolean => {
  switch (name) {
    case 'ChecklistWidget': return list(state.sections).length > 0;
    case 'DigitalStopwatchWidget': case 'DigitalTimerWidget': return 'start_time' in state || 'elapsedBaseMs' in state || 'remainingMs' in state;
    case 'ClockWidget': return 'tz_offset_minutes' in state;
    case 'CopyWordsWidget': return list(state.words).length > 0;
    case 'TabGroup': case 'TabbedSectionWidget': return list(state.tabs).length > 0;
    case 'MultipleChoiceBlockV2': return list(state.options).length > 0;
    case 'CurrencyConverterWidgetWithSource': case 'CurrencyConverterV2WidgetWithSource': return 'exchange_rate' in state && 'from_currency' in state;
    case 'LearningCourse': case 'LearningCourseView': case 'LearningPlanSummary': return list(state.lessons ?? state.steps).length > 0;
    case 'WeatherWidgetV3WithSource': case 'WeatherWidgetWithSource': return list(state.forecast?.daily).length > 0;
    case 'StockChart': return !!state.timeframe_configs && Object.keys(state.timeframe_configs).length > 0;
    case 'WordCardWidget': return !!state.spelling?.headword;
    default: return !!state.categories_map?.[state.category];
  }
};

/** True when ChatGPT resolved this widget's state, so it can be drawn and run here. */
export const isTool = (name: string, data: unknown): boolean => !!TOOLS[name] && !!data && typeof data === 'object' && ready(name, data as State);

export default function ChatGptTools({ name, data }: { name: string; data: unknown }) {
  const Tool = TOOLS[name];
  return <Tool state={data as State} />;
}
