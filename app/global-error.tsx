'use client';
import { useEffect } from 'react';
import { reportClientError } from '@/lib/observability/client';

export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { reportClientError(error); }, [error]);
  // This boundary also replaces root layout; it cannot depend on its locale
  // provider, theme state or a successful settings request.
  return <html lang="en"><body>
    <main style={{ maxWidth: 560, margin: '15vh auto', padding: 24, fontFamily: 'system-ui' }}>
      <h1>This page could not be displayed</h1>
      <p>Try loading it again. Your conversations are stored separately.</p>
      <button type="button" onClick={reset}>Try again</button>
    </main>
  </body></html>;
}
