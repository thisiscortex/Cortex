'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

interface Card { id?: string; front?: string; back?: string }
interface DeckState {
  cards?: Card[]; card_order?: number[]; tap_to_flip_label?: string; mark_correct_label?: string; mark_missed_label?: string;
  undo_label?: string; reset_label?: string; retry_label?: string; flip_to_back_label?: string; flip_to_front_label?: string; finish_label?: string;
}
interface QuizState {
  title?: string; questions?: { question: string; answers: string[] }[]; submit_label?: string; submit_query_prefix?: string;
}

const text = (value: unknown, fallback: string) => typeof value === 'string' && value ? value : fallback;

interface LearningQuestion {
  id?: string; prompt?: string; question?: string; hint?: string; question_type?: string; type?: string; correctValues?: string[];
  options?: { value: string; label?: string; feedback?: string }[];
}
interface LearningState {
  title?: string; questions?: LearningQuestion[]; hint_label?: string; next_question_label?: string; previous_question_label?: string;
  select_all_that_apply_label?: string; reset_label?: string; submit_answer_label?: string;
}

/** Whether `name` is a study widget Cortex runs itself. */
export const isStudy = (name: string, data: unknown): boolean => {
  const state = data as DeckState & QuizState | undefined;
  return (name === 'LearningFlashcards' && Array.isArray(state?.cards) && state.cards.length > 0)
    || ((name === 'FollowUpQuiz' || name === 'LearningQuiz') && Array.isArray(state?.questions) && state.questions.length > 0);
};

/** A flashcard deck: tap to flip, mark each card known or missed, then see the tally and retry the missed ones. */
function Flashcards({ state }: { state: DeckState }) {
  const ui = useTranslations('interfaceLabels');
  const cards = state.cards || [];
  const [order, setOrder] = useState<number[]>(() => state.card_order?.length ? state.card_order : cards.map((_, index) => index));
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [history, setHistory] = useState<{ index: number; known: boolean }[]>([]);
  const done = position >= order.length;
  const card = cards[order[position]] || {};
  const rate = (known: boolean) => { setHistory(items => [...items, { index: order[position], known }]); setPosition(position + 1); setFlipped(false); };
  const undo = () => { const last = history[history.length - 1]; if (!last) return; setHistory(history.slice(0, -1)); setPosition(position - 1); setFlipped(false); };
  const missed = history.filter(item => !item.known).map(item => item.index);
  const retry = () => { setOrder(missed); setHistory([]); setPosition(0); setFlipped(false); };
  if (done) {
    const known = history.filter(item => item.known).length;
    return <span className="cortex-gpt-study">
      <strong className="cortex-gpt-score">{known} / {history.length}</strong>
      <span className="cortex-gpt-study-row">
        {missed.length ? <button type="button" className="cortex-gpt-control" onClick={retry}>{text(state.retry_label, ui('retry'))} ({missed.length})</button> : null}
        <button type="button" className="cortex-gpt-control" onClick={() => { setOrder(cards.map((_, index) => index)); setHistory([]); setPosition(0); }}>{text(state.reset_label, ui('reset'))}</button>
      </span>
    </span>;
  }
  return <span className="cortex-gpt-study">
    <small>{position + 1} / {order.length}</small>
    <button type="button" className="cortex-gpt-flashcard" onClick={() => setFlipped(!flipped)} aria-label={text(flipped ? state.flip_to_front_label : state.flip_to_back_label, ui('flip'))}>
      {flipped ? card.back : card.front}
    </button>
    <small>{text(state.tap_to_flip_label, ui('tapToFlip'))}</small>
    <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" disabled={!history.length} onClick={undo}>{text(state.undo_label, ui('undo'))}</button>
      <button type="button" className="cortex-gpt-control" data-tone="missed" aria-label={text(state.mark_missed_label, ui('missed'))} onClick={() => rate(false)}>✗</button>
      <button type="button" className="cortex-gpt-control" data-tone="known" aria-label={text(state.mark_correct_label, ui('known'))} onClick={() => rate(true)}>✓</button>
    </span>
  </span>;
}

