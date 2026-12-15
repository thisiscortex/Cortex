import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslations, useLocale } from 'next-intl';
import type { MessageSchedule, NativeAutomationTask } from '@/lib/types';
import type { NativeAutomationTarget } from '../types';
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  LoaderCircle,
  PauseCircle,
  Play,
  Trash2,
  X,
} from 'lucide-react';

const WEEKDAYS = [
  { code: 'MO', label: 'Mon' }, { code: 'TU', label: 'Tue' }, { code: 'WE', label: 'Wed' },
  { code: 'TH', label: 'Thu' }, { code: 'FR', label: 'Fri' }, { code: 'SA', label: 'Sat' },
  { code: 'SU', label: 'Sun' },
];
const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatTime(hour: number, minute: number, upper = false): string {
  const ampm = hour < 12 ? 'am' : 'pm';
  const h = hour % 12 || 12;
  const s = `${h}:${pad2(minute)} ${ampm}`;
  return upper ? s.toUpperCase() : s;
}

function todayPlusDaysISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const TIME_OPTIONS = Array.from({ length: 96 }, (_, i) => {
  const h = Math.floor(i / 4);
  const m = (i % 4) * 15;
  return { value: `${pad2(h)}:${pad2(m)}`, label: formatTime(h, m, true) };
});

const TIME_OPTIONS_24H = TIME_OPTIONS.map(({ value }) => ({ value, label: value }));

function rruleFields(ical: string): Record<string, string> {
  const rrule = /RRULE:([^\n]+)/.exec(ical)?.[1] || '';
  return Object.fromEntries(
    rrule.split(';').filter(Boolean).map((kv) => {
      const [k, v] = kv.split('=');
      return [k.trim().toUpperCase(), (v || '').trim()];
    }),
  ) as Record<string, string>;
}

