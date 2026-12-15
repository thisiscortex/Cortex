'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

interface Option { id: string; label?: string; feedback?: string; src?: string; alt?: string }
interface Exercise {
  title?: string; directions?: string; sentence?: string; options?: Option[]; correctOptionId?: string; correctOptionIds?: string[];
  correctLabel?: string; incorrectLabel?: string; correctSentenceLabel?: string; undoLabel?: string; feedback?: string;
  text?: string; language?: string; pronunciationHint?: string; labels?: Record<string, string>;
  question?: string; image?: { src?: string; alt?: string }; audioLabels?: Record<string, string>; translation?: string; pronunciation?: string;
  speakingPractice?: { labels?: Record<string, string> };
}
interface DeckProps {
  exercises?: { id?: string; data?: Exercise }[]; options?: Option[]; selectedIds?: string[];
  previousLabel?: string; nextLabel?: string; progressLabels?: string[];
}

const text = (value: unknown, fallback: string) => typeof value === 'string' && value ? value : fallback;
const labelOf = (options: Option[] | undefined, id: string | undefined) => options?.find(option => option.id === id)?.label ?? '';

/** Pill row shared by word banks and answer choices; `order` numbers the picked pills like ChatGPT does. */
function Pills({ options, picked, disabled, onPick }: { options: Option[]; picked: string[]; disabled?: boolean; onPick: (id: string) => void }) {
  return <span className="cortex-gpt-row">
    {options.map(option => {
      const at = picked.indexOf(option.id);
      return <button type="button" key={option.id} className="cortex-gpt-control cortex-gpt-chip" aria-pressed={at !== -1} disabled={disabled} onClick={() => onPick(option.id)}>
        {at !== -1 && picked.length > 1 ? <b>{at + 1} </b> : null}{option.label || option.id}
      </button>;
    })}
  </span>;
}

function Result({ right, label, correction, note }: { right: boolean; label?: string; correction?: string; note?: string }) {
  return <span className="cortex-gpt-study" data-result={right ? 'right' : 'wrong'}>
    <strong>{right ? '✓' : '✗'} {label}</strong>
    {!right && correction ? <small>{correction}</small> : null}
    {note ? <small>{note}</small> : null}
  </span>;
}

/** Fill one blank: pick the option, see the sentence completed and why. */
function FillBlank({ data, onDone }: { data: Exercise; onDone: () => void }) {
  const [id, setId] = useState<string>();
  const options = data.options || [];
  const parts = (data.sentence || '').split('{{blank}}');
  const right = id === data.correctOptionId;
  return <span className="cortex-gpt-study">
    {data.title ? <small>{data.title}</small> : null}
    {data.directions ? <small>{data.directions}</small> : null}
    <strong>{parts[0]}<u>{labelOf(options, id) || '＿＿＿'}</u>{parts.slice(1).join('')}</strong>
    <Pills options={options} picked={id ? [id] : []} disabled={!!id} onPick={picked => { setId(picked); onDone(); }} />
    {id ? <Result right={right} label={right ? data.correctLabel : data.incorrectLabel} correction={`${parts[0]}${labelOf(options, data.correctOptionId)}${parts.slice(1).join('')}`} note={options.find(option => option.id === id)?.feedback} /> : null}
  </span>;
}

/** Fill every blank in order; Undo removes the last word. */
function SentenceBuilder({ data, onDone }: { data: Exercise; onDone: () => void }) {
  const ui = useTranslations('interfaceLabels');
  const [ids, setIds] = useState<string[]>([]);
  const options = data.options || [];
  const parts = (data.sentence || '').split('{{blank}}');
  const blanks = parts.length - 1;
  const answers = data.correctOptionIds || [];
  const complete = ids.length === blanks;
  const right = complete && ids.every((id, at) => labelOf(options, id) === labelOf(options, answers[at]));
  const fill = (list: string[]) => parts.map((part, at) => part + (at < blanks ? labelOf(options, list[at]) || '＿' : '')).join('');
  return <span className="cortex-gpt-study">
    {data.title ? <small>{data.title}</small> : null}
    {data.directions ? <small>{data.directions}</small> : null}
    <strong>{fill(ids)}</strong>
    <Pills options={options} picked={ids} disabled={complete} onPick={id => { const next = ids.length < blanks && !ids.includes(id) ? [...ids, id] : ids; setIds(next); if (next.length === blanks) onDone(); }} />
    {!complete ? <button type="button" className="cortex-gpt-control" disabled={!ids.length} onClick={() => setIds(list => list.slice(0, -1))}>{text(data.undoLabel, ui('undo'))}</button> : null}
    {complete ? <Result right={right} label={right ? data.correctLabel : data.incorrectLabel} correction={fill(answers)} note={data.feedback} /> : null}
  </span>;
}

/** Listen to the phrase and mark it as practised; microphone scoring is ChatGPT's own and is not available here. */
function Speak({ data, onDone }: { data: Exercise; onDone: () => void }) {
  const ui = useTranslations('interfaceLabels');
  const [done, setDone] = useState(false);
  const labels = data.labels || {};
  const play = () => {
    if (typeof speechSynthesis === 'undefined') return;
    const utterance = new SpeechSynthesisUtterance(data.text || '');
    if (data.language) utterance.lang = data.language;
    speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  };
  return <span className="cortex-gpt-study">
    <small>{text(labels.title, ui('speak'))}</small>
    <strong>{data.text}</strong>
    {data.pronunciationHint ? <small>{data.pronunciationHint}</small> : null}
    <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" onClick={play}>{text(labels.play, ui('play'))}</button>
      <button type="button" className="cortex-gpt-control" data-tone="known" aria-pressed={done} onClick={() => { setDone(!done); if (!done) onDone(); }}>{text(labels.done, ui('done'))}</button>
    </span>
  </span>;
}

