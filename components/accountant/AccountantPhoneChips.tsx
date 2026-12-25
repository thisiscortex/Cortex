'use client';

import { useTranslations } from 'next-intl';
import { useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import styles from './accountant-polish.module.css';

function normalizePhone(value: string): string | null {
  const phone = value.replace(/\D/g, '');
  return /^\d{5,15}$/.test(phone) ? phone : null;
}

export default function AccountantPhoneChips({
  phones,
  onChange,
}: {
  phones: string[];
  onChange: (phones: string[]) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const [input, setInput] = useState('');

  const addValues = (value: string) => {
    const additions = value.split(/[;,\n]+/).map(normalizePhone).filter((phone): phone is string => Boolean(phone));
    if (additions.length) onChange([...new Set([...phones, ...additions])]);
    setInput('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (['Enter', ',', ';'].includes(event.key)) {
      event.preventDefault();
      addValues(input);
    } else if (event.key === 'Backspace' && !input && phones.length) {
      onChange(phones.slice(0, -1));
    }
  };
  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const value = event.clipboardData.getData('text');
    if (!/[;,\n]/.test(value)) return;
    event.preventDefault();
    addValues(value);
  };

  return (
    <div className={styles.phoneChips}>
      {phones.map((phone) => (
        <span className={styles.phoneChip} key={phone}>
          +{phone}
          <button type="button" onClick={() => onChange(phones.filter((item) => item !== phone))} aria-label={ui('removePhone', { value: phone })}>
            <X size={11} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </span>
      ))}
      <input
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onBlur={() => input.trim() && addValues(input)}
        inputMode="tel"
        placeholder={phones.length ? ui('addAnotherNumber') : '+1 234 567 8901'}
        aria-label={ui('additionalEmployeePhoneNumber')}
      />
    </div>
  );
}
