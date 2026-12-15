'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Election results, balance of power, ballot measures, polls and generated images, drawn from resolved state. */
type State = Record<string, any>;
const str = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : '';
const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
const web = (value: unknown) => typeof value === 'string' && /^https?:\/\//.test(value) ? value : '';
const colour = (value: unknown) => typeof value === 'string' && /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i.test(value) ? value : 'currentColor';
const pct = (value: unknown) => { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(100, n <= 1 ? n * 100 : n)) : 0; };

function Bar({ share, color }: { share: unknown; color?: unknown }) {
  return <span style={{ display: 'block', height: 6, borderRadius: 3, background: colour(color), opacity: .75, width: `${pct(share)}%` }} />;
}

function Header({ state }: { state: State }) {
  return <>
    {state.title ? <strong>{str(state.title)}</strong> : null}
    {state.subtitle ? <small>{str(state.subtitle)}</small> : null}
    {state.status_label || state.call_status_label ? <small>{str(state.call_status_label ?? state.status_label)}</small> : null}
  </>;
}
function Footer({ state }: { state: State }) {
  const source = web(state.source_url);
  return <small>{[state.source_name ?? state.source_label, state.retrieved_label ?? state.updated_label_template].map(str).filter(Boolean).join(' · ')}{source ? <> · <a href={source} target="_blank" rel="noreferrer noopener">{source.replace(/^https?:\/\//, '').split('/')[0]}</a></> : null}</small>;
}

/** Candidates ranked with share, votes, call and a bar; the long tail stays behind "more". */
function Election({ state }: { state: State }) {
  const ui = useTranslations('interfaceLabels');
  const candidates = list(state.candidates);
  const [all, setAll] = useState(!!state.expanded);
  const shown = all ? candidates : candidates.filter(item => item.show_when_collapsed !== false).slice(0, 4);
  return <span className="cortex-gpt-study">
    <Header state={state} />
    {shown.map((candidate, at) => <span key={str(candidate.candidate_id) || at} className="cortex-gpt-study">
      <span className="cortex-gpt-study-row"><span><strong>{str(candidate.name)}</strong> <small>{str(candidate.party)}</small> {candidate.call_label ? <small data-result="right">{str(candidate.call_label)}</small> : null}</span>
        <strong>{[candidate.share_label, candidate.votes_label ?? candidate.compact_votes_label].map(str).filter(Boolean).join(' · ')}</strong></span>
      <Bar share={candidate.bar_width} color={candidate.color} />
    </span>)}
    {candidates.length > shown.length || all ? <button type="button" className="cortex-gpt-control" onClick={() => setAll(!all)}>{all ? str(state.less_label) || ui('showLess') : str(state.more_label) || ui('showMore')}</button> : null}
    {list(state.notes).map((note, at) => <small key={at}>{str(note)}</small>)}
    <Footer state={state} />
  </span>;
}

/** Seats won, leading and still needed per chamber. */
function Balance({ state }: { state: State }) {
  return <span className="cortex-gpt-study">
    <Header state={state} />
    {list(state.chambers).map((chamber, at) => <span key={at} className="cortex-gpt-study">
      <strong>{str(chamber.title)}</strong>
      <small>{[chamber.status_label, chamber.majority_label, chamber.progress_label].map(str).filter(Boolean).join(' · ')}</small>
      <span style={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden' }}>{list(chamber.segments).map((segment, index) => <span key={index} style={{ flex: Number(segment.weight ?? segment.count ?? segment.value ?? 1) || 1, background: colour(segment.color) }} />)}</span>
      {list(chamber.rows).map((row, index) => <span key={index} className="cortex-gpt-study-row"><span><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 4, marginRight: 6, background: colour(row.color) }} />{str(row.label ?? row.group)}</span>
        <strong>{[row.won, row.leading, row.holdovers].map(str).filter(Boolean).join(' / ')}</strong></span>)}
      {list(chamber.summary_rows).map((row, index) => <small key={index}>{str(row.label)} {str(row.value)}</small>)}
    </span>)}
    <Footer state={state} />
  </span>;
}

/** A yes/no measure with its options, threshold and outcome. */
function Ballot({ state }: { state: State }) {
  return <span className="cortex-gpt-study">
    <Header state={state} />
    {state.description ? <span>{str(state.description)}</span> : null}
    {state.outcome_label || state.called_outcome ? <strong data-result="right">{str(state.outcome_label ?? state.called_outcome)}</strong> : null}
    {list(state.options).map((option, at) => <span key={at} className="cortex-gpt-study"><span className="cortex-gpt-study-row"><span>{str(option.label ?? option.name)}</span><strong>{[option.share_label, option.votes_label ?? option.compact_votes_label].map(str).filter(Boolean).join(' · ')}</strong></span><Bar share={option.bar_width ?? option.share} color={option.color} /></span>)}
    {state.threshold_label ? <small>{str(state.threshold_label)}</small> : null}
    {list(state.detail_rows).map((row, at) => <span key={at} className="cortex-gpt-study-row"><small>{str(row.label)}</small><small>{str(row.value)}</small></span>)}
    <Footer state={state} />
  </span>;
}

/** Choose an option and see the counts; votes from other people are ChatGPT's own and are not synced. */
function Poll({ state }: { state: State }) {
  const post = state.shared_post ?? state.vote ?? state;
  const options = list(post.options ?? state.options);
  const [picked, setPicked] = useState<number | null>(null);
  const counts = options.map((option, at) => Number(option.vote_count ?? 0) + (picked === at ? 1 : 0));
  const total = counts.reduce((sum, value) => sum + value, 0);
  return <span className="cortex-gpt-study">
    <strong>{str(state.question)}</strong>
    {options.filter(option => str(option.label)).map((option, at) => <button type="button" key={str(option.id) || at} className="cortex-gpt-choice" aria-pressed={picked === at} onClick={() => setPicked(at)}>
      <span><span>{str(option.label)}</span>{picked !== null ? <small>{counts[at]} · {total ? Math.round(counts[at] / total * 100) : 0}%</small> : null}</span>
    </button>)}
    {state.allow_multiple_votes_label && state.allow_multiple_votes ? <small>{str(state.allow_multiple_votes_label)}</small> : null}
  </span>;
}

function GeneratedImage({ state }: { state: State }) {
  const src = web(state.url);
  return src ? <img className="cortex-gpt-widget-image" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <small>{str(state.error) || str(state.status)}</small>;
}

const CIVIC: Record<string, (props: { state: State }) => React.ReactNode> = {
  ElectionResults: Election, UsElectionResults: Election, UsBalanceOfPower: Balance, UsBallotMeasureResults: Ballot, CreateInteractivePoll: Poll, ImageGenWidget: GeneratedImage,
};

export const isCivic = (name: string, data: unknown): boolean => {
  const state = data as State | undefined;
  if (!CIVIC[name] || !state || typeof state !== 'object') return false;
  if (name === 'UsBalanceOfPower') return list(state.chambers).length > 0;
  if (name === 'UsBallotMeasureResults') return list(state.options).length > 0 || !!state.title;
  if (name === 'CreateInteractivePoll') return !!state.question && list((state.shared_post ?? state.vote ?? state).options ?? state.options).length > 0;
  if (name === 'ImageGenWidget') return !!web(state.url) || !!state.status;
  return list(state.candidates).length > 0;
};

export default function ChatGptCivic({ name, data }: { name: string; data: unknown }) {
  const Civic = CIVIC[name];
  return <Civic state={data as State} />;
}
