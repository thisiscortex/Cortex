'use client';

import { useTranslations } from 'next-intl';
import { describeWidget, hasContent, labelFor, type WidgetModel, type WidgetRow } from '@/lib/chatgpt-markup/widgets';
import MarkdownLink from '../MarkdownLink';
import ChatGptClinical, { isClinical } from './ChatGptClinical';
import ChatGptExercises, { isExercise } from './ChatGptExercises';
import ChatGptCivic, { isCivic } from './ChatGptCivic';
import ChatGptLedger, { isLedger } from './ChatGptLedger';
import ChatGptSports, { isSports } from './ChatGptSports';
import ChatGptStudy, { isStudy } from './ChatGptStudy';
import ChatGptTools, { isTool } from './ChatGptTools';

const Row = ({ row }: { row: WidgetRow }) => <span className="cortex-gpt-widget-row">
  {row.image ? <img src={row.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
  <span>
    {row.url ? <MarkdownLink href={row.url}>{row.title}</MarkdownLink> : <strong>{row.title}</strong>}
    {row.subtitle ? <small>{row.subtitle}</small> : null}
    {row.meta?.length ? <small>{row.meta.join(' · ')}</small> : null}
  </span>
</span>;

/**
 * Any ChatGPT data widget (weather, sports, flights, finance, quizzes, …),
 * drawn from the props the model wrote and the state ChatGPT resolved.
 * What it cannot show, it names, so nothing is silently missing.
 */
export default function ChatGptUnsupported({ name, value, data }: { name: unknown; value: unknown; data?: unknown }) {
  const t = useTranslations('markdown');
  if (isExercise(String(name || ''), data)) return <ChatGptExercises name={String(name)} data={data} />;
  if (isCivic(String(name || ''), data)) return <ChatGptCivic name={String(name)} data={data} />;
  if (isLedger(String(name || ''), data)) return <ChatGptLedger data={data as Record<string, unknown>} />;
  if (isSports(String(name || ''), data)) return <ChatGptSports name={String(name)} data={data} />;
  if (isTool(String(name || ''), data)) return <ChatGptTools name={String(name)} data={data} />;
  if (isStudy(String(name || ''), data)) return <ChatGptStudy name={String(name)} data={data} />;
  if (isClinical(String(name || ''), data)) return <ChatGptClinical name={String(name)} data={data} />;
  const model = describeWidget(String(name || ''), data);
  const label = labelFor(String(name || ''));
  if (!hasContent(model)) {
    return <span className="cortex-gpt-unsupported">
      {typeof value === 'string' && value ? <span>{value}</span> : null}
      <small>{t('chatGptWidget', { name: label })}</small>
    </span>;
  }
  return <ModelView model={model} />;
}

/** One widget model; sections (tabs, groups, days) draw as models of their own, one level inside the other. */
function ModelView({ model, nested = false }: { model: WidgetModel; nested?: boolean }) {
  return <span className="cortex-gpt-widget" data-nested={nested || undefined}>
    {nested && model.title ? null : <small className="cortex-gpt-widget-label">{model.label}</small>}
    {model.image ? <img className="cortex-gpt-widget-image" src={model.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
    {model.title ? model.url ? <MarkdownLink href={model.url}>{model.title}</MarkdownLink> : <strong>{model.title}</strong> : null}
    {model.subtitle ? <span>{model.subtitle}</span> : null}
    {model.facts.length ? <span className="cortex-gpt-widget-facts">
      {model.facts.map(([key, text], index) => <span key={`${key}:${index}`}><small>{key}</small>{text}</span>)}
    </span> : null}
    {model.chips.length ? <span className="cortex-gpt-widget-chips">
      {model.chips.map((chip, index) => <span key={`${chip}:${index}`} className="cortex-gpt-chip">{chip}</span>)}
    </span> : null}
    {model.table ? <table><thead><tr>{model.table.head.map((cell, index) => <th key={index}>{cell}</th>)}</tr></thead>
      <tbody>{model.table.rows.map((cells, row) => <tr key={row}>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody></table> : null}
    {model.rows.map((row, index) => <Row key={`${row.title}:${index}`} row={row} />)}
    {model.sections?.map((section, index) => <ModelView key={`${section.label}:${index}`} model={section} nested />)}
  </span>;
}

/** A reply section that is a small program; ChatGPT runs it, Cortex does not. */
export function ChatGptInteractive() {
  const t = useTranslations('markdown');
  return <span className="cortex-gpt-card"><small>{t('chatGptInteractive')}</small></span>;
}
