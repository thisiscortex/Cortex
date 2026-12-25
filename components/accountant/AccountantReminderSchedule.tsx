'use client';

import { validateCronExpression } from '@/bot/accountant/cron';
import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';

export const REMINDER_OPTIONS = [
  { value: '0 9 * * 1-5', label: 'Weekdays at 09:00' },
  { value: '0 9 * * *', label: 'Every day at 09:00' },
  { value: '0 9 * * 1', label: 'Mondays at 09:00' },
  { value: '0 17 * * 5', label: 'Fridays at 17:00' },
];

const CUSTOM = 'once:';

export default function AccountantReminderSchedule({
  value, onChange, message, onMessageChange,
}: {
  value: string;
  onChange: (value: string) => void;
  message: string;
  onMessageChange: (message: string) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const off = value === 'off';
  const preset = REMINDER_OPTIONS.some((option) => option.value === value);
  const custom = /^(once|daily|weekly|monthly):(.*)$/.exec(value);
  const [, repeat, dateTime] = custom ?? [];

  const active = !off && (preset || (custom
    ? !!dateTime && (repeat !== 'once' || new Date(dateTime).getTime() > Date.now())
    : validateCronExpression(value).ok));

  return (
    <>
      <label className="accountant-field">
        <span>{ui('reminderSchedule')}</span>
        <span className="accountant-select-with-icon">
          <Clock size={14} strokeWidth={2.1} aria-hidden="true" />
          <select
            value={off || preset ? value : custom ? CUSTOM : ''}
            onChange={(event) => onChange(event.target.value)}
          >
            <option value="off">{ui('reminderOff')}</option>
            {REMINDER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
            <option value={CUSTOM}>{ui('customReminder')}</option>
            <option value="">{ui('customCron')}</option>
          </select>
        </span>
      </label>
      {custom ? (
        <>
          <label className="accountant-field">
            <span>{ui('reminderDateTime')}</span>
            <input
              type="datetime-local"
              required
              value={dateTime}
              onChange={(event) => onChange(repeat + ':' + event.target.value)}
            />
          </label>
          <label className="accountant-field">
            <span>{ui('reminderRepeat')}</span>
            <select value={repeat} onChange={(event) => onChange(event.target.value + ':' + dateTime)}>
              <option value="once">{ui('reminderOnce')}</option>
              <option value="daily">{ui('reminderDaily')}</option>
              <option value="weekly">{ui('reminderWeekly')}</option>
              <option value="monthly">{ui('reminderMonthly')}</option>
            </select>
          </label>
        </>
      ) : !off && !preset && (
        <label className="accountant-field wide">
          <span>{ui('customCron')}</span>
          <input
            required
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder="0 9 * * 1-5"
            spellCheck={false}
          />
        </label>
      )}
      {active && (
        <label className="accountant-field wide">
          <span>{ui('reminderMessage')}</span>
          <textarea
            value={message}
            onChange={(event) => onMessageChange(event.target.value)}
            rows={2}
          />
        </label>
      )}
    </>
  );
}