function clampInt(value: string | undefined, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

type SchedRepeat = 'HOURLY' | 'DAILY' | 'WEEKDAYS' | 'WEEKLY' | 'MONTHLY' | 'CUSTOM';
type SchedFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY';

interface ScheduleForm {
  repeat: SchedRepeat;
  customFreq: SchedFreq;
  interval: number;
  hour: number;
  minute: number;
  byDay: string[];
  monthDay: number;
  endMode: 'never' | 'on_date';
  endDate: string;
}

function effectiveFreq(form: ScheduleForm): {
  freq: 'HOURLY' | 'DAILY' | 'WEEKLY' | 'MONTHLY';
  byDay: string[] | null;
  monthDay: number | null;
} {
  const days = form.byDay.length ? form.byDay : ['MO'];
  switch (form.repeat) {
    case 'HOURLY': return { freq: 'HOURLY', byDay: null, monthDay: null };
    case 'DAILY': return { freq: 'DAILY', byDay: null, monthDay: null };
    case 'WEEKDAYS': return { freq: 'WEEKLY', byDay: WEEKDAY_CODES, monthDay: null };
    case 'WEEKLY': return { freq: 'WEEKLY', byDay: days, monthDay: null };
    case 'MONTHLY': return { freq: 'MONTHLY', byDay: null, monthDay: form.monthDay };
    default:
      if (form.customFreq === 'WEEKLY') return { freq: 'WEEKLY', byDay: days, monthDay: null };
      if (form.customFreq === 'MONTHLY') return { freq: 'MONTHLY', byDay: null, monthDay: form.monthDay };
      return { freq: 'DAILY', byDay: null, monthDay: null };
  }
}

function parseScheduleForm(ical: string): ScheduleForm {
  const f = rruleFields(ical);
  const freq = f.FREQ;
  const byDay = f.BYDAY
    ? f.BYDAY.split(',').map((d) => d.trim()).filter((d) => WEEKDAYS.some((w) => w.code === d))
    : ['MO'];
  const isWeekdays = freq === 'WEEKLY' && byDay.length === 5 && WEEKDAY_CODES.every((c) => byDay.includes(c));
  const until = f.UNTIL;
  const hasUntil = !!until && /^\d{8}/.test(until);

  let repeat: SchedRepeat;
  if (hasUntil) repeat = 'CUSTOM';
  else if (freq === 'HOURLY') repeat = 'HOURLY';
  else if (freq === 'DAILY') repeat = 'DAILY';
  else if (freq === 'WEEKLY') repeat = isWeekdays ? 'WEEKDAYS' : 'WEEKLY';
  else if (freq === 'MONTHLY') repeat = 'MONTHLY';
  else repeat = 'DAILY';

  const customFreq: SchedFreq = freq === 'WEEKLY' ? 'WEEKLY' : freq === 'MONTHLY' ? 'MONTHLY' : 'DAILY';

  return {
    repeat,
    customFreq,
    interval: clampInt(f.INTERVAL, 1, 23, 1),
    hour: clampInt(f.BYHOUR, 0, 23, 9),
    minute: clampInt(f.BYMINUTE, 0, 59, 0),
    byDay,
    monthDay: clampInt(f.BYMONTHDAY, 1, 31, 1),
    endMode: hasUntil ? 'on_date' : 'never',
    endDate: hasUntil ? `${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}` : todayPlusDaysISO(30),
  };
}

function buildScheduleIcal(form: ScheduleForm): string {
  const eff = effectiveFreq(form);
  const parts: string[] = [`FREQ=${eff.freq}`];
  if (form.repeat === 'HOURLY' && form.interval > 1) parts.push(`INTERVAL=${form.interval}`);
  if (eff.byDay) parts.push(`BYDAY=${eff.byDay.join(',')}`);
  if (eff.monthDay != null) parts.push(`BYMONTHDAY=${eff.monthDay}`);
  if (eff.freq !== 'HOURLY') {
    parts.push(`BYHOUR=${form.hour}`, `BYMINUTE=${form.minute}`);
    if (eff.freq === 'DAILY') parts.push('BYSECOND=0');
  }
  if (form.repeat === 'CUSTOM' && form.endMode === 'on_date' && form.endDate) {
    parts.push(`UNTIL=${form.endDate.replace(/-/g, '')}T235959Z`);
  }
  return `BEGIN:VEVENT\nRRULE:${parts.join(';')}\nEND:VEVENT`;
}

function sameSchedule(a: string, b: string): boolean {
  return buildScheduleIcal(parseScheduleForm(a)) === buildScheduleIcal(parseScheduleForm(b));
}

type ScheduleLabels = ReturnType<typeof useTranslations<'interfaceLabels'>>;

function dayLabel(code: string, locale: string) {
  const index = WEEKDAYS.findIndex(day => day.code === code);
  return index < 0 ? code : new Date(2024, 0, 1 + index).toLocaleDateString(locale, { weekday: 'short' });
}

function describeScheduleForm(form: ScheduleForm, ui: ScheduleLabels, locale: string): string {
  const eff = effectiveFreq(form);
  const time = locale === 'en' ? formatTime(form.hour, form.minute) : `${pad2(form.hour)}:${pad2(form.minute)}`;
  const dayNames = (arr: string[]) => arr.map((c) => dayLabel(c, locale)).join(', ');

  let base: string;
  switch (eff.freq) {
    case 'HOURLY':
      base = form.interval > 1 ? ui('everyHours', { n: form.interval }) : ui('hourly');
      break;
    case 'WEEKLY':
      base = form.repeat === 'WEEKDAYS'
        ? ui('repeatAt', { repeat: ui('weekdays'), time })
        : ui('weekAt', { days: dayNames(eff.byDay || ['MO']), time });
      break;
    case 'MONTHLY':
      base = ui('monthAt', { day: form.monthDay, time });
      break;
    default:
      base = ui('repeatAt', { repeat: ui('daily'), time });
  }
  if (form.repeat === 'CUSTOM' && form.endMode === 'on_date' && form.endDate) {
    const d = new Date(`${form.endDate}T00:00:00`);
    base = ui('repeatUntil', { repeat: base, date: d.toLocaleDateString(locale, { month: 'short', day: 'numeric' }) });
  }
  return base;
}

export function describeSchedule(ical: string, ui: ScheduleLabels, locale: string): string {
  const rrule = /RRULE:([^\n]+)/.exec(ical)?.[1];
  if (!rrule) return ical.trim() ? ical.trim().split('\n')[0] : ui('scheduled');
  return describeScheduleForm(parseScheduleForm(ical), ui, locale);
}

function SchedPopover({ anchorRef, onClose, children }: {
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    const r = anchor.getBoundingClientRect();
    const margin = 6;
    const spaceBelow = window.innerHeight - r.bottom;
    const openUp = spaceBelow < 320 && r.top > spaceBelow;
    const s: CSSProperties = {
      position: 'fixed',
      zIndex: 300,
      right: Math.max(8, window.innerWidth - r.right),
      maxHeight: (openUp ? r.top : spaceBelow) - margin - 8,
    };
    if (openUp) s.bottom = window.innerHeight - r.top + margin;
    else s.top = r.bottom + margin;
    setStyle(s);
  }, [anchorRef]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (popRef.current?.contains(e.target as Node)) return;
      if (anchorRef.current?.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchorRef, onClose]);

  if (!style) return null;
  return createPortal(<div ref={popRef} style={style}>{children}</div>, document.body);
}