/** The follow-up quiz: one tap answers a question, Skip moves on, and the chosen answers can be copied into the next message. */
function FollowUpQuiz({ state }: { state: QuizState }) {
  const t = useTranslations('markdown');
  const questions = state.questions || [];
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<{ index: number; question: string; answer: string }[]>([]);
  const [copied, setCopied] = useState(false);
  const current = questions[index];
  const message = `${state.submit_query_prefix || ''}\n${answers.map(item => `- ${item.question}: ${item.answer}`).join('\n')}`.trim();
  return <span className="cortex-gpt-study">
    {state.title ? <small>{state.title}</small> : null}
    {current ? <span className="cortex-gpt-study-answers">
      <strong>{current.question}</strong>
      {current.answers.map(answer => <label key={answer} className="cortex-gpt-check">
        <input type="checkbox" className="cortex-gpt-control" checked={false} onChange={() => { setAnswers([...answers, { index, question: current.question, answer }]); setIndex(index + 1); }} />
        <span>{answer}</span>
      </label>)}
    </span> : answers.map(item => <small key={item.index}>✓ {item.question}: {item.answer}</small>)}
    <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" disabled={!current} onClick={() => setIndex(index + 1)}>{t('studySkip')}</button>
      <button type="button" className="cortex-gpt-control" disabled={!answers.length} onClick={() => { void navigator.clipboard?.writeText(message); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? '✓' : text(state.submit_label, t('studyCopyAnswers'))}</button>
    </span>
  </span>;
}

/**
 * A learning quiz. When the model wrote the answer key into the tag (`correctValues`) Cortex grades it here;
 * ChatGPT's own server grading is not available, so a quiz without a key can be answered but not checked.
 */
function LearningQuiz({ state }: { state: LearningState }) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('markdown');
  const questions = state.questions || [];
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [hint, setHint] = useState(false);
  const question = questions[index];
  const kind = question?.question_type || question?.type;
  const multi = kind === 'multi_select';
  const key = question?.correctValues;
  const chosen = picked[index] || [];
  const done = !!checked[index];
  const graded = questions.filter(item => item.correctValues?.length);
  const score = questions.filter((item, at) => checked[at] && item.correctValues && [...(picked[at] || [])].sort().join() === [...item.correctValues].sort().join()).length;
  const toggle = (value: string) => { if (!done) setPicked({ ...picked, [index]: multi ? (chosen.includes(value) ? chosen.filter(item => item !== value) : [...chosen, value]) : [value] }); };
  const go = (next: number) => { setIndex(next); setHint(false); };
  const right = !!key && [...chosen].sort().join() === [...key].sort().join();
  return <span className="cortex-gpt-study">
    {state.title ? <small>{state.title}</small> : null}
    <small>{index + 1} / {questions.length}</small>
    <strong>{question?.prompt || question?.question}</strong>
    {multi ? <small>{text(state.select_all_that_apply_label, ui('selectAllThatApply'))}</small> : null}
    {key && !multi ? <span className="cortex-gpt-study-answers">
      {(question?.options || []).map((option, at) => {
        const result = done ? (key.includes(option.value) ? 'right' : chosen.includes(option.value) ? 'wrong' : undefined) : undefined;
        return <button type="button" key={option.value} className="cortex-gpt-choice" data-result={result} aria-pressed={chosen.includes(option.value)} disabled={done}
          onClick={() => { setPicked({ ...picked, [index]: [option.value] }); setChecked({ ...checked, [index]: true }); }}>
          <b>{String.fromCharCode(65 + at)}</b>
          <span>{option.label || option.value}{done && option.feedback && (chosen.includes(option.value) || key.includes(option.value)) ? <small>{option.feedback}</small> : null}</span>
        </button>;
      })}
    </span> : <span className="cortex-gpt-study-answers">
      {(question?.options || []).map(option => <label key={option.value} className="cortex-gpt-check" data-result={done && key ? (key.includes(option.value) ? 'right' : chosen.includes(option.value) ? 'wrong' : undefined) : undefined}>
        <input type={multi ? 'checkbox' : 'radio'} name={`quiz-${index}`} className="cortex-gpt-control" checked={chosen.includes(option.value)} onChange={() => toggle(option.value)} />
        <span>{option.label || option.value}{done && option.feedback && (chosen.includes(option.value) || key?.includes(option.value)) ? <small> — {option.feedback}</small> : null}</span>
      </label>)}
    </span>}
    {done && key && multi ? <strong data-result={right ? 'right' : 'wrong'}>{right ? '✓' : '✗'}</strong> : null}
    {question?.hint ? <button type="button" className="cortex-gpt-control" onClick={() => setHint(!hint)}>{text(state.hint_label, ui('hint'))}</button> : null}
    {hint && question?.hint ? <small>{question.hint}</small> : null}
    <span className="cortex-gpt-study-row">
      <button type="button" className="cortex-gpt-control" disabled={index === 0} onClick={() => go(index - 1)}>{text(state.previous_question_label, ui('previous'))}</button>
      {key && multi && !done ? <button type="button" className="cortex-gpt-control" data-tone="known" disabled={!chosen.length} onClick={() => setChecked({ ...checked, [index]: true })}>{text(state.submit_answer_label, t('studyCheck'))}</button> : null}
      <button type="button" className="cortex-gpt-control" disabled={index >= questions.length - 1} onClick={() => go(index + 1)}>{text(state.next_question_label, t('studyNext'))}</button>
    </span>
    {graded.length && Object.keys(checked).length === graded.length ? <strong className="cortex-gpt-score">{t('studyScore')}: {score} / {graded.length}</strong> : null}
    {graded.length ? null : <small>{t('studyUngraded')}</small>}
  </span>;
}

export default function ChatGptStudy({ name, data }: { name: string; data: unknown }) {
  if (name === 'LearningQuiz') return <LearningQuiz state={data as LearningState} />;
  return name === 'FollowUpQuiz' ? <FollowUpQuiz state={data as QuizState} /> : <Flashcards state={data as DeckState} />;
}
