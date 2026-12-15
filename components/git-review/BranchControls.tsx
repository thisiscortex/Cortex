'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { GitBranch } from './types';

export default function BranchControls({
  branches,
  branch,
  busy,
  onCheckout,
}: {
  branches: GitBranch[];
  branch: string;
  busy: boolean;
  onCheckout: (branch: string, create?: boolean) => Promise<boolean>;
}) {
  const ui = useTranslations('interfaceLabels');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  return (
    <div className="change-branch-controls">
      <span className="change-branch-label">Branch</span>
      <select
        className="change-branch-select"
        value={branch}
        disabled={busy}
        onChange={(event) => { void onCheckout(event.target.value); }}
        aria-label={ui('checkoutBranch')}
      >
        {branches.map((option) => (
          <option key={option.name} value={option.name}>
            {option.current ? '✓ ' : ''}{option.name}
          </option>
        ))}
      </select>
      {creating ? (
        <form
          className="change-branch-create"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await onCheckout(name, true)) {
              setCreating(false);
              setName('');
            }
          }}
        >
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={ui('newBranch')} autoFocus disabled={busy} />
          <button type="submit" disabled={busy || !name.trim()}>{ui('create')}</button>
          <button type="button" disabled={busy} onClick={() => { setCreating(false); setName(''); }}>{ui('cancel')}</button>
        </form>
      ) : (
        <button type="button" className="change-branch-new" disabled={busy} onClick={() => setCreating(true)}>
          {ui('createBranchLabel')}
        </button>
      )}
    </div>
  );
}
