'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** ChatGPT's personal-finance widgets (Ledger*): transactions, holdings, spending and recurring payments, drawn from resolved state. */
type State = Record<string, any>;
const str = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const logo = (value: unknown) => typeof value === 'string' && /^https?:\/\//.test(value) ? value : '';
const VIEW_KEYS = ['views', 'month_views', 'time_range_views', 'history_views', 'interval_views'] as const;
const SELECTED = ['selected_month_index', 'selected_time_range_index', 'selected_interval', 'selected_period', 'active_view', 'default_interval'] as const;
const tone = (direction: unknown, color: unknown) => direction === 'up' ? 'right' : direction === 'down' ? 'wrong' : typeof color === 'string' && /green/i.test(color) ? 'right' : typeof color === 'string' && /red/i.test(color) ? 'wrong' : undefined;

/** Amounts follow ChatGPT's own switch: hidden values show the masked label. */
const money = (item: State, hidden: boolean) => str(hidden ? item.masked_amount_label ?? item.amount_label : item.amount_label ?? item.amount_value);

function Transactions({ items, hidden }: { items: State[]; hidden: boolean }) {
  const ui = useTranslations('interfaceLabels');
  const [all, setAll] = useState(false);
  return <span className="cortex-gpt-study">
    {(all ? items : items.slice(0, 8)).map((item, at) => <span key={str(item.id ?? item.transaction_id) || at} className="cortex-gpt-study-row">
      <span>{logo(item.logo_url) ? <img src={logo(item.logo_url)} alt={str(item.logo_alt)} loading="lazy" referrerPolicy="no-referrer" style={{ width: 20, height: 20, borderRadius: 4, marginRight: 6, verticalAlign: 'middle' }} /> : null}
        {str(item.display_name ?? item.merchant_name)}<small> {[item.category_label, item.date_label, item.pending ? item.pending_label ?? 'Pending' : ''].map(str).filter(Boolean).join(' · ')}</small></span>
      <strong data-result={tone(undefined, item.amount_color)}>{money(item, hidden)}</strong>
    </span>)}
    {items.length > 8 ? <button type="button" className="cortex-gpt-control" onClick={() => setAll(!all)}>{all ? ui('showLess') : ui('showValueMore', { value: items.length - 8 })}</button> : null}
  </span>;
}

function Holdings({ items }: { items: State[] }) {
  const ui = useTranslations('interfaceLabels');
  return <table><thead><tr><th>Symbol</th><th>{ui('price')}</th><th>Day</th></tr></thead><tbody>{items.map((item, at) => <tr key={str(item.id) || at}>
    <td><strong>{str(item.ticker)}</strong> <small>{str(item.name)}</small></td><td>{str(item.price_label)}</td>
    <td data-result={tone(item.day_change_percent_direction, item.day_change_percent_color)}>{[item.day_change_value_label, item.day_change_percent_label].map(str).filter(Boolean).join(' ')}</td></tr>)}</tbody></table>;
}

/** A breakdown: label, amount and a bar for its share. */
function Breakdown({ items, hidden }: { items: State[]; hidden: boolean }) {
  return <span className="cortex-gpt-study">{items.map((item, at) => {
    const share = Number(item.filled_pct ?? item.bar_width ?? item.weight);
    return <span key={str(item.id ?? item.primary_category) || at} className="cortex-gpt-study">
      <span className="cortex-gpt-study-row"><span>{str(item.label ?? item.option_label ?? item.primary_category)}</span><strong>{[money(item, hidden) || str(item.amount), item.percent_label ?? item.pct_short_label].map(str).filter(Boolean).join(' · ')}</strong></span>
      {Number.isFinite(share) && share > 0 ? <span style={{ display: 'block', height: 4, borderRadius: 2, background: str(item.color) || 'currentColor', opacity: .6, width: `${Math.min(100, share <= 1 ? share * 100 : share)}%` }} /> : null}
    </span>;
  })}</span>;
}