function SchedSelect({ value, options, onChange, scrollToSelected }: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  scrollToSelected?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !scrollToSelected) return;
    const id = requestAnimationFrame(() => {
      const sel = menuRef.current?.querySelector('.sched-menu-item.selected') as HTMLElement | null;
      sel?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(id);
  }, [open, scrollToSelected]);

  const current = options.find((o) => o.value === value);
  return (
    <div className="sched-select">
      <button ref={btnRef} type="button" className="sched-select-btn" onClick={() => setOpen((o) => !o)}>
        <span>{current?.label ?? value}</span>
        <ChevronDown size={14} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {open ? (
        <SchedPopover anchorRef={btnRef} onClose={() => setOpen(false)}>
          <div className="sched-menu" ref={menuRef} role="listbox">
            {options.map((o) => (
              <button
                type="button"
                key={o.value}
                className={`sched-menu-item${o.value === value ? ' selected' : ''}`}
                onClick={() => { onChange(o.value); setOpen(false); }}
                role="option"
                aria-selected={o.value === value}
              >
                <span>{o.label}</span>
                {o.value === value ? <Check size={14} strokeWidth={2.4} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>
        </SchedPopover>
      ) : null}
    </div>
  );
}

function SchedCalendar({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const t = useTranslations('chat');
  const locale = useLocale();
  const selected = value ? new Date(`${value}T00:00:00`) : new Date();
  const [view, setView] = useState(() => new Date(selected.getFullYear(), selected.getMonth(), 1));
  const year = view.getFullYear();
  const month = view.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDow; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);

  return (
    <div className="sched-cal">
      <div className="sched-cal-head">
        <span>{view.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</span>
        <div className="sched-cal-nav">
          <button type="button" onClick={() => setView(new Date(year, month - 1, 1))} aria-label={t('previousMonth')}>
            <ChevronLeft size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setView(new Date(year, month + 1, 1))} aria-label={t('nextMonth')}>
            <ChevronRight size={15} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="sched-cal-grid">
        {Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + i).toLocaleDateString(locale, { weekday: 'narrow' })).map((d, i) => (
          <div key={`dow-${i}`} className="sched-cal-dow">{d}</div>
        ))}
        {cells.map((d, i) => {
          if (d == null) return <div key={`pad-${i}`} />;
          const iso = `${year}-${pad2(month + 1)}-${pad2(d)}`;
          return (
            <button
              type="button"
              key={iso}
              className={`sched-cal-day${iso === value ? ' selected' : ''}`}
              onClick={() => onChange(iso)}
            >
              {d}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SchedDateField({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);

  const t = useTranslations('chat');
  const locale = useLocale();
  const label = value
    ? new Date(`${value}T00:00:00`).toLocaleDateString(locale, { month: 'short', day: 'numeric' })
    : t('pickDate');
  return (
    <div className="sched-select">
      <button ref={btnRef} type="button" className="sched-select-btn" onClick={() => setOpen((o) => !o)}>
        <span>{label}</span>
        <ChevronDown size={14} strokeWidth={2.2} aria-hidden="true" />
      </button>
      {open ? (
        <SchedPopover anchorRef={btnRef} onClose={() => setOpen(false)}>
          <div className="sched-menu sched-menu-cal">
            <SchedCalendar value={value} onChange={(iso) => { onChange(iso); setOpen(false); }} />
          </div>
        </SchedPopover>
      ) : null}
    </div>
  );
}

interface ScheduleState {
  isEnabled: boolean;
  ical: string;
  nextRunTime: string | null;
  lastRunTime: string | null;
}

export function NativeAutomationButton({ target }: { target: NativeAutomationTarget }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const locale = useLocale();

  const api = window.claudeSessions?.automations;
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<NativeAutomationTask[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(target.title || 'Scheduled task');
  const [prompt, setPrompt] = useState('');
  const [form, setForm] = useState<ScheduleForm>(() => parseScheduleForm('BEGIN:VEVENT\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0;BYSECOND=0\nEND:VEVENT'));

  useEffect(() => {
    setOpen(false);
    setTasks([]);
    setTitle(target.title || 'Scheduled task');
    setPrompt('');
    setError(null);
  }, [target.provider, target.sessionId]);

  const load = async () => {
    if (!api?.list) return;
    setLoading(true);
    try {
      setTasks(await api.list({ provider: target.provider, sessionId: target.sessionId }));
      setError(null);
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Could not load scheduled tasks');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void load();
    return api?.onChanged?.(() => void load());
  }, [open, target.provider, target.sessionId]);

  const create = async () => {
    if (!api?.create || !prompt.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await api.create({
        ...target,
        title: title.trim() || ui('scheduledTask'),
        prompt: prompt.trim(),
        schedule: buildScheduleIcal(form),
      });
      setPrompt('');
      await load();
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Could not create scheduled task');
    } finally {
      setSaving(false);
    }
  };

  const timeValue = `${pad2(form.hour)}:${pad2(form.minute)}`;
  const patchForm = (patch: Partial<ScheduleForm>) => setForm((current) => ({ ...current, ...patch }));
  const createWeekly = form.repeat === 'WEEKLY';
  const createMonthly = form.repeat === 'MONTHLY';
  return (
    <>
      <button
        type="button"
        className={`browser-quick-btn${open ? ' active' : ''}`}
        onClick={() => setOpen(true)}
        aria-label={t('manageScheduledTurns')}
        title={t('scheduledTurns')}
      >
        <CalendarClock className="quick-icon" size={17} strokeWidth={2.3} aria-hidden="true" />
      </button>
      {open ? createPortal(
        <div className="schedule-overlay" onClick={() => setOpen(false)}>
          <div className="schedule-sheet native-schedule-manager" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true">
            <header className="schedule-sheet-head">
              <div className="schedule-sheet-heading">
                <div className="schedule-sheet-summary">{t('nativeScheduledTurns')}</div>
                <div className="schedule-sheet-title"><CalendarClock size={17} aria-hidden="true" />{target.title}</div>
              </div>
              <button type="button" className="schedule-icon-btn" onClick={() => setOpen(false)} aria-label={t('close')}><X size={18} /></button>
            </header>
            <div className="schedule-sheet-body">
              <section className="schedule-section">
                <div className="schedule-section-label">{t('newScheduledTurn')}</div>
                <input className="schedule-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t('taskTitle')} />
                <textarea className="schedule-input native-schedule-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={t('promptToSendTo')} rows={4} />
                <div className="sched-group">
                  <div className="sched-row">
                    <span className="sched-row-label">{t('repeat')}</span>
                    <SchedSelect
                      value={form.repeat}
                      onChange={(value) => patchForm({ repeat: value as SchedRepeat })}
                      options={[
                        { value: 'HOURLY', label: ui('hourly') },
                        { value: 'DAILY', label: ui('daily') },
                        { value: 'WEEKDAYS', label: ui('weekdays') },
                        { value: 'WEEKLY', label: ui('weekly') },
                        { value: 'MONTHLY', label: ui('monthly') },
                      ]}
                    />
                  </div>
                  {form.repeat === 'HOURLY' ? (
                    <div className="sched-row">
                      <span className="sched-row-label">{t('every')}</span>
                      <SchedSelect
                        value={String(form.interval)}
                        onChange={(value) => patchForm({ interval: clampInt(value, 1, 23, 1) })}
                        options={Array.from({ length: 23 }, (_, index) => index + 1).map((value) => ({
                          value: String(value), label: ui('intervalHours', { value: value }),
                        }))}
                      />
                    </div>
                  ) : null}
                  {createMonthly ? (
                    <div className="sched-row">
                      <span className="sched-row-label">{t('dayOfMonth')}</span>
                      <SchedSelect
                        value={String(form.monthDay)}
                        onChange={(value) => patchForm({ monthDay: clampInt(value, 1, 31, 1) })}
                        options={Array.from({ length: 31 }, (_, index) => index + 1).map((value) => ({ value: String(value), label: String(value) }))}
                      />
                    </div>
                  ) : null}
                  {form.repeat !== 'HOURLY' ? (
                    <div className="sched-row">
                      <span className="sched-row-label">{t('time')}</span>
                      <SchedSelect
                        value={timeValue}
                        options={locale === 'en' ? TIME_OPTIONS : TIME_OPTIONS_24H}
                        scrollToSelected
                        onChange={(value) => {
                          const [hour, minute] = value.split(':').map(Number);
                          patchForm({ hour, minute });
                        }}
                      />
                    </div>
                  ) : null}
                  {createWeekly ? (
                    <div className="sched-row sched-row-col">
                      <span className="sched-row-label">{t('onDays')}</span>
                      <div className="schedule-days">
                        {WEEKDAYS.map((weekday) => (
                          <button
                            type="button"
                            key={weekday.code}
                            className={`schedule-day${form.byDay.includes(weekday.code) ? ' on' : ''}`}
                            onClick={() => patchForm({
                              byDay: form.byDay.includes(weekday.code)
                                ? form.byDay.filter((code) => code !== weekday.code)
                                : [...form.byDay, weekday.code],
                            })}
                          >
                            {dayLabel(weekday.code, locale)}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
                <button type="button" className="schedule-btn primary" onClick={create} disabled={!prompt.trim() || saving}>
                  {saving ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <CalendarClock size={14} aria-hidden="true" />}
                  {t('createSchedule')}
                </button>
              </section>
              <section className="schedule-section">
                <div className="schedule-section-label">{t('thisSession')}</div>
                {loading && !tasks.length ? <div className="schedule-meta">{t('loading')}</div> : null}
                {!loading && !tasks.length ? <div className="schedule-meta">{t('noScheduledTurnsYet')}</div> : null}
                <div className="native-schedule-list">
                  {tasks.map((task) => (
                    <div key={task.id} className="native-schedule-item">
                      <ScheduleCard schedule={task} onRemoved={() => void load()} />
                      <div className="schedule-meta">{describeSchedule(task.schedule, ui, locale)}{task.lastError ? ' · ' + ui('taskError', { error: task.lastError }) : ''}</div>
                    </div>
                  ))}
                </div>
              </section>
              {error ? <div className="schedule-error" role="alert">{error}</div> : null}
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}

export function ScheduleCard({ schedule, onRemoved }: { schedule: MessageSchedule; onRemoved?: () => void }) {
  const ui = useTranslations('interfaceLabels');
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ScheduleState>({
    isEnabled: schedule.isEnabled,
    ical: schedule.schedule,
    nextRunTime: schedule.nextRunTime ?? null,
    lastRunTime: schedule.lastRunTime ?? null,
  });
  useEffect(() => {
    setState({
      isEnabled: schedule.isEnabled,
      ical: schedule.schedule,
      nextRunTime: schedule.nextRunTime ?? null,
      lastRunTime: schedule.lastRunTime ?? null,
    });
  }, [schedule.isEnabled, schedule.schedule, schedule.nextRunTime, schedule.lastRunTime]);

  return (
    <>
      <button
        type="button"
        className={`schedule-chip${state.isEnabled ? '' : ' paused'}`}
        onClick={() => setOpen(true)}
        aria-label={ui('scheduledTaskValue', { value: schedule.title })}
      >
        <CalendarClock size={14} strokeWidth={2.1} aria-hidden="true" />
        <span className="schedule-chip-state">{state.isEnabled ? ui('scheduled') : ui('paused')}</span>
        <span className="schedule-chip-sep">·</span>
        <span className="schedule-chip-title">{schedule.title}</span>
      </button>
      {open ? (
        <ScheduleModal
          schedule={schedule}
          state={state}
          onState={setState}
          onRemoved={onRemoved}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ScheduleModal({
  schedule,
  state,
  onState,
  onDismiss,
  onRemoved,
}: {
  schedule: MessageSchedule;
  state: ScheduleState;
  onState: (next: ScheduleState) => void;
  onDismiss: () => void;
  onRemoved?: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('chat');
  const locale = useLocale();
  const [form, setForm] = useState<ScheduleForm>(() => parseScheduleForm(state.ical));
  const [busy, setBusy] = useState<null | 'toggle' | 'save'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onDismiss(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onDismiss]);

  const dirty = !sameSchedule(buildScheduleIcal(form), state.ical);
  const patch = (p: Partial<ScheduleForm>) => setForm((prev) => ({ ...prev, ...p }));

  const post = async (payload: Record<string, unknown>) => {
    if (schedule.owner === 'native') {
      const update = window.claudeSessions?.automations?.update;
      if (!update) throw new Error('Native scheduling is available only in the Cortex desktop app');
      return update({ id: schedule.id, ...payload } as {
        id: string;
        isEnabled?: boolean;
        schedule?: string;
        title?: string;
        prompt?: string;
      });
    }
    const res = await fetch('/api/codex/automation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: schedule.id, ...payload }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
    return data;
  };

  const remove = async () => {
    if (busy || schedule.owner !== 'native') return;
    const removeTask = window.claudeSessions?.automations?.remove;
    if (!removeTask) return;
    setBusy('save');
    setError(null);
    try {
      await removeTask(schedule.id);
      onDismiss();
      onRemoved?.();
    } catch (value) {
      setError(value instanceof Error ? value.message : 'Could not delete the task');
      setBusy(null);
    }
  };

  const toggle = async () => {
    if (busy) return;
    const next = !state.isEnabled;
    setBusy('toggle');
    setError(null);
    try {
      await post({ isEnabled: next });
      onState({ ...state, isEnabled: next });
    } catch (e: any) {
      setError(e?.message || 'Could not update the task');
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (busy || !dirty) return;
    setBusy('save');
    setError(null);
    try {
      const data = await post({ schedule: buildScheduleIcal(form) });
      const nextIcal = typeof data?.schedule === 'string' ? data.schedule : buildScheduleIcal(form);
      onState({
        isEnabled: typeof data?.isEnabled === 'boolean' ? data.isEnabled : state.isEnabled,
        ical: nextIcal,
        nextRunTime: typeof data?.nextRunTime === 'string' ? data.nextRunTime : null,
        lastRunTime: typeof data?.lastRunTime === 'string' ? data.lastRunTime : state.lastRunTime,
      });
      setForm(parseScheduleForm(nextIcal));
    } catch (e: any) {
      setError(e?.message || 'Could not save the schedule');
    } finally {
      setBusy(null);
    }
  };

  const timeValue = `${pad2(form.hour)}:${pad2(form.minute)}`;
  const isWeekly = form.repeat === 'WEEKLY' || (form.repeat === 'CUSTOM' && form.customFreq === 'WEEKLY');
  const isMonthly = form.repeat === 'MONTHLY' || (form.repeat === 'CUSTOM' && form.customFreq === 'MONTHLY');
  const toggleDay = (code: string) => patch({
    byDay: form.byDay.includes(code) ? form.byDay.filter((d) => d !== code) : [...form.byDay, code],
  });

  return createPortal(
    <div className="schedule-overlay" onClick={onDismiss}>
      <div className="schedule-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <header className="schedule-sheet-head">
          <div className="schedule-sheet-heading">
            <div className="schedule-sheet-summary">
              {describeScheduleForm(form, ui, locale)}
              {state.isEnabled ? null : <span className="schedule-sheet-paused">{t('paused')}</span>}
            </div>
            <div className="schedule-sheet-title">
              <CalendarClock size={17} strokeWidth={2.2} aria-hidden="true" />
              {schedule.title}
            </div>
          </div>
          <button type="button" className="schedule-icon-btn" onClick={onDismiss} aria-label={t('close')}>
            <X size={18} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </header>

        <div className="schedule-sheet-body">
          {schedule.prompt ? (
            <section className="schedule-section">
              <div className="schedule-section-label">{t('prompt')}</div>
              <div className="schedule-prompt-text">{schedule.prompt}</div>
            </section>
          ) : null}

          <section className="schedule-section">
            <div className="schedule-section-label">{t('frequency')}</div>

            <div className="sched-group">
              <div className="sched-row">
                <span className="sched-row-label">{t('repeat')}</span>
                <SchedSelect
                  value={form.repeat}
                  onChange={(v) => patch({ repeat: v as SchedRepeat })}
                  options={[
                    { value: 'HOURLY', label: ui('hourly') },
                    { value: 'DAILY', label: ui('daily') },
                    { value: 'WEEKDAYS', label: ui('weekdays') },
                    { value: 'WEEKLY', label: ui('weekly') },
                    { value: 'MONTHLY', label: ui('monthly') },
                    { value: 'CUSTOM', label: ui('custom') },
                  ]}
                />
              </div>

              {form.repeat === 'CUSTOM' ? (
                <div className="sched-row">
                  <span className="sched-row-label">{t('frequency')}</span>
                  <SchedSelect
                    value={form.customFreq}
                    onChange={(v) => patch({ customFreq: v as SchedFreq })}
                    options={[
                      { value: 'DAILY', label: ui('daily') },
                      { value: 'WEEKLY', label: ui('weekly') },
                      { value: 'MONTHLY', label: ui('monthly') },
                    ]}
                  />
                </div>
              ) : null}

              {form.repeat === 'HOURLY' ? (
                <div className="sched-row">
                  <span className="sched-row-label">{t('every')}</span>
                  <SchedSelect
                    value={String(form.interval)}
                    onChange={(v) => patch({ interval: clampInt(v, 1, 23, 1) })}
                    options={Array.from({ length: 23 }, (_, i) => i + 1).map((n) => ({
                      value: String(n), label: ui('intervalHours', { value: n }),
                    }))}
                  />
                </div>
              ) : null}

              {isMonthly ? (
                <div className="sched-row">
                  <span className="sched-row-label">{t('dayOfMonth')}</span>
                  <SchedSelect
                    value={String(form.monthDay)}
                    onChange={(v) => patch({ monthDay: clampInt(v, 1, 31, 1) })}
                    options={Array.from({ length: 31 }, (_, i) => i + 1).map((d) => ({
                      value: String(d), label: String(d),
                    }))}
                  />
                </div>
              ) : null}

              {form.repeat !== 'HOURLY' ? (
                <div className="sched-row">
                  <span className="sched-row-label">{t('time')}</span>
                  <SchedSelect
                    value={timeValue}
                    scrollToSelected
                    onChange={(v) => {
                      const [h, m] = v.split(':');
                      patch({ hour: clampInt(h, 0, 23, form.hour), minute: clampInt(m, 0, 59, form.minute) });
                    }}
                    options={locale === 'en' ? TIME_OPTIONS : TIME_OPTIONS_24H}
                  />
                </div>
              ) : null}

              {isWeekly ? (
                <div className="sched-row sched-row-col">
                  <span className="sched-row-label">{t('onDays')}</span>
                  <div className="schedule-days">
                    {WEEKDAYS.map((w) => (
                      <button
                        type="button"
                        key={w.code}
                        className={`schedule-day${form.byDay.includes(w.code) ? ' on' : ''}`}
                        onClick={() => toggleDay(w.code)}
                      >
                        {dayLabel(w.code, locale)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {form.repeat === 'CUSTOM' ? (
              <div className="sched-group">
                <div className="sched-row">
                  <span className="sched-row-label">{t('endRepeat')}</span>
                  <SchedSelect
                    value={form.endMode}
                    onChange={(v) => patch({ endMode: v as 'never' | 'on_date' })}
                    options={[
                      { value: 'never', label: ui('never') },
                      { value: 'on_date', label: ui('onDate') },
                    ]}
                  />
                </div>
                {form.endMode === 'on_date' ? (
                  <div className="sched-row">
                    <span className="sched-row-label">{t('date')}</span>
                    <SchedDateField value={form.endDate} onChange={(iso) => patch({ endDate: iso })} />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="schedule-summary">
              <Clock size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{describeScheduleForm(form, ui, locale)}{schedule.timezone ? ` · ${schedule.timezone}` : ''}</span>
            </div>
          </section>

          <section className="schedule-runs">
            {state.isEnabled && state.nextRunTime ? (
              <div className="schedule-meta">{t('nextRun')} {new Date(state.nextRunTime).toLocaleString()}</div>
            ) : null}
            <div className="schedule-meta">
              {state.lastRunTime ? `Last run: ${new Date(state.lastRunTime).toLocaleString()}` : 'Not run yet'}
            </div>
          </section>

          {error ? <div className="schedule-error" role="alert">{error}</div> : null}
        </div>

        <footer className="schedule-sheet-actions">
          {schedule.owner === 'native' ? (
            <button type="button" className="schedule-btn danger" onClick={remove} disabled={busy !== null}>
              <Trash2 size={14} strokeWidth={2.2} aria-hidden="true" />
              {t('delete')}
            </button>
          ) : null}
          <button type="button" className="schedule-btn" onClick={toggle} disabled={busy !== null}>
            {busy === 'toggle' ? (
              <LoaderCircle size={14} strokeWidth={2.2} className="spin" aria-hidden="true" />
            ) : state.isEnabled ? (
              <PauseCircle size={14} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Play size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
            {state.isEnabled ? ui('pause') : ui('resume')}
          </button>
          <button
            type="button"
            className="schedule-btn primary"
            onClick={save}
            disabled={busy !== null || !dirty}
          >
            {busy === 'save' ? (
              <LoaderCircle size={14} strokeWidth={2.2} className="spin" aria-hidden="true" />
            ) : (
              <Check size={14} strokeWidth={2.2} aria-hidden="true" />
            )}
            {t('saveChanges')}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

export default ScheduleCard;
