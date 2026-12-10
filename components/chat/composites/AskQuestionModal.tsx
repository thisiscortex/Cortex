import { useEffect, useRef, useState } from 'react';
import type { AskQuestion } from '@/lib/types';
import { parseAskUserQuestions } from '@/lib/ask-user-question';
import { Check, HelpCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';

export const parseAskQuestions = parseAskUserQuestions;

export function AskQuestionModal({
  questions,
  onSubmit,
  onDismiss,
  onClose,
}: {
  questions: AskQuestion[];
  onSubmit: (text: string) => void;
  onDismiss: () => void;
  /** Backdrop and Escape: hide the card without the Dismiss button's meaning. */
  onClose?: () => void;
}) {
  const t = useTranslations('chat');
  const [selected, setSelected] = useState<Record<number, string[]>>({});
  const [other, setOther] = useState<Record<number, string>>({});
  const modalRef = useRef<HTMLDivElement | null>(null);
  const dismissRef = useRef<HTMLButtonElement | null>(null);
  // A question can stay open during a live turn. Rerunning the focus effect on
  // each parent render would pull focus out of the Other field mid-typing.
  const onCloseRef = useRef(onClose ?? onDismiss);
  onCloseRef.current = onClose ?? onDismiss;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => dismissRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = Array.from(modalRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])',
      ) || []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', onKey);
      previouslyFocused?.focus();
    };
  }, []);

  const toggle = (qi: number, label: string, multi: boolean) => {
    setSelected((prev) => {
      const cur = prev[qi] || [];
      if (multi) {
        return { ...prev, [qi]: cur.includes(label) ? cur.filter((l) => l !== label) : [...cur, label] };
      }
      return { ...prev, [qi]: cur.includes(label) ? [] : [label] };
    });
  };

  const picksFor = (qi: number): string[] => {
    const picks = [...(selected[qi] || [])];
    const extra = (other[qi] || '').trim();
    if (extra) picks.push(extra);
    return picks;
  };
  const allAnswered = questions.every((_, qi) => picksFor(qi).length > 0);

  const submit = () => {
    if (!allAnswered) return;
    const body = questions
      .map((q, qi) => `${q.question}\n→ ${picksFor(qi).join(', ')}`)
      .join('\n\n');
    onSubmit(body);
  };

  return (
    <div className="aq-overlay" onClick={() => onCloseRef.current()}>
      <div ref={modalRef} className="aq-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="aq-modal-title">
        <div className="aq-modal-title" id="aq-modal-title">
          <HelpCircle className="aq-modal-icon" size={16} strokeWidth={2.3} aria-hidden="true" />
          {t('assistantHasAQuestion')}
        </div>
        <div className="aq-modal-body">
          {questions.map((q, qi) => {
            const sel = selected[qi] || [];
            return (
              <div className="aq-question" key={qi}>
                {q.header && <div className="aq-q-header">{q.header}</div>}
                <div className="aq-q-text">{q.question}</div>
                <div className="aq-options">
                  {q.options.map((o, oi) => {
                    const isSel = sel.includes(o.label);
                    return (
                      <button
                        type="button"
                        key={oi}
                        className={`aq-option${isSel ? ' selected' : ''}`}
                        onClick={() => toggle(qi, o.label, !!q.multiSelect)}
                      >
                        <span className="aq-option-mark">{isSel ? <Check size={13} strokeWidth={2.4} aria-hidden="true" /> : null}</span>
                        <span className="aq-option-text">
                          <span className="aq-option-label">{o.label}</span>
                          {o.description && <span className="aq-option-desc">{o.description}</span>}
                        </span>
                      </button>
                    );
                  })}
                  <input
                    className="aq-other"
                    type="text"
                    placeholder={t('other')}
                    value={other[qi] || ''}
                    onChange={(e) => setOther((p) => ({ ...p, [qi]: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        <div className="aq-actions">
          <button ref={dismissRef} type="button" className="aq-skip" onClick={onDismiss}>{t('dismiss')}</button>
          <button type="button" className="aq-submit" disabled={!allAnswered} onClick={submit}>
            {t('sendAnswer')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function AskQuestionSummary({ questions }: { questions: AskQuestion[] }) {
  const t = useTranslations('chat');
  return (
    <div className="aq-summary">
      <div className="aq-summary-title">
        <HelpCircle size={14} strokeWidth={2.2} aria-hidden="true" />
        {t('question')}
      </div>
      {questions.map((q, qi) => (
        <div className="aq-summary-q" key={qi}>
          <div className="aq-summary-text">{q.question}</div>
          <div className="aq-summary-opts">
            {q.options.map((o, oi) => (
              <span className="aq-chip" key={oi}>{o.label}</span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default AskQuestionModal;