/** Speak a phrase with the browser's own voice. */
const speak = (phrase: string, language?: string) => {
  if (typeof speechSynthesis === 'undefined') return;
  const utterance = new SpeechSynthesisUtterance(phrase);
  if (language) utterance.lang = language;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
};

/** Pick one option (text, picture, or after hearing or seeing a prompt) and see whether it is the answer. */
function Choice({ data, onDone }: { data: Exercise; onDone: () => void }) {
  const ui = useTranslations('interfaceLabels');
  const [id, setId] = useState<string>();
  const options = data.options || [];
  const right = id === data.correctOptionId;
  return <span className="cortex-gpt-study">
    {data.title ? <small>{data.title}</small> : null}
    {data.directions ? <small>{data.directions}</small> : null}
    {data.question ? <strong>{data.question}</strong> : null}
    {data.image?.src ? <img className="cortex-gpt-widget-image" src={data.image.src} alt={data.image.alt || ''} loading="lazy" referrerPolicy="no-referrer" /> : null}
    {data.text ? <span className="cortex-gpt-study-row">
      <strong>{data.text}</strong>
      <button type="button" className="cortex-gpt-control" onClick={() => speak(data.text || '', data.language)}>{text(data.audioLabels?.play, ui('play'))}</button>
    </span> : null}
    <span className="cortex-gpt-row">
      {options.map(option => <button type="button" key={option.id} className="cortex-gpt-control cortex-gpt-chip" disabled={!!id} aria-pressed={id === option.id}
        data-result={id ? (option.id === data.correctOptionId ? 'right' : id === option.id ? 'wrong' : undefined) : undefined} onClick={() => { setId(option.id); onDone(); }}>
        {option.src ? <img src={option.src} alt={option.alt || ''} loading="lazy" referrerPolicy="no-referrer" style={{ maxWidth: 96, maxHeight: 96 }} /> : null}{option.label || (option.src ? '' : option.alt) || ''}
      </button>)}
    </span>
    {id ? <Result right={right} label={right ? data.correctLabel : data.incorrectLabel} /> : null}
  </span>;
}

/** A word with its pronunciation and translation; listening replaces the unavailable audio. */
function Vocab({ data, onDone }: { data: Exercise; onDone: () => void }) {
  const ui = useTranslations('interfaceLabels');
  return <span className="cortex-gpt-study">
    {data.title ? <small>{data.title}</small> : null}
    <strong>{data.text}</strong>
    <small>{[data.pronunciation, data.pronunciationHint].filter(Boolean).join(' · ')}</small>
    {data.translation ? <span>{data.translation}</span> : null}
    <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" onClick={() => { speak(data.text || '', data.language); onDone(); }}>{text(data.audioLabels?.play, ui('play'))}</button>
    </span>
  </span>;
}

function Exercise({ data, onDone }: { data: Exercise; onDone: () => void }) {
  if (data.correctOptionIds) return <SentenceBuilder data={data} onDone={onDone} />;
  if (data.correctOptionId && data.sentence) return <FillBlank data={data} onDone={onDone} />;
  if (data.correctOptionId) return <Choice data={data} onDone={onDone} />;
  if (data.translation || data.audioLabels) return <Vocab data={data} onDone={onDone} />;
  if (data.text) return <Speak data={data} onDone={onDone} />;
  return null;
}

/** True when the widget has something this file can draw. */
export const isExercise = (name: string, data: unknown): boolean => {
  const props = data as DeckProps | undefined;
  if (name === 'LearningWordBank') return Array.isArray(props?.options) && props.options.length > 0;
  return ['LearningFillBlankCard', 'LearningSentenceBuilderCard', 'LearningSpeakCard', 'LearningExercisePager', 'LearningImageChoiceCard', 'LearningImageLabelCard', 'LearningAudioLabelCard', 'LearningVocabCard'].includes(name)
    && Array.isArray(props?.exercises) && props.exercises.some(item => item.data);
};

export default function ChatGptExercises({ name, data }: { name: string; data: unknown }) {
  const ui = useTranslations('interfaceLabels');
  const props = data as DeckProps;
  const [index, setIndex] = useState(0);
  const [bank, setBank] = useState<string[]>([]);
  const [finished, setFinished] = useState<string[]>([]);
  if (name === 'LearningWordBank') {
    return <Pills options={props.options || []} picked={bank} onPick={id => setBank(list => list.includes(id) ? list.filter(item => item !== id) : [...list, id])} />;
  }
  const items = (props.exercises || []).filter(item => item.data);
  const current = items[Math.min(index, items.length - 1)];
  return <span className="cortex-gpt-study">
    {items.length > 1 ? <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" disabled={index === 0} aria-label={text(props.previousLabel, ui('previous'))} onClick={() => setIndex(index - 1)}>‹</button>
      <small>{props.progressLabels?.[index] || `${index + 1}/${items.length}`}</small>
      <button type="button" className="cortex-gpt-control" disabled={index >= items.length - 1 || !finished.includes(String(current?.id ?? index))} aria-label={text(props.nextLabel, ui('next'))} onClick={() => setIndex(index + 1)}>›</button>
    </span> : null}
    <Exercise key={current?.id ?? index} data={current?.data || {}} onDone={() => setFinished(list => list.includes(String(current?.id ?? index)) ? list : [...list, String(current?.id ?? index)])} />
  </span>;
}
