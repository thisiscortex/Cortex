import React from 'react';
import { createRoot } from 'react-dom/client';
import ClaudeCliLoginCard from '../components/provider-onboarding/ClaudeCliLoginCard';

// Mounted production card, with no real provider, credentials, or browser launch.
createRoot(document.getElementById('root')!).render(
  <ClaudeCliLoginCard
    onOpenInternalBrowser={async url => { document.body.dataset.opened = url; }}
    onCloseInternalBrowser={async () => { document.body.dataset.closed = String(Number(document.body.dataset.closed || 0) + 1); }}
    onLoggedIn={() => {
      document.body.dataset.completed = String(Number(document.body.dataset.completed || 0) + 1);
    }}
  />,
);