function Body({ data, hidden }: { data: State; hidden: boolean }) {
  const transactions = list(data.transactions ?? data.recent_transactions ?? data.related_transactions);
  const holdings = list(data.rows).filter(item => item && item.ticker);
  const breakdown = list(data.categories ?? data.top_categories ?? data.segments ?? data.income_sources ?? data.top ?? data.others).filter(item => item && typeof item === 'object');
  const groups = list(data.groups);
  const recurring = list(data.default_recurring_transactions ?? data.monthly_recurring_transactions);
  return <span className="cortex-gpt-study">
    {data.total_value_label ?? data.total_label ?? data.total_paid_label ? <small>{str(data.total_value_label ?? data.total_label ?? data.total_paid_label)}</small> : null}
    {data.total_paid ?? data.estimated_monthly_income_label ? <strong className="cortex-gpt-digits">{str(data.total_paid ?? data.estimated_monthly_income_label)}</strong> : null}
    {data.report_date_label || data.as_of_label ? <small>{str(data.report_date_label ?? data.as_of_label)}</small> : null}
    {holdings.length ? <Holdings items={holdings} /> : null}
    {breakdown.length ? <Breakdown items={breakdown} hidden={hidden} /> : null}
    {groups.map((group, at) => <span key={str(group.id) || at} className="cortex-gpt-study-row"><span>{str(group.label)}</span><strong>{str(group.subtotal_label)}</strong></span>)}
    {transactions.length ? <Transactions items={transactions} hidden={hidden} /> : null}
    {recurring.length ? <Transactions items={recurring} hidden={hidden} /> : null}
    {data.transaction ? <Transactions items={[data.transaction]} hidden={hidden} /> : null}
    {data.empty_state_label && !transactions.length && !holdings.length && !breakdown.length ? <small>{str(data.empty_state_label)}</small> : null}
  </span>;
}

export default function ChatGptLedger({ data }: { data: State }) {
  const hidden = data.sensitive_values_hidden === true;
  const key = VIEW_KEYS.find(name => list(data[name]).length > 0);
  const views = key ? list(data[key]) : [];
  const picked = SELECTED.map(name => data[name]).find(value => value !== undefined);
  const first = typeof picked === 'number' ? picked : Math.max(0, views.findIndex(view => view && (view.option_value === picked || view.id === picked || view.interval === picked)));
  const [index, setIndex] = useState(Math.min(first, Math.max(0, views.length - 1)));
  const view = views[index];
  const title = str(data.title ?? data.label ?? data.entity_title_in_header);
  return <span className="cortex-gpt-study">
    {title ? <strong>{title}</strong> : null}
    {data.subtitle || data.description ? <small>{str(data.subtitle ?? data.description)}</small> : null}
    {views.length > 1 ? <span className="cortex-gpt-study-row" role="tablist">{views.slice(0, 18).map((item, at) => <button type="button" role="tab" key={at} className="cortex-gpt-control cortex-gpt-chip" aria-selected={at === index} aria-pressed={at === index} onClick={() => setIndex(at)}>{str(item?.option_label ?? item?.label ?? item?.option_value ?? item?.interval) || at + 1}</button>)}</span> : null}
    <Body data={view ? { ...data, ...view } : data} hidden={hidden} />
  </span>;
}

/** True when this Ledger widget's state carries something drawn here. */
export const isLedger = (name: string, data: unknown): boolean => {
  if (!name.startsWith('Ledger') || !data || typeof data !== 'object') return false;
  const state = data as State;
  const body = (item: State) => ['transactions', 'recent_transactions', 'rows', 'categories', 'top_categories', 'segments', 'groups', 'transaction', 'default_recurring_transactions', 'monthly_recurring_transactions', 'income_sources', 'top', 'total_value_label', 'total_paid']
    .some(field => item[field] !== undefined && item[field] !== null && !(Array.isArray(item[field]) && !item[field].length));
  return body(state) || VIEW_KEYS.some(key => list(state[key]).some(view => view && typeof view === 'object' && body(view)));
};
