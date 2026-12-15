import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { AskQuestion } from '@/lib/types';
import { Check } from 'lucide-react';

export function QuestionApprovalForm({
  questions,
  onSubmit,
  onSkip,
}: {
  questions: AskQuestion[];
  onSubmit: (answers: Record<string, string[]>) => void;
  onSkip: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const choicesFor = (index: number) => selected[String(index)] || [];
  const allAnswered = questions.length > 0 && questions.every((_, index) => choicesFor(index).length > 0);

  const toggle = (index: number, question: AskQuestion, label: string) => {
    setSelected((current) => {
      const key = String(index);
      const choices = current[key] || [];
      const next = question.multiSelect
        ? (choices.includes(label) ? choices.filter((choice) => choice !== label) : [...choices, label])
        : (choices.includes(label) ? [] : [label]);
      return { ...current, [key]: next };
    });
  };

  const submit = () => {
    if (!allAnswered) return;
    onSubmit(Object.fromEntries(questions.map((_, index) => [String(index), choicesFor(index)])));
  };

  if (!questions.length) {
    return <button type="button" className="approval-secondary" onClick={onSkip}>{ui('dismiss')}</button>;
  }

  return (
    <div role="group" aria-label={ui('answerTheAssistantSQuestion')}>
      {questions.map((question, questionIndex) => {
        const choices = choicesFor(questionIndex);
        return (
          <div className="aq-question" key={questionIndex}>
            {question.header ? <div className="aq-q-header">{question.header}</div> : null}
            <div className="aq-q-text">{question.question}</div>
            <div className="aq-options">
              {question.options.map((option, optionIndex) => {
                const isSelected = choices.includes(option.label);
                return (
                  <button
                    type="button"
                    key={optionIndex}
                    className={`aq-option${isSelected ? ' selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() => toggle(questionIndex, question, option.label)}
                  >
                    <span className="aq-option-mark">{isSelected ? <Check size={13} strokeWidth={2.4} aria-hidden="true" /> : null}</span>
                    <span className="aq-option-text">
                      <span className="aq-option-label">{option.label}</span>
                      {option.description ? <span className="aq-option-desc">{option.description}</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="approval-actions">
        <button type="button" className="approval-secondary" onClick={onSkip}>{ui('skip')}</button>
        <button type="button" className="approval-primary" disabled={!allAnswered} onClick={submit}>{ui('sendAnswer')}</button>
      </div>
    </div>
  );
}
